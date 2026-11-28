use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::domain::date;
use crate::error::AppError;
use crate::time::{completion_stamp, now_utc, today_local};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub scope_id: Option<String>,
    pub scope_name: Option<String>,
    pub scope_color: Option<String>,
    pub scope_icon: Option<String>,
    pub original_scheduled_date: String,
    pub scheduled_date: String,
    pub completed_at: Option<String>,
    pub completed_on: Option<String>,
    pub recurrence_rule_id: Option<String>,
    pub priority: i64,
    pub carry_forward_days: i64,
    pub carried: bool,
    pub created_at: String,
    pub updated_at: String,
}

const SELECT_TASK: &str = "
    SELECT t.id, t.title, t.scope_id, s.name, s.color, s.icon,
           t.original_scheduled_date, t.scheduled_date,
           t.completed_at, t.completed_on, t.recurrence_rule_id, t.priority,
           t.created_at, t.updated_at
    FROM tasks t
    LEFT JOIN scopes s ON s.id = t.scope_id
";

fn map_task(row: &rusqlite::Row<'_>, today: &str) -> rusqlite::Result<Task> {
    let scheduled_date: String = row.get(7)?;
    let completed_at: Option<String> = row.get(8)?;
    let carry_forward_days = if completed_at.is_none() && scheduled_date.as_str() < today {
        date::days_between(&scheduled_date, today).unwrap_or(0)
    } else {
        0
    };
    Ok(Task {
        id: row.get(0)?,
        title: row.get(1)?,
        scope_id: row.get(2)?,
        scope_name: row.get(3)?,
        scope_color: row.get(4)?,
        scope_icon: row.get(5)?,
        original_scheduled_date: row.get(6)?,
        scheduled_date,
        completed_at,
        completed_on: row.get(9)?,
        recurrence_rule_id: row.get(10)?,
        priority: row.get(11)?,
        carry_forward_days,
        carried: carry_forward_days > 0,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
    })
}

fn collect(
    statement: &mut rusqlite::Statement<'_>,
    parameters: impl rusqlite::Params,
    today: &str,
) -> Result<Vec<Task>, AppError> {
    let rows = statement.query_map(parameters, |row| map_task(row, today))?;
    let mut tasks = Vec::new();
    for row in rows {
        tasks.push(row?);
    }
    Ok(tasks)
}

pub fn find_by_id(
    connection: &Connection,
    id: &str,
    today: &str,
) -> Result<Option<Task>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_TASK} WHERE t.id = ?1"))?;
    Ok(statement
        .query_row([id], |row| map_task(row, today))
        .optional()?)
}

pub fn list_for_date(
    connection: &Connection,
    scheduled_date: &str,
    today: &str,
) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK} WHERE t.scheduled_date = ?1
         ORDER BY (t.completed_at IS NOT NULL) ASC, t.priority DESC, t.created_at ASC"
    ))?;
    collect(&mut statement, [scheduled_date], today)
}

pub fn list_today(connection: &Connection, today: &str) -> Result<Vec<Task>, AppError> {
    list_for_date(connection, today, today)
}

pub fn list_carried(connection: &Connection, today: &str) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK}
         WHERE t.completed_at IS NULL AND t.scheduled_date < ?1
         ORDER BY t.scheduled_date ASC, t.priority DESC, t.created_at ASC"
    ))?;
    collect(&mut statement, [today], today)
}

pub fn list_completed_today(connection: &Connection, today: &str) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK}
         WHERE t.completed_on = ?1 AND t.scheduled_date < ?1
         ORDER BY t.completed_at DESC"
    ))?;
    collect(&mut statement, [today], today)
}

pub fn list_completed_on(
    connection: &Connection,
    completed_on: &str,
    today: &str,
) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK}
         WHERE t.completed_on = ?1
         ORDER BY t.completed_at DESC"
    ))?;
    collect(&mut statement, [completed_on], today)
}

pub fn list_range(
    connection: &Connection,
    start: &str,
    end: &str,
    today: &str,
) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK}
         WHERE t.scheduled_date BETWEEN ?1 AND ?2
         ORDER BY t.scheduled_date ASC, (t.completed_at IS NOT NULL) ASC, t.created_at ASC"
    ))?;
    collect(&mut statement, [start, end], today)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    pub date: String,
    pub total: i64,
    pub completed: i64,
    pub pending: i64,
    pub carried: i64,
}

pub fn search(
    connection: &Connection,
    query: &str,
    limit: u32,
    today: &str,
) -> Result<Vec<Task>, AppError> {
    let mut statement = connection.prepare(&format!(
        "{SELECT_TASK}
         WHERE instr(lower(t.title), lower(?1)) > 0
         ORDER BY (t.completed_at IS NOT NULL) ASC,
                  t.scheduled_date DESC, t.created_at DESC
         LIMIT ?2"
    ))?;
    collect(&mut statement, params![query, limit.clamp(1, 50)], today)
}

