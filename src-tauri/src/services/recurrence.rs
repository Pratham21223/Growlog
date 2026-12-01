use rusqlite::Connection;

use crate::db::repositories::recurrence_rules::{self, RecurrenceRule};
use crate::db::repositories::scopes as scope_repo;
use crate::domain::date;
use crate::domain::recurrence::{self, Frequency};
use crate::error::AppError;
use crate::time::now_utc;

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurrenceInput {
    pub title: String,
    pub scope_id: Option<String>,
    pub description: Option<String>,
    pub frequency: String,
    pub weekdays: Option<i32>,
    pub start_date: String,
    pub end_date: Option<String>,
}

struct ValidatedRule {
    title: String,
    description: String,
    frequency: Frequency,
    weekdays: i32,
    start_date: String,
    end_date: Option<String>,
}

fn validate(connection: &Connection, input: &RecurrenceInput) -> Result<ValidatedRule, AppError> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(AppError::new(
            "validation",
            "Recurring task title cannot be empty.",
        ));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Recurring task title must be 200 characters or fewer.",
        ));
    }
    let frequency = Frequency::parse(&input.frequency)?;
    let weekdays = match frequency {
        Frequency::Daily => 127,
        Frequency::Weekly => recurrence::validate_weekdays(input.weekdays.unwrap_or(127))?,
    };
    let start_date = date::validate_date(&input.start_date)?;
    let end_date = match input.end_date.as_deref().filter(|value| !value.is_empty()) {
        Some(value) => Some(date::validate_date(value)?),
        None => None,
    };
    if let Some(end) = &end_date
        && date::days_between(&start_date, end)? < 0
    {
        return Err(AppError::new(
            "validation",
            "The recurrence end date must not precede its start date.",
        ));
    }
    if let Some(scope_id) = input.scope_id.as_deref()
        && scope_repo::find_by_id(connection, scope_id)?.is_none()
    {
        return Err(AppError::new(
            "validation",
            "The selected scope does not exist.",
        ));
    }
    let description = input
        .description
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_string();
    if description.chars().count() > 500 {
        return Err(AppError::new(
            "validation",
            "Recurrence description must be 500 characters or fewer.",
        ));
    }

    Ok(ValidatedRule {
        title: title.to_string(),
        description,
        frequency,
        weekdays,
        start_date,
        end_date,
    })
}

pub fn ensure_all(connection: &mut Connection, today: &str) -> Result<(), AppError> {
    let rules = recurrence_rules::list_active(connection)?;
    for rule in rules {
        ensure_rule(connection, &rule, today)?;
    }
    Ok(())
}

pub fn ensure_rule(
    connection: &mut Connection,
    rule: &RecurrenceRule,
    today: &str,
) -> Result<(), AppError> {
    if !rule.is_active {
        return Ok(());
    }
    let frequency = Frequency::parse(&rule.frequency)?;
    let start = date::parse_date(&rule.start_date)?;
    let end = rule.end_date.as_deref().map(date::parse_date).transpose()?;
    let today_date = date::parse_date(today)?;
    let from = match rule.generated_through.as_deref() {
        Some(value) => date::parse_date(value)? + chrono::Duration::days(1),
        None => start,
    };
    let from = from.max(start);
    let to = end.map_or(today_date, |end| end.min(today_date));
    if from > to {
        return Ok(());
    }

    let transaction = connection.transaction()?;
    let mut cursor = from;
    let now = now_utc();
    while cursor <= to {
        if recurrence::matches(frequency, rule.weekdays, cursor) {
            transaction.execute(
                "INSERT OR IGNORE INTO tasks
                    (id, title, scope_id, original_scheduled_date, scheduled_date,
                     recurrence_rule_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?6)",
                rusqlite::params![
                    // Deterministic occurrence ids make recurrence generation
                    // idempotent across devices syncing the same rule.
                    uuid::Uuid::new_v5(
                        &uuid::Uuid::NAMESPACE_URL,
                        format!("growlog:{}:{}", rule.id, cursor).as_bytes()
                    )
                    .to_string(),
                    rule.title,
                    rule.scope_id,
                    cursor.to_string(),
                    rule.id,
                    now
                ],
            )?;
        }
        cursor += chrono::Duration::days(1);
    }
    transaction.execute(
        "UPDATE recurrence_rules SET generated_through = ?1, updated_at = ?2 WHERE id = ?3",
        rusqlite::params![to.to_string(), now, rule.id],
    )?;
    transaction.commit()?;
    Ok(())
}

pub fn create(
    connection: &mut Connection,
    input: RecurrenceInput,
    today: &str,
) -> Result<RecurrenceRule, AppError> {
    let validated = validate(connection, &input)?;
    let id = uuid::Uuid::now_v7().to_string();
    recurrence_rules::insert(
        connection,
        &id,
        &validated.title,
        input.scope_id.as_deref(),
        &validated.description,
        validated.frequency,
        validated.weekdays,
        &validated.start_date,
        validated.end_date.as_deref(),
    )?;
    let rule = recurrence_rules::find_by_id(connection, &id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found after creation."))?;
    ensure_rule(connection, &rule, today)?;
    recurrence_rules::find_by_id(connection, &id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found after generation."))
}

pub fn update(
    connection: &mut Connection,
    id: &str,
    input: RecurrenceInput,
    today: &str,
) -> Result<RecurrenceRule, AppError> {
    recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))?;
    let validated = validate(connection, &input)?;
    recurrence_rules::update(
        connection,
        id,
        &validated.title,
        input.scope_id.as_deref(),
        &validated.description,
        validated.frequency,
        validated.weekdays,
        &validated.start_date,
        validated.end_date.as_deref(),
    )?;
    recurrence_rules::update_today_pending(
        connection,
        id,
        &validated.title,
        input.scope_id.as_deref(),
        today,
    )?;
    let rule = recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found after update."))?;
    ensure_rule(connection, &rule, today)?;
    recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found after generation."))
}

