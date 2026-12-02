use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use chrono::NaiveDate;
use rusqlite::{Connection, params};

use crate::db::repositories::scopes as scope_repo;
use crate::domain::date;
use crate::error::AppError;
use crate::services::notes;
use crate::services::scopes as scope_service;

/// Serialises the read-modify-write cycle for monthly learning notes. The note
/// itself stays the source of truth on disk; this only prevents two in-process
/// saves from replacing each other.
static LEARNINGS_LOCK: Mutex<()> = Mutex::new(());

const LEARNINGS_SCOPE_NAME: &str = "Monthly Learning";
const TABLE_HEADER: &str = "| Date | Learning |\n|---|---|";

fn lock_learnings() -> Result<std::sync::MutexGuard<'static, ()>, AppError> {
    LEARNINGS_LOCK
        .lock()
        .map_err(|_| AppError::new("learnings_lock", "The learnings lock is poisoned."))
}

fn month_stem(date: NaiveDate) -> String {
    date.format("%m-%y").to_string()
}

fn legacy_month_stem(date: NaiveDate) -> String {
    date.format("%b-%y").to_string()
}

fn display_date(date: NaiveDate) -> String {
    date.format("%d %b %Y").to_string()
}

fn note_relative_path(date: NaiveDate, scope_slug: &str) -> String {
    format!("{scope_slug}/{}.md", month_stem(date))
}

fn legacy_note_relative_path(date: NaiveDate) -> String {
    format!("Notes/{}.md", legacy_month_stem(date))
}

fn render_body(date: NaiveDate, entries: &BTreeMap<NaiveDate, String>) -> String {
    let mut body = format!("# {} — Learnings\n\n{TABLE_HEADER}\n", date.format("%B %Y"));
    for (entry_date, text) in entries {
        body.push_str(&format!(
            "| {} | {} |\n",
            display_date(*entry_date),
            escape_cell(text)
        ));
    }
    body
}

fn escape_cell(text: &str) -> String {
    text.trim()
        .replace('\\', "\\\\")
        .replace('|', "\\|")
        .replace("\r\n", "\n")
        .replace('\n', "<br>")
}

fn split_row(line: &str) -> Vec<String> {
    let trimmed = line.trim().trim_start_matches('|').trim_end_matches('|');
    let mut cells = Vec::new();
    let mut current = String::new();
    let mut escaped = false;
    for character in trimmed.chars() {
        if escaped {
            current.push(character);
            escaped = false;
        } else if character == '\\' {
            escaped = true;
        } else if character == '|' {
            cells.push(current.trim().to_string());
            current.clear();
        } else {
            current.push(character);
        }
    }
    cells.push(current.trim().to_string());
    cells
}

fn parse_body(body: &str) -> BTreeMap<NaiveDate, String> {
    let mut entries = BTreeMap::new();
    for line in body.lines() {
        let line = line.trim();
        if !line.starts_with('|') {
            continue;
        }
        let cells = split_row(line);
        if cells.len() < 2 {
            continue;
        }
        let first = cells[0].trim();
        if first.eq_ignore_ascii_case("date")
            || first
                .chars()
                .all(|character| matches!(character, '-' | ':'))
        {
            continue;
        }
        let parsed = NaiveDate::parse_from_str(first, "%d %b %Y")
            .or_else(|_| NaiveDate::parse_from_str(first, "%Y-%m-%d"));
        let Ok(entry_date) = parsed else {
            continue;
        };
        let text = cells[1].replace("<br>", "\n");
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        entries.insert(entry_date, text.to_string());
    }
    entries
}

/// Read a monthly file directly so simply opening the Calendar does not update
/// the note's "last viewed" entry in the Vault.
fn read_body_at(vault_path: &Path, relative: &str) -> Result<Option<String>, AppError> {
    let absolute = vault_path.join(relative);
    if !absolute.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
    let (_, body) = notes::split_frontmatter(&content);
    Ok(Some(body.to_string()))
}