pub fn summary_range(
    connection: &Connection,
    start: &str,
    end: &str,
    today: &str,
) -> Result<Vec<DaySummary>, AppError> {
    let mut statement = connection.prepare(
        "SELECT scheduled_date,
                COUNT(*) AS total,
                SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN completed_at IS NULL AND scheduled_date < ?3 THEN 1 ELSE 0 END) AS carried
         FROM tasks
         WHERE scheduled_date BETWEEN ?1 AND ?2
         GROUP BY scheduled_date
         ORDER BY scheduled_date ASC",
    )?;
    let rows = statement.query_map(params![start, end, today], |row| {
        let total: i64 = row.get(1)?;
        let completed: i64 = row.get(2)?;
        Ok(DaySummary {
            date: row.get(0)?,
            total,
            completed,
            pending: total - completed,
            carried: row.get(3)?,
        })
    })?;
    let mut summaries = Vec::new();
    for row in rows {
        summaries.push(row?);
    }
    Ok(summaries)
}

pub fn create(
    connection: &Connection,
    title: &str,
    scope_id: Option<&str>,
    scheduled_date: &str,
    priority: i64,
) -> Result<Task, AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Task title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Task title must be 200 characters or fewer.",
        ));
    }
    let scheduled_date = date::validate_date(scheduled_date)?;
    ensure_scope(connection, scope_id)?;
    let priority = priority.clamp(0, 3);

    let now = now_utc();
    let id = uuid::Uuid::now_v7().to_string();
    connection.execute(
        "INSERT INTO tasks
            (id, title, scope_id, original_scheduled_date, scheduled_date, priority, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?6)",
        params![id, title, scope_id, scheduled_date, priority, now],
    )?;
    find_by_id(connection, &id, &today_local())?
        .ok_or_else(|| AppError::new("not_found", "Task not found after creation."))
}

pub fn update(
    connection: &Connection,
    id: &str,
    title: &str,
    scope_id: Option<&str>,
    scheduled_date: &str,
    priority: i64,
) -> Result<Task, AppError> {
    let existing = find_by_id(connection, id, &today_local())?
        .ok_or_else(|| AppError::new("not_found", "Task not found."))?;
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::new("validation", "Task title cannot be empty."));
    }
    if title.chars().count() > 200 {
        return Err(AppError::new(
            "validation",
            "Task title must be 200 characters or fewer.",
        ));
    }
    let scheduled_date = date::validate_date(scheduled_date)?;
    ensure_scope(connection, scope_id)?;
    let priority = priority.clamp(0, 3);

    connection.execute(
        "UPDATE tasks
         SET title = ?1, scope_id = ?2, scheduled_date = ?3, priority = ?4,
             updated_at = ?5
         WHERE id = ?6",
        params![title, scope_id, scheduled_date, priority, now_utc(), id],
    )?;

    find_by_id(connection, id, &today_local())?
        .ok_or_else(|| AppError::new("not_found", "Task not found after update."))
        .map(|mut task| {
            // Keep the immutable occurrence date explicit even though it was not
            // touched by the UPDATE.
            task.original_scheduled_date = existing.original_scheduled_date;
            task
        })
}

pub fn set_completed(connection: &Connection, id: &str, completed: bool) -> Result<Task, AppError> {
    if find_by_id(connection, id, &today_local())?.is_none() {
        return Err(AppError::new("not_found", "Task not found."));
    }

    if completed {
        let (completed_at, completed_on) = completion_stamp();
        connection.execute(
            "UPDATE tasks
             SET completed_at = ?1, completed_on = ?2, updated_at = ?1
             WHERE id = ?3",
            params![completed_at, completed_on, id],
        )?;
    } else {
        connection.execute(
            "UPDATE tasks
             SET completed_at = NULL, completed_on = NULL, updated_at = ?1
             WHERE id = ?2",
            params![now_utc(), id],
        )?;
    }

    find_by_id(connection, id, &today_local())?
        .ok_or_else(|| AppError::new("not_found", "Task not found after completion."))
}

pub fn delete(connection: &Connection, id: &str) -> Result<(), AppError> {
    connection.execute("DELETE FROM tasks WHERE id = ?1", [id])?;
    Ok(())
}

