use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::error::AppError;
use crate::time::now_utc;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub color: String,
    pub icon: String,
    pub created_at: String,
    pub updated_at: String,
    pub archived: bool,
    pub archived_at: Option<String>,
    pub task_count: i64,
    pub note_count: i64,
}

const SELECT_SCOPE: &str = "
    SELECT s.id, s.name, s.slug, s.description, s.color, s.icon,
           s.created_at, s.updated_at, s.archived, s.archived_at,
           (SELECT COUNT(*) FROM tasks t WHERE t.scope_id = s.id) AS task_count,
           (SELECT COUNT(*) FROM notes n WHERE n.scope_id = s.id AND n.state != 'missing') AS note_count
    FROM scopes s
";

fn map_scope(row: &rusqlite::Row<'_>) -> rusqlite::Result<Scope> {
    Ok(Scope {
        id: row.get(0)?,
        name: row.get(1)?,
        slug: row.get(2)?,
        description: row.get(3)?,
        color: row.get(4)?,
        icon: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        archived: row.get::<_, i64>(8)? != 0,
        archived_at: row.get(9)?,
        task_count: row.get(10)?,
        note_count: row.get(11)?,
    })
}

pub fn list(connection: &Connection, include_archived: bool) -> Result<Vec<Scope>, AppError> {
    let filter = if include_archived {
        ""
    } else {
        " WHERE s.archived = 0"
    };
    let mut statement = connection.prepare(&format!(
        "{SELECT_SCOPE}{filter} ORDER BY s.name COLLATE NOCASE ASC"
    ))?;
    let rows = statement.query_map([], map_scope)?;
    let mut scopes = Vec::new();
    for row in rows {
        scopes.push(row?);
    }
    Ok(scopes)
}

pub fn find_by_id(connection: &Connection, id: &str) -> Result<Option<Scope>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_SCOPE} WHERE s.id = ?1"))?;
    Ok(statement.query_row([id], map_scope).optional()?)
}

pub fn find_by_slug(connection: &Connection, slug: &str) -> Result<Option<Scope>, AppError> {
    let mut statement = connection.prepare(&format!("{SELECT_SCOPE} WHERE s.slug = ?1"))?;
    Ok(statement.query_row([slug], map_scope).optional()?)
}

pub fn name_exists(
    connection: &Connection,
    name: &str,
    excluding_id: Option<&str>,
) -> Result<bool, AppError> {
    let count: i64 = match excluding_id {
        Some(id) => connection.query_row(
            "SELECT COUNT(*) FROM scopes WHERE name = ?1 COLLATE NOCASE AND id != ?2",
            params![name, id],
            |row| row.get(0),
        )?,
        None => connection.query_row(
            "SELECT COUNT(*) FROM scopes WHERE name = ?1 COLLATE NOCASE",
            [name],
            |row| row.get(0),
        )?,
    };
    Ok(count > 0)
}

