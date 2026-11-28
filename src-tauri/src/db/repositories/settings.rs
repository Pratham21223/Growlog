use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::AppError;
use crate::time::now_utc;

pub fn get(connection: &Connection, key: &str) -> Result<Option<String>, AppError> {
    Ok(connection
        .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()?)
}

pub fn all(connection: &Connection) -> Result<HashMap<String, String>, AppError> {
    let mut statement = connection.prepare("SELECT key, value FROM settings")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut settings = HashMap::new();
    for row in rows {
        let (key, value) = row?;
        settings.insert(key, value);
    }
    Ok(settings)
}

pub fn set(connection: &Connection, key: &str, value: &str) -> Result<(), AppError> {
    connection.execute(
        "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now_utc()],
    )?;
    Ok(())
}

#[cfg(test)]
pub fn delete(connection: &Connection, key: &str) -> Result<(), AppError> {
    connection.execute("DELETE FROM settings WHERE key = ?1", [key])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        db::migrations()
            .to_latest(&mut connection)
            .expect("migrations");
        connection
    }

    #[test]
    fn settings_round_trip() {
        let connection = connection();
        assert!(get(&connection, "theme").expect("get").is_none());
        set(&connection, "theme", "dark").expect("set");
        assert_eq!(
            get(&connection, "theme").expect("get").as_deref(),
            Some("dark")
        );
        set(&connection, "theme", "light").expect("update");
        assert_eq!(
            all(&connection)
                .expect("all")
                .get("theme")
                .map(String::as_str),
            Some("light")
        );
        delete(&connection, "theme").expect("delete");
        assert!(get(&connection, "theme").expect("get").is_none());
    }
}
