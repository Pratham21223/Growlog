use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::domain::date;
use crate::domain::recurrence::{self, Frequency};
use crate::error::AppError;
use crate::time::now_utc;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurrenceRule {
    pub id: String,
    pub title: String,
    pub scope_id: Option<String>,
    pub scope_name: Option<String>,
    pub scope_color: Option<String>,
    pub description: String,
    pub frequency: String,
    pub weekdays: i32,
    pub start_date: String,
    pub end_date: Option<String>,
    pub is_active: bool,
    pub generated_through: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub occurrence_count: i64,
    pub pending_count: i64,
    pub next_date: Option<String>,
    pub schedule_description: String,
}

const SELECT_RULE: &str = "
    SELECT r.id, r.title, r.scope_id, s.name, s.color, r.description,
           r.frequency, r.weekdays, r.start_date, r.end_date, r.is_active,
           r.generated_through, r.created_at, r.updated_at,
           (SELECT COUNT(*) FROM tasks t WHERE t.recurrence_rule_id = r.id) AS occurrence_count,
           (SELECT COUNT(*) FROM tasks t
            WHERE t.recurrence_rule_id = r.id AND t.completed_at IS NULL) AS pending_count
    FROM recurrence_rules r
    LEFT JOIN scopes s ON s.id = r.scope_id
";

fn map_rule(row: &rusqlite::Row<'_>, today: &str) -> rusqlite::Result<RecurrenceRule> {
    let frequency_value: String = row.get(6)?;
    let weekdays: i32 = row.get(7)?;
    let start_date: String = row.get(8)?;
    let end_date: Option<String> = row.get(9)?;
    let is_active: bool = row.get::<_, i64>(10)? != 0;
    let frequency = Frequency::parse(&frequency_value).unwrap_or(Frequency::Daily);
    let next_date = if is_active {
        let start = date::parse_date(&start_date).ok();
        let end = end_date
            .as_deref()
            .and_then(|value| date::parse_date(value).ok());
        let today_date = date::parse_date(today).ok();
        match (start, today_date) {
            (Some(start), Some(today_date)) => {
                recurrence::next_date(frequency, weekdays, start, end, today_date, 366)
                    .map(|value| value.to_string())
            }
            _ => None,
        }
    } else {
        None
    };

    Ok(RecurrenceRule {
        id: row.get(0)?,
        title: row.get(1)?,
        scope_id: row.get(2)?,
        scope_name: row.get(3)?,
        scope_color: row.get(4)?,
        description: row.get(5)?,
        frequency: frequency_value,
        weekdays,
        start_date,
        end_date,
        is_active,
        generated_through: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        occurrence_count: row.get(14)?,
        pending_count: row.get(15)?,
        next_date,
        schedule_description: recurrence::describe(frequency, weekdays),
    })
}

pub fn list(connection: &Connection, today: &str) -> Result<Vec<RecurrenceRule>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_RULE} ORDER BY r.created_at DESC"))?;
    let rows = statement.query_map([], |row| map_rule(row, today))?;
    let mut rules = Vec::new();
    for row in rows {
        rules.push(row?);
    }
    Ok(rules)
}

pub fn list_active(connection: &Connection) -> Result<Vec<RecurrenceRule>, AppError> {
    let today = crate::time::today_local();
    let mut statement = connection.prepare(&format!(
        "{SELECT_RULE} WHERE r.is_active = 1 ORDER BY r.created_at ASC"
    ))?;
    let rows = statement.query_map([], |row| map_rule(row, &today))?;
    let mut rules = Vec::new();
    for row in rows {
        rules.push(row?);
    }
    Ok(rules)
}

pub fn find_by_id(
    connection: &Connection,
    id: &str,
    today: &str,
) -> Result<Option<RecurrenceRule>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_RULE} WHERE r.id = ?1"))?;
    Ok(statement
        .query_row([id], |row| map_rule(row, today))
        .optional()?)
}

#[allow(clippy::too_many_arguments)]
pub fn insert(
    connection: &Connection,
    id: &str,
    title: &str,
    scope_id: Option<&str>,
    description: &str,
    frequency: Frequency,
    weekdays: i32,
    start_date: &str,
    end_date: Option<&str>,
) -> Result<(), AppError> {
    let now = now_utc();
    connection.execute(
        "INSERT INTO recurrence_rules
            (id, title, scope_id, description, frequency, weekdays,
             start_date, end_date, is_active, generated_through, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, NULL, ?9, ?9)",
        params![
            id,
            title,
            scope_id,
            description,
            frequency.as_str(),
            weekdays,
            start_date,
            end_date,
            now
        ],
    )?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn update(
    connection: &Connection,
    id: &str,
    title: &str,
    scope_id: Option<&str>,
    description: &str,
    frequency: Frequency,
    weekdays: i32,
    start_date: &str,
    end_date: Option<&str>,
) -> Result<(), AppError> {
    connection.execute(
        "UPDATE recurrence_rules
         SET title = ?1, scope_id = ?2, description = ?3, frequency = ?4,
             weekdays = ?5, start_date = ?6, end_date = ?7, updated_at = ?8
         WHERE id = ?9",
        params![
            title,
            scope_id,
            description,
            frequency.as_str(),
            weekdays,
            start_date,
            end_date,
            now_utc(),
            id
        ],
    )?;
    Ok(())
}

pub fn set_active(connection: &Connection, id: &str, active: bool) -> Result<(), AppError> {
    connection.execute(
        "UPDATE recurrence_rules SET is_active = ?1, updated_at = ?2 WHERE id = ?3",
        params![active as i64, now_utc(), id],
    )?;
    Ok(())
}

pub fn stop(connection: &Connection, id: &str, today: &str) -> Result<(), AppError> {
    connection.execute(
        "UPDATE recurrence_rules
         SET is_active = 0, end_date = ?1, updated_at = ?2
         WHERE id = ?3",
        params![today, now_utc(), id],
    )?;
    Ok(())
}

pub fn set_generated_through(
    connection: &Connection,
    id: &str,
    date: &str,
) -> Result<(), AppError> {
    connection.execute(
        "UPDATE recurrence_rules SET generated_through = ?1, updated_at = ?2 WHERE id = ?3",
        params![date, now_utc(), id],
    )?;
    Ok(())
}

pub fn update_today_pending(
    connection: &Connection,
    id: &str,
    title: &str,
    scope_id: Option<&str>,
    today: &str,
) -> Result<(), AppError> {
    connection.execute(
        "UPDATE tasks
         SET title = ?1, scope_id = ?2, updated_at = ?3
         WHERE recurrence_rule_id = ?4
           AND original_scheduled_date = ?5
           AND completed_at IS NULL",
        params![title, scope_id, now_utc(), id, today],
    )?;
    Ok(())
}