pub fn slug_exists(connection: &Connection, slug: &str) -> Result<bool, AppError> {
    let count: i64 = connection.query_row(
        "SELECT COUNT(*) FROM scopes WHERE slug = ?1",
        [slug],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

pub fn insert(connection: &Connection, scope: &Scope) -> Result<(), AppError> {
    connection.execute(
        "INSERT INTO scopes (id, name, slug, description, color, icon, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            scope.id,
            scope.name,
            scope.slug,
            scope.description,
            scope.color,
            scope.icon,
            scope.created_at,
            scope.updated_at
        ],
    )?;
    Ok(())
}

pub fn update(
    connection: &Connection,
    id: &str,
    name: &str,
    description: &str,
    color: &str,
    icon: &str,
) -> Result<Scope, AppError> {
    let updated_at = now_utc();
    let changed = connection.execute(
        "UPDATE scopes
         SET name = ?1, description = ?2, color = ?3, icon = ?4, updated_at = ?5
         WHERE id = ?6",
        params![name, description, color, icon, updated_at, id],
    )?;
    if changed == 0 {
        return Err(AppError::new("not_found", "Scope not found."));
    }
    find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found after update."))
}

pub fn delete(connection: &Connection, id: &str) -> Result<(), AppError> {
    connection.execute("DELETE FROM scopes WHERE id = ?1", [id])?;
    Ok(())
}

pub fn set_archived(connection: &Connection, id: &str, archived: bool) -> Result<Scope, AppError> {
    let updated_at = now_utc();
    let archived_at = archived.then(|| updated_at.clone());
    let changed = connection.execute(
        "UPDATE scopes
         SET archived = ?1, archived_at = ?2, updated_at = ?3
         WHERE id = ?4",
        params![archived as i64, archived_at, updated_at, id],
    )?;
    if changed == 0 {
        return Err(AppError::new("not_found", "Scope not found."));
    }
    find_by_id(connection, id)?
        .ok_or_else(|| AppError::new("not_found", "Scope not found after archive update."))
}

pub fn reassign_tasks(
    connection: &Connection,
    scope_id: &str,
    destination: Option<&str>,
) -> Result<(), AppError> {
    connection.execute(
        "UPDATE tasks SET scope_id = ?1, updated_at = ?2 WHERE scope_id = ?3",
        params![destination, now_utc(), scope_id],
    )?;
    Ok(())
}

pub fn reassign_notes(
    connection: &Connection,
    scope_id: &str,
    destination: Option<&str>,
) -> Result<(), AppError> {
    connection.execute(
        "UPDATE notes SET scope_id = ?1, updated_at = ?2 WHERE scope_id = ?3",
        params![destination, now_utc(), scope_id],
    )?;
    Ok(())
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

    fn scope(id: &str, name: &str, slug: &str) -> Scope {
        let now = now_utc();
        Scope {
            id: id.to_string(),
            name: name.to_string(),
            slug: slug.to_string(),
            description: String::new(),
            color: "#2e7d4f".to_string(),
            icon: "folder".to_string(),
            created_at: now.clone(),
            updated_at: now,
            archived: false,
            archived_at: None,
            task_count: 0,
            note_count: 0,
        }
    }

    #[test]
    fn insert_list_update_delete_scope() {
        let connection = connection();
        insert(&connection, &scope("s1", "CP", "cp")).expect("insert");

        let scopes = list(&connection, false).expect("list");
        assert_eq!(scopes.len(), 1);
        assert_eq!(scopes[0].name, "CP");

        let updated = update(
            &connection,
            "s1",
            "Competitive Programming",
            "Algorithms",
            "#123456",
            "code",
        )
        .expect("update");
        assert_eq!(updated.name, "Competitive Programming");
        assert_eq!(updated.slug, "cp");

        delete(&connection, "s1").expect("delete");
        assert!(list(&connection, false).expect("list").is_empty());
    }

    #[test]
    fn names_are_case_insensitively_unique() {
        let connection = connection();
        insert(&connection, &scope("s1", "CP", "cp")).expect("insert");
        assert!(name_exists(&connection, "cp", None).expect("check"));
        assert!(name_exists(&connection, "CP", Some("s2")).expect("check"));
    }

    #[test]
    fn delete_reassigns_related_records() {
        let connection = connection();
        insert(&connection, &scope("s1", "CP", "cp")).expect("insert");
        insert(&connection, &scope("s2", "Dev", "dev")).expect("insert");
        let now = now_utc();
        connection
            .execute(
                "INSERT INTO tasks (id, title, scope_id, original_scheduled_date, scheduled_date, created_at, updated_at)
                 VALUES ('t1', 'Task', 's1', '2026-11-28', '2026-11-28', ?1, ?1)",
                [&now],
            )
            .expect("task");
        connection
            .execute(
                "INSERT INTO notes (id, title, scope_id, file_path, created_at, updated_at)
                 VALUES ('n1', 'Note', 's1', 'CP/note.md', ?1, ?1)",
                [&now],
            )
            .expect("note");

        reassign_tasks(&connection, "s1", Some("s2")).expect("reassign tasks");
        reassign_notes(&connection, "s1", Some("s2")).expect("reassign notes");
        delete(&connection, "s1").expect("delete");

        let task_scope: Option<String> = connection
            .query_row("SELECT scope_id FROM tasks WHERE id = 't1'", [], |row| {
                row.get(0)
            })
            .expect("task scope");
        let note_scope: Option<String> = connection
            .query_row("SELECT scope_id FROM notes WHERE id = 'n1'", [], |row| {
                row.get(0)
            })
            .expect("note scope");
        assert_eq!(task_scope.as_deref(), Some("s2"));
        assert_eq!(note_scope.as_deref(), Some("s2"));
    }
}