fn find_learning_scope(connection: &Connection) -> Result<Option<scope_repo::Scope>, AppError> {
    Ok(scope_repo::list(connection, true)?
        .into_iter()
        .find(|scope| scope.name.eq_ignore_ascii_case(LEARNINGS_SCOPE_NAME)))
}

fn ensure_learning_scope(
    connection: &Connection,
    vault_path: &Path,
) -> Result<scope_repo::Scope, AppError> {
    if let Some(scope) = find_learning_scope(connection)? {
        return Ok(scope);
    }
    scope_service::create(
        connection,
        vault_path,
        scope_service::ScopeInput {
            name: LEARNINGS_SCOPE_NAME.to_string(),
            description: None,
            color: None,
            icon: None,
        },
    )
}

fn ensure_month_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    date: NaiveDate,
) -> Result<notes::NoteSummary, AppError> {
    let stem = month_stem(date);
    let (scope, relative, migrated_id) = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        let scope = ensure_learning_scope(&connection, vault_path)?;
        let relative = note_relative_path(date, &scope.slug);

        if let Some(note) = notes::find_by_file_path(&connection, &relative)? {
            return Ok(note);
        }

        // Files created by the first version of this feature lived in Notes/
        // with a Dec-26 style name. Move them into the scope instead of
        // orphaning existing entries.
        let mut migrated_id = None;
        let legacy_relative = legacy_note_relative_path(date);
        let target_exists = vault_path.join(&relative).is_file();
        if !target_exists {
            if notes::find_by_file_path(&connection, &legacy_relative)?.is_none()
                && vault_path.join(&legacy_relative).is_file()
            {
                notes::reconcile_vault(&connection, vault_path)?;
            }
            if let Some(note) = notes::find_by_file_path(&connection, &legacy_relative)?
                && vault_path.join(&legacy_relative).is_file()
            {
                let legacy_absolute = vault_path.join(&legacy_relative);
                let target = vault_path.join(&relative);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|error| {
                        AppError::io(format!("Cannot create {}", parent.display()), error)
                    })?;
                }
                fs::rename(&legacy_absolute, &target).map_err(|error| {
                    AppError::io(
                        format!(
                            "Cannot move {} to {}",
                            legacy_absolute.display(),
                            target.display()
                        ),
                        error,
                    )
                })?;
                connection.execute(
                    "UPDATE notes
                     SET title = ?1, scope_id = ?2, file_path = ?3, state = 'active',
                         archived_at = NULL, updated_at = ?4
                     WHERE id = ?5",
                    params![stem, scope.id, relative, crate::time::now_utc(), note.id],
                )?;
                migrated_id = Some(note.id);
            }
        }

        if migrated_id.is_none() && vault_path.join(&relative).is_file() {
            notes::reconcile_vault(&connection, vault_path)?;
            if let Some(note) = notes::find_by_file_path(&connection, &relative)? {
                return Ok(note);
            }
        }

        (scope, relative, migrated_id)
    };

    if let Some(id) = migrated_id {
        let body = read_body_at(vault_path, &relative)?.unwrap_or_default();
        let detail = notes::save_note(db, vault_path, &id, &stem, &body, None, true)?;
        return Ok(detail.note);
    }

    let body = render_body(date, &BTreeMap::new());
    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::create_note_named_locked(
        &connection,
        vault_path,
        &stem,
        Some(&scope.id),
        Some(&body),
        Some(&stem),
    )
}

pub fn get_learning(
    db: &Mutex<Connection>,
    vault_path: &Path,
    value: &str,
) -> Result<Option<String>, AppError> {
    let date = date::parse_date(value)?;
    let scope_slug = {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        find_learning_scope(&connection)?.map(|scope| scope.slug)
    };

    let mut body = match scope_slug {
        Some(slug) => read_body_at(vault_path, &note_relative_path(date, &slug))?,
        None => None,
    };
    if body.is_none() {
        body = read_body_at(vault_path, &legacy_note_relative_path(date))?;
    }

    let Some(body) = body else {
        return Ok(None);
    };
    Ok(parse_body(&body).remove(&date))
}

