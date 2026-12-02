use chrono::NaiveDate;
use rusqlite::{Connection, params};
use serde::Serialize;

use crate::domain::date;
use crate::domain::streak;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayCount {
    pub date: String,
    pub completed: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreakStats {
    pub current: i64,
    pub longest: i64,
    pub total_active_days: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeeklyStats {
    pub completed: i64,
    pub active_days: i64,
    pub scheduled: i64,
    pub scheduled_completed: i64,
    pub completion_rate: f64,
    pub previous_completed: i64,
    pub previous_active_days: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyStats {
    pub completed: i64,
    pub active_days: i64,
    pub best_day: i64,
    pub best_day_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityPayload {
    pub range_start: String,
    pub range_end: String,
    pub days: Vec<DayCount>,
    pub streaks: StreakStats,
    pub weekly: WeeklyStats,
    pub monthly: MonthlyStats,
}

pub fn counts_between(
    connection: &Connection,
    start: &str,
    end: &str,
) -> Result<Vec<DayCount>, AppError> {
    let mut statement = connection.prepare(
        "SELECT scheduled_date, COUNT(*)
         FROM tasks
         WHERE completed_at IS NOT NULL
           AND scheduled_date BETWEEN ?1 AND ?2
         GROUP BY scheduled_date
         ORDER BY scheduled_date ASC",
    )?;
    let rows = statement.query_map(params![start, end], |row| {
        Ok(DayCount {
            date: row.get(0)?,
            completed: row.get(1)?,
        })
    })?;
    let mut counts = Vec::new();
    for row in rows {
        counts.push(row?);
    }
    Ok(counts)
}

fn count_completed_between(
    connection: &Connection,
    start: &str,
    end: &str,
) -> Result<i64, AppError> {
    Ok(connection.query_row(
        "SELECT COUNT(*) FROM tasks
         WHERE completed_at IS NOT NULL AND scheduled_date BETWEEN ?1 AND ?2",
        params![start, end],
        |row| row.get(0),
    )?)
}

fn count_active_days_between(
    connection: &Connection,
    start: &str,
    end: &str,
) -> Result<i64, AppError> {
    Ok(connection.query_row(
        "SELECT COUNT(DISTINCT scheduled_date) FROM tasks
         WHERE completed_at IS NOT NULL AND scheduled_date BETWEEN ?1 AND ?2",
        params![start, end],
        |row| row.get(0),
    )?)
}

fn scheduled_summary(
    connection: &Connection,
    start: &str,
    end: &str,
) -> Result<(i64, i64), AppError> {
    Ok(connection.query_row(
        "SELECT COUNT(*), SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END)
         FROM tasks
         WHERE scheduled_date BETWEEN ?1 AND ?2",
        params![start, end],
        |row| {
            let total: i64 = row.get(0)?;
            let completed: Option<i64> = row.get(1)?;
            Ok((total, completed.unwrap_or(0)))
        },
    )?)
}

pub fn distinct_completed_dates(connection: &Connection) -> Result<Vec<NaiveDate>, AppError> {
    let mut statement = connection.prepare(
        "SELECT DISTINCT scheduled_date FROM tasks
         WHERE completed_at IS NOT NULL
         ORDER BY scheduled_date ASC",
    )?;
    let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
    let mut dates = Vec::new();
    for row in rows {
        dates.push(date::parse_date(&row?)?);
    }
    Ok(dates)
}

fn weekly_stats(connection: &Connection, today: NaiveDate) -> Result<WeeklyStats, AppError> {
    let (start, end) = date::week_bounds(today);
    let (previous_start, previous_end) = date::week_bounds(start - chrono::Duration::days(1));
    let start = start.to_string();
    let end = end.to_string();
    let previous_start = previous_start.to_string();
    let previous_end = previous_end.to_string();

    let completed = count_completed_between(connection, &start, &end)?;
    let active_days = count_active_days_between(connection, &start, &end)?;
    let (scheduled, scheduled_completed) = scheduled_summary(connection, &start, &end)?;
    let previous_completed = count_completed_between(connection, &previous_start, &previous_end)?;
    let previous_active_days =
        count_active_days_between(connection, &previous_start, &previous_end)?;

    Ok(WeeklyStats {
        completed,
        active_days,
        scheduled,
        scheduled_completed,
        completion_rate: if scheduled == 0 {
            0.0
        } else {
            scheduled_completed as f64 / scheduled as f64
        },
        previous_completed,
        previous_active_days,
    })
}

fn monthly_stats(connection: &Connection, today: NaiveDate) -> Result<MonthlyStats, AppError> {
    let (start, end) = date::month_bounds(today);
    let start = start.to_string();
    let end = end.to_string();
    let counts = counts_between(connection, &start, &end)?;
    let completed: i64 = counts.iter().map(|day| day.completed).sum();
    let active_days = counts.len() as i64;
    let best = counts
        .iter()
        .max_by_key(|day| day.completed)
        .filter(|day| day.completed > 0);

    Ok(MonthlyStats {
        completed,
        active_days,
        best_day: best.map(|day| day.completed).unwrap_or(0),
        best_day_date: best.map(|day| day.date.clone()),
    })
}

pub fn activity_payload(
    connection: &Connection,
    today: NaiveDate,
) -> Result<ActivityPayload, AppError> {
    let range_end = today;
    let range_start = today - chrono::Duration::days(364);
    let start = range_start.to_string();
    let end = range_end.to_string();
    let days = counts_between(connection, &start, &end)?;
    let dates = distinct_completed_dates(connection)?;

    Ok(ActivityPayload {
        range_start: start,
        range_end: end,
        days,
        streaks: StreakStats {
            current: streak::current_streak(&dates, today),
            longest: streak::longest_streak(&dates),
            total_active_days: streak::total_active_days(&dates),
        },
        weekly: weekly_stats(connection, today)?,
        monthly: monthly_stats(connection, today)?,
    })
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

    #[test]
    fn year_counts_include_only_completed_tasks() {
        let connection = connection();
        let first = tasks::create(&connection, "First", None, "2026-11-28", 0).expect("first");
        let second = tasks::create(&connection, "Second", None, "2026-11-28", 0).expect("second");
        tasks::create(&connection, "Pending", None, "2026-11-28", 0).expect("pending");
        tasks::set_completed(&connection, &first.id, true).expect("complete first");
        tasks::set_completed(&connection, &second.id, true).expect("complete second");

        let counts = counts_between(&connection, "2026-01-01", "2026-12-31").expect("counts");
        let scheduled = counts
            .iter()
            .find(|day| day.date == "2026-11-28")
            .expect("scheduled day count");
        assert_eq!(scheduled.completed, 2);
    }

    #[test]
    fn completing_after_midnight_keeps_the_task_original_day() {
        let connection = connection();
        let task = tasks::create(&connection, "Late", None, "2026-11-28", 0).expect("task");
        let done = tasks::set_completed(&connection, &task.id, true).expect("complete");
        assert_eq!(done.completed_on.as_deref(), Some("2026-11-28"));
    }

    #[test]
    fn activity_payload_has_streak_and_monthly_data() {
        let connection = connection();
        let task =
            tasks::create(&connection, "Task", None, &crate::time::today_local(), 0).expect("task");
        tasks::set_completed(&connection, &task.id, true).expect("complete");

        let today = date::parse_date(&crate::time::today_local()).expect("today");
        let payload = activity_payload(&connection, today).expect("payload");
        assert_eq!(payload.range_end, crate::time::today_local());
        assert_eq!(
            payload.range_start,
            (today - chrono::Duration::days(364)).to_string()
        );
        assert_eq!(payload.streaks.current, 1);
        assert_eq!(payload.streaks.total_active_days, 1);
        assert_eq!(payload.monthly.completed, 1);
        assert_eq!(payload.monthly.active_days, 1);
        assert!(payload.weekly.completed >= 1);
    }
}
