use std::path::Path;
use std::time::Duration;

pub mod repositories;

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};

use crate::error::AppError;

pub(crate) fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("../../migrations/0001_bootstrap.sql")),
        M::up(include_str!("../../migrations/0002_initial.sql")),
        M::up(include_str!("../../migrations/0003_priority_pins.sql")),
        M::up(include_str!("../../migrations/0004_task_sort_order.sql")),
        M::up(include_str!("../../migrations/0005_learning_notes.sql")),
        M::up(include_str!("../../migrations/0006_lan_sync.sql")),
        M::up(include_str!("../../migrations/0007_scope_archive.sql")),
    ])
}

pub fn open(path: &Path) -> Result<Connection, AppError> {
    let mut connection = Connection::open(path)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA synchronous = NORMAL;
         PRAGMA recursive_triggers = OFF;",
    )?;
    migrations().to_latest(&mut connection)?;
    Ok(connection)
}

pub fn schema_version(connection: &Connection) -> Result<i64, AppError> {
    Ok(connection.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

pub fn fts5_available(connection: &Connection) -> bool {
    let result = (|| -> rusqlite::Result<i64> {
        connection.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS temp.fts_probe USING fts5(content);
             DELETE FROM temp.fts_probe;
             INSERT INTO temp.fts_probe(content) VALUES ('growlog');",
        )?;
        connection.query_row(
            "SELECT count(*) FROM temp.fts_probe WHERE fts_probe MATCH 'growlog'",
            [],
            |row| row.get(0),
        )
    })();

    let _ = connection.execute_batch("DROP TABLE IF EXISTS temp.fts_probe;");
    matches!(result, Ok(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_apply_and_are_idempotent() {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        migrations()
            .to_latest(&mut connection)
            .expect("first migration");
        migrations()
            .to_latest(&mut connection)
            .expect("second migration");
        assert_eq!(schema_version(&connection).expect("schema version"), 7);
    }

    #[test]
    fn fts5_is_available_in_bundled_sqlite() {
        let connection = Connection::open_in_memory().expect("in-memory database");
        assert!(fts5_available(&connection));
    }
}