pub fn pause(connection: &Connection, id: &str, today: &str) -> Result<RecurrenceRule, AppError> {
    if recurrence_rules::find_by_id(connection, id, today)?.is_none() {
        return Err(AppError::new("not_found", "Recurrence rule not found."));
    }
    recurrence_rules::set_active(connection, id, false)?;
    recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))
}

pub fn resume(
    connection: &mut Connection,
    id: &str,
    today: &str,
) -> Result<RecurrenceRule, AppError> {
    let rule = recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))?;
    // Skip paused days rather than backfilling them.
    let resume_after = date::parse_date(today)? - chrono::Duration::days(1);
    let generated = match rule.generated_through.as_deref() {
        Some(value) => date::parse_date(value)?,
        None => resume_after,
    };
    let next_generated = generated.max(resume_after);
    recurrence_rules::set_generated_through(connection, id, &next_generated.to_string())?;
    recurrence_rules::set_active(connection, id, true)?;
    let rule = recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))?;
    ensure_rule(connection, &rule, today)?;
    recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))
}

pub fn stop(connection: &Connection, id: &str, today: &str) -> Result<RecurrenceRule, AppError> {
    if recurrence_rules::find_by_id(connection, id, today)?.is_none() {
        return Err(AppError::new("not_found", "Recurrence rule not found."));
    }
    recurrence_rules::stop(connection, id, today)?;
    recurrence_rules::find_by_id(connection, id, today)?
        .ok_or_else(|| AppError::new("not_found", "Recurrence rule not found."))
}

pub fn list(connection: &Connection, today: &str) -> Result<Vec<RecurrenceRule>, AppError> {
    recurrence_rules::list(connection, today)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::db::repositories::tasks;

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch("PRAGMA foreign_keys = ON;")
            .expect("foreign keys");
        db::migrations()
            .to_latest(&mut connection)
            .expect("migrations");
        connection
    }

    fn daily(title: &str, start: &str, end: Option<&str>) -> RecurrenceInput {
        RecurrenceInput {
            title: title.to_string(),
            scope_id: None,
            description: None,
            frequency: "daily".to_string(),
            weekdays: None,
            start_date: start.to_string(),
            end_date: end.map(str::to_string),
        }
    }

    #[test]
    fn daily_generation_is_idempotent_and_handles_missed_days() {
        let mut connection = connection();
        let rule = create(
            &mut connection,
            daily("CSES", "2026-11-24", None),
            "2026-11-28",
        )
        .expect("create");
        assert_eq!(rule.occurrence_count, 5);

        ensure_all(&mut connection, "2026-11-28").expect("repeat");
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 5);
    }

    #[test]
    fn weekly_selected_weekdays_generate_only_matching_days() {
        let mut connection = connection();
        let rule = create(
            &mut connection,
            RecurrenceInput {
                title: "Debian".to_string(),
                scope_id: None,
                description: None,
                frequency: "weekly".to_string(),
                weekdays: Some(0b00011111),
                start_date: "2026-11-23".to_string(), // Monday
                end_date: None,
            },
            "2026-11-29", // Sunday
        )
        .expect("create");
        assert_eq!(rule.occurrence_count, 5);
    }

    #[test]
    fn pause_and_resume_skip_paused_days() {
        let mut connection = connection();
        let rule = create(
            &mut connection,
            daily("Task", "2026-11-24", None),
            "2026-11-25",
        )
        .expect("create");
        assert_eq!(rule.occurrence_count, 2);
        pause(&connection, &rule.id, "2026-11-25").expect("pause");
        ensure_all(&mut connection, "2026-11-28").expect("paused");
        resume(&mut connection, &rule.id, "2026-11-28").expect("resume");
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count");
        // 24, 25, then 28 after resume; 26 and 27 are skipped.
        assert_eq!(count, 3);
    }

    #[test]
    fn stop_preserves_existing_occurrences() {
        let mut connection = connection();
        let rule = create(
            &mut connection,
            daily("Task", "2026-11-24", None),
            "2026-11-28",
        )
        .expect("create");
        stop(&connection, &rule.id, "2026-11-28").expect("stop");
        ensure_all(&mut connection, "2026-12-01").expect("stopped");
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 5);
        let rule = recurrence_rules::find_by_id(&connection, &rule.id, "2026-12-01")
            .expect("find")
            .expect("rule");
        assert!(!rule.is_active);
    }

    #[test]
    fn end_date_stops_generation() {
        let mut connection = connection();
        let rule = create(
            &mut connection,
            daily("Task", "2026-11-24", Some("2026-11-26")),
            "2026-11-28",
        )
        .expect("create");
        assert_eq!(rule.occurrence_count, 3);
        ensure_all(&mut connection, "2026-12-01").expect("no more");
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 3);
    }

    #[test]
    fn missed_occurrences_are_not_carried_into_today() {
        let mut connection = connection();
        create(
            &mut connection,
            daily("Task", "2026-11-24", None),
            "2026-11-28",
        )
        .expect("create");
        let old = tasks::create(&connection, "old", None, "2026-11-24", 0).expect("task");
        tasks::set_completed(&connection, &old.id, true).expect("complete");
        let payload = tasks::today_payload(&connection, "2026-11-28").expect("payload");
        // Only the occurrence scheduled for today belongs on the Today page;
        // missed dates stay on their own calendar days.
        assert_eq!(payload.tasks.len(), 1);
        assert_eq!(payload.tasks[0].scheduled_date, "2026-11-28");
    }
}
