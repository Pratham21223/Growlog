use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::domain::date;
use crate::error::AppError;
use crate::time::now_utc;

const SELECT_NOTE: &str = "SELECT entry_date, body, created_at, updated_at FROM learning_notes";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LearningNote {
    pub entry_date: String,
    pub body: String,
    pub created_at: String,
    pub updated_at: String,
}

fn map_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<LearningNote> {
    Ok(LearningNote {
        entry_date: row.get(0)?,
        body: row.get(1)?,
        created_at: row.get(2)?,
        updated_at: row.get(3)?,
    })
}

pub fn get(connection: &Connection, entry_date: &str) -> Result<Option<LearningNote>, AppError> {
    let entry_date = date::validate_date(entry_date)?;
    let mut statement = connection.prepare(&format!("{SELECT_NOTE} WHERE entry_date = ?1"))?;
    Ok(statement.query_row([entry_date], map_note).optional()?)
}

pub fn save(
    connection: &Connection,
    entry_date: &str,
    body: &str,
) -> Result<Option<LearningNote>, AppError> {
    let entry_date = date::validate_date(entry_date)?;
    let body = body.trim();
    if body.is_empty() {
        connection.execute(
            "DELETE FROM learning_notes WHERE entry_date = ?1",
            [entry_date.as_str()],
        )?;
        return Ok(None);
    }
    if body.chars().count() > 20_000 {
        return Err(AppError::new(
            "validation",
            "A learning note must be 20,000 characters or fewer.",
        ));
    }

    let now = now_utc();
    connection.execute(
        "INSERT INTO learning_notes (entry_date, body, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(entry_date) DO UPDATE SET
             body = excluded.body,
             updated_at = excluded.updated_at",
        params![entry_date, body, now],
    )?;
    get(connection, &entry_date)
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
    fn saves_updates_and_clears_a_daily_note() {
        let connection = connection();
        assert!(get(&connection, "2026-11-29").expect("get").is_none());

        let saved = save(
            &connection,
            "2026-11-29",
            "  Monotonic stack: pop while smaller.\n",
        )
        .expect("save")
        .expect("note");
        assert_eq!(saved.entry_date, "2026-11-29");
        assert_eq!(saved.body, "Monotonic stack: pop while smaller.");

        let updated = save(&connection, "2026-11-29", "Two pointers.")
            .expect("update")
            .expect("note");
        assert_eq!(updated.body, "Two pointers.");
        assert_eq!(
            get(&connection, "2026-11-29")
                .expect("get")
                .expect("note")
                .body,
            "Two pointers."
        );
        assert!(get(&connection, "2026-11-28").expect("get").is_none());

        assert!(
            save(&connection, "2026-11-29", "   ")
                .expect("clear")
                .is_none()
        );
        assert!(get(&connection, "2026-11-29").expect("get").is_none());
    }

    #[test]
    fn validates_dates_and_body_size() {
        let connection = connection();
        assert!(get(&connection, "29-11-2026").is_err());
        assert!(save(&connection, "2026-11-29", &"x".repeat(20_001)).is_err());
    }
}