pub fn save_learning(
    db: &Mutex<Connection>,
    vault_path: &Path,
    value: &str,
    text: &str,
) -> Result<Option<String>, AppError> {
    let date = date::parse_date(value)?;
    let _guard = lock_learnings()?;

    let note = ensure_month_note(db, vault_path, date)?;
    let body = read_body_at(vault_path, &note.file_path)?
        .ok_or_else(|| AppError::new("not_found", "The monthly learning file is missing."))?;
    let mut entries = parse_body(&body);

    let text = text.replace("\r\n", "\n");
    let text = text.trim();
    let saved = if text.is_empty() {
        entries.remove(&date);
        None
    } else {
        entries.insert(date, text.to_string());
        Some(text.to_string())
    };

    let updated = render_body(date, &entries);
    if updated.trim() != body.trim() {
        notes::save_note(db, vault_path, &note.id, &note.title, &updated, None, true)?;
    }
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::services::notes;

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

    fn db_with_vault() -> (Mutex<Connection>, tempfile::TempDir) {
        (
            Mutex::new(connection()),
            tempfile::tempdir().expect("vault"),
        )
    }

    fn day(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").expect("test date")
    }

    fn monthly_relative(db: &Mutex<Connection>, value: &str) -> String {
        let connection = db.lock().expect("db");
        let scope = find_learning_scope(&connection)
            .expect("scope lookup")
            .expect("monthly learning scope");
        note_relative_path(day(value), &scope.slug)
    }

    #[test]
    fn creates_monthly_file_and_upserts_rows() {
        let (db, vault) = db_with_vault();
        assert_eq!(
            save_learning(&db, vault.path(), "2026-12-02", "Learned how rebase works.")
                .expect("first save")
                .as_deref(),
            Some("Learned how rebase works.")
        );

        let file = vault.path().join(monthly_relative(&db, "2026-12-02"));
        assert!(file.is_file());
        let content = fs::read_to_string(&file).expect("monthly file");
        assert!(content.contains("# December 2026 — Learnings"));
        assert!(content.contains("| 02 Dec 2026 | Learned how rebase works. |"));
        assert!(!content.contains("01 Dec 2026"));

        save_learning(
            &db,
            vault.path(),
            "2026-12-01",
            "An earlier entry, added second.",
        )
        .expect("second save");
        save_learning(&db, vault.path(), "2026-12-02", "Rebase, but clearer.")
            .expect("update save");

        let content = fs::read_to_string(&file).expect("monthly file");
        assert_eq!(content.matches("02 Dec 2026").count(), 1);
        assert!(content.contains("| 02 Dec 2026 | Rebase, but clearer. |"));
        assert!(
            content.find("01 Dec 2026").expect("first row")
                < content.find("02 Dec 2026").expect("second row")
        );

        assert_eq!(
            get_learning(&db, vault.path(), "2026-12-02")
                .expect("read")
                .as_deref(),
            Some("Rebase, but clearer.")
        );
        assert_eq!(
            get_learning(&db, vault.path(), "2026-12-03").expect("read"),
            None
        );
    }

    #[test]
    fn escapes_table_characters_and_multiline_text() {
        let (db, vault) = db_with_vault();
        let text = "Pipes | are fine\nand so is a backslash \\";
        save_learning(&db, vault.path(), "2026-12-05", text).expect("save");

        let content = fs::read_to_string(vault.path().join(monthly_relative(&db, "2026-12-05")))
            .expect("monthly file");
        assert!(content.contains("Pipes \\| are fine<br>and so is a backslash \\\\"));
        assert_eq!(
            get_learning(&db, vault.path(), "2026-12-05")
                .expect("read")
                .as_deref(),
            Some(text)
        );
    }

    #[test]
    fn clearing_a_learning_removes_its_row() {
        let (db, vault) = db_with_vault();
        save_learning(&db, vault.path(), "2026-12-08", "Temporary").expect("save");
        assert_eq!(
            save_learning(&db, vault.path(), "2026-12-08", "   ").expect("clear"),
            None
        );
        assert_eq!(
            get_learning(&db, vault.path(), "2026-12-08").expect("read"),
            None
        );
        let content = fs::read_to_string(vault.path().join(monthly_relative(&db, "2026-12-08")))
            .expect("monthly file");
        assert!(!content.contains("08 Dec 2026"));
    }

    #[test]
    fn monthly_notes_live_in_the_monthly_learning_scope() {
        let (db, vault) = db_with_vault();
        save_learning(&db, vault.path(), "2026-12-03", "December").expect("save");
        save_learning(&db, vault.path(), "2027-01-03", "New year").expect("save");

        let connection = db.lock().expect("db");
        let scopes = scope_repo::list(&connection, true).expect("scopes");
        let learning_scopes: Vec<_> = scopes
            .iter()
            .filter(|scope| scope.name == LEARNINGS_SCOPE_NAME)
            .collect();
        assert_eq!(learning_scopes.len(), 1);
        let scope = learning_scopes[0];

        let december_date = day("2026-12-03");
        let december =
            notes::find_by_file_path(&connection, &note_relative_path(december_date, &scope.slug))
                .expect("lookup")
                .expect("indexed note");
        assert_eq!(december.title, month_stem(december_date));
        assert_eq!(december.scope_id.as_deref(), Some(scope.id.as_str()));

        let january_date = day("2027-01-03");
        let january =
            notes::find_by_file_path(&connection, &note_relative_path(january_date, &scope.slug))
                .expect("lookup")
                .expect("indexed note");
        assert_eq!(january.title, month_stem(january_date));
        assert_eq!(january.scope_id.as_deref(), Some(scope.id.as_str()));
    }

    #[test]
    fn migrates_legacy_monthly_notes_into_the_scope() {
        let (db, vault) = db_with_vault();
        let legacy = notes::create_note_locked(
            &db.lock().expect("db"),
            vault.path(),
            "December 2026 — Learnings",
            None,
            Some("# December 2026 — Learnings\n\n| Date | Learning |\n|---|---|\n| 02 Dec 2026 | Old entry |"),
        )
        .expect("legacy note");
        assert_eq!(legacy.file_path, "Notes/december-2026-learnings.md");

        // Rename the file to the shape the first learnings build used.
        let old_path = vault.path().join("Notes/december-2026-learnings.md");
        let legacy_relative = legacy_note_relative_path(day("2026-12-04"));
        let legacy_path = vault.path().join(&legacy_relative);
        fs::rename(&old_path, &legacy_path).expect("rename legacy");
        {
            let connection = db.lock().expect("db");
            connection
                .execute(
                    "UPDATE notes SET file_path = ?1 WHERE id = ?2",
                    params![legacy_relative, legacy.id],
                )
                .expect("update legacy path");
        }

        assert_eq!(
            save_learning(&db, vault.path(), "2026-12-04", "New entry")
                .expect("save")
                .as_deref(),
            Some("New entry")
        );

        assert!(!legacy_path.exists());
        let migrated = vault.path().join(monthly_relative(&db, "2026-12-04"));
        assert!(migrated.exists());
        let content = fs::read_to_string(&migrated).expect("monthly file");
        assert!(content.contains("Old entry"));
        assert!(content.contains("New entry"));

        let migrated_relative = monthly_relative(&db, "2026-12-04");
        let connection = db.lock().expect("db");
        let note = notes::find_by_file_path(&connection, &migrated_relative)
            .expect("lookup")
            .expect("migrated note");
        assert_eq!(note.title, month_stem(day("2026-12-04")));
        assert_eq!(note.scope_name.as_deref(), Some(LEARNINGS_SCOPE_NAME));
    }
}