fn ensure_scope(connection: &Connection, scope_id: Option<&str>) -> Result<(), AppError> {
    let Some(scope_id) = scope_id else {
        return Ok(());
    };
    let exists: i64 = connection.query_row(
        "SELECT COUNT(*) FROM scopes WHERE id = ?1",
        [scope_id],
        |row| row.get(0),
    )?;
    if exists == 0 {
        return Err(AppError::new(
            "validation",
            "The selected scope does not exist.",
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayStats {
    pub total: i64,
    pub completed: i64,
    pub pending: i64,
    pub carried: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayPayload {
    pub date: String,
    pub tasks: Vec<Task>,
    pub carried: Vec<Task>,
    pub completed_today: Vec<Task>,
    pub stats: TodayStats,
}

pub fn today_payload(connection: &Connection, today: &str) -> Result<TodayPayload, AppError> {
    let tasks = list_today(connection, today)?;
    let carried = list_carried(connection, today)?;
    let completed_today = list_completed_today(connection, today)?;
    let completed = tasks
        .iter()
        .filter(|task| task.completed_at.is_some())
        .count() as i64;
    let total = tasks.len() as i64;

    Ok(TodayPayload {
        date: today.to_string(),
        tasks,
        carried: carried.clone(),
        completed_today,
        stats: TodayStats {
            total,
            completed,
            pending: total - completed,
            carried: carried.len() as i64,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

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

    #[test]
    fn create_and_complete_task() {
        let connection = connection();
        let task = create(&connection, "Solve CSES", None, "2026-11-28", 0).expect("create");
        assert_eq!(task.original_scheduled_date, "2026-11-28");
        assert!(!task.carried);

        let done = set_completed(&connection, &task.id, true).expect("complete");
        assert!(done.completed_at.is_some());
        assert!(done.completed_on.is_some());

        let undone = set_completed(&connection, &task.id, false).expect("uncomplete");
        assert!(undone.completed_at.is_none());
        assert!(undone.completed_on.is_none());
    }

    #[test]
    fn reschedule_preserves_original_and_completion_day() {
        let connection = connection();
        let task = create(&connection, "Task", None, "2026-11-28", 0).expect("create");
        let done = set_completed(&connection, &task.id, true).expect("complete");
        let completed_on = done.completed_on.clone();

        let moved = update(&connection, &task.id, "Task", None, "2026-11-30", 0).expect("update");
        assert_eq!(moved.original_scheduled_date, "2026-11-28");
        assert_eq!(moved.scheduled_date, "2026-11-30");
        assert_eq!(moved.completed_on, completed_on);
    }

    #[test]
    fn carried_days_are_derived_from_original_schedule() {
        let connection = connection();
        let task = create(&connection, "Old task", None, "2026-11-24", 0).expect("create");
        let mut statement = connection
            .prepare(&format!("{SELECT_TASK} WHERE t.id = ?1"))
            .expect("prepare");
        let loaded = statement
            .query_row([&task.id], |row| map_task(row, "2026-11-28"))
            .expect("load");
        assert_eq!(loaded.carry_forward_days, 4);
        assert!(loaded.carried);
    }

    #[test]
    fn today_payload_separates_sections() {
        let connection = connection();
        create(&connection, "Today", None, "2026-11-28", 0).expect("today");
        create(&connection, "Carried", None, "2026-11-24", 0).expect("carried");
        let done = create(&connection, "Done", None, "2026-11-25", 0).expect("done");
        set_completed(&connection, &done.id, true).expect("complete");
        // Completion is stamped with the real local day; only assert the
        // structural sections that do not depend on the wall clock.
        let payload = today_payload(&connection, "2026-11-28").expect("payload");
        assert_eq!(payload.tasks.len(), 1);
        assert_eq!(payload.carried.len(), 1);
        assert_eq!(payload.stats.carried, 1);
    }

    #[test]
    fn search_matches_titles_case_insensitively() {
        let connection = connection();
        create(&connection, "Solve CSES problems", None, "2026-11-28", 0).expect("a");
        create(&connection, "Read Rust book", None, "2026-11-27", 0).expect("b");
        let results = search(&connection, "cses", 10, "2026-11-28").expect("search");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].title, "Solve CSES problems");
        assert!(
            search(&connection, "missing", 10, "2026-11-28")
                .expect("search")
                .is_empty()
        );
    }

    #[test]
    fn range_lists_and_summarizes() {
        let connection = connection();
        create(&connection, "A", None, "2026-11-02", 0).expect("a");
        let b = create(&connection, "B", None, "2026-11-02", 0).expect("b");
        create(&connection, "C", None, "2026-11-03", 0).expect("c");
        set_completed(&connection, &b.id, true).expect("complete");

        let range =
            list_range(&connection, "2026-11-01", "2026-11-07", "2026-11-04").expect("range");
        assert_eq!(range.len(), 3);

        let summary =
            summary_range(&connection, "2026-11-01", "2026-11-07", "2026-11-04").expect("summary");
        let day = summary
            .iter()
            .find(|day| day.date == "2026-11-02")
            .expect("day");
        assert_eq!(day.total, 2);
        assert_eq!(day.completed, 1);
        assert_eq!(day.pending, 1);
        assert_eq!(day.carried, 1);
    }
}
