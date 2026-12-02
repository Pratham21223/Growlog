use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

use chrono::NaiveDate;
use rusqlite::Connection;

use crate::domain::date;
use crate::error::AppError;
use crate::services::notes;

/// Serialises the read-modify-write cycle for monthly learning notes. The note
/// itself stays the source of truth on disk; this only prevents two in-process
/// saves from replacing each other.
static LEARNINGS_LOCK: Mutex<()> = Mutex::new(());

const LEARNINGS_FOLDER: &str = "Notes";
const TABLE_HEADER: &str = "| Date | Learning |\n|---|---|";

fn lock_learnings() -> Result<std::sync::MutexGuard<'static, ()>, AppError> {
    LEARNINGS_LOCK
        .lock()
        .map_err(|_| AppError::new("learnings_lock", "The learnings lock is poisoned."))
}

fn month_stem(date: NaiveDate) -> String {
    date.format("%b-%y").to_string()
}

fn month_title(date: NaiveDate) -> String {
    format!("{} — Learnings", date.format("%B %Y"))
}

fn display_date(date: NaiveDate) -> String {
    date.format("%d %b %Y").to_string()
}

fn note_relative_path(date: NaiveDate) -> String {
    format!("{LEARNINGS_FOLDER}/{}.md", month_stem(date))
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

/// Read the monthly file directly so simply opening the Calendar does not
/// update the note's "last viewed" entry in the Vault.
fn read_month_file(vault_path: &Path, date: NaiveDate) -> Result<Option<String>, AppError> {
    let absolute = vault_path.join(note_relative_path(date));
    if !absolute.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&absolute)
        .map_err(|error| AppError::io(format!("Cannot read {}", absolute.display()), error))?;
    let (_, body) = notes::split_frontmatter(&content);
    Ok(Some(body.to_string()))
}

fn ensure_month_note(
    db: &Mutex<Connection>,
    vault_path: &Path,
    date: NaiveDate,
) -> Result<notes::NoteSummary, AppError> {
    let relative = note_relative_path(date);

    {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        if let Some(note) = notes::find_by_file_path(&connection, &relative)? {
            return Ok(note);
        }
    }

    // A synced or externally created monthly file may exist without a row in
    // this database yet. Reconcile indexes it without overwriting the body.
    if vault_path.join(&relative).is_file() {
        let connection = db
            .lock()
            .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
        notes::reconcile_vault(&connection, vault_path)?;
        if let Some(note) = notes::find_by_file_path(&connection, &relative)? {
            return Ok(note);
        }
    }

    let body = render_body(date, &BTreeMap::new());
    let connection = db
        .lock()
        .map_err(|_| AppError::new("db_lock", "The database lock is poisoned."))?;
    notes::create_note_named_locked(
        &connection,
        vault_path,
        &month_title(date),
        None,
        Some(&body),
        Some(&month_stem(date)),
    )
}

pub fn get_learning(vault_path: &Path, value: &str) -> Result<Option<String>, AppError> {
    let date = date::parse_date(value)?;
    let Some(body) = read_month_file(vault_path, date)? else {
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
    let body = read_month_file(vault_path, date)?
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

    #[test]
    fn creates_monthly_file_and_upserts_rows() {
        let (db, vault) = db_with_vault();
        assert_eq!(
            save_learning(&db, vault.path(), "2026-12-02", "Learned how rebase works.")
                .expect("first save")
                .as_deref(),
            Some("Learned how rebase works.")
        );

        let file = vault.path().join("Notes/Dec-26.md");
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
            get_learning(vault.path(), "2026-12-02")
                .expect("read")
                .as_deref(),
            Some("Rebase, but clearer.")
        );
        assert_eq!(
            get_learning(vault.path(), "2026-12-03").expect("read"),
            None
        );
    }

    #[test]
    fn escapes_table_characters_and_multiline_text() {
        let (db, vault) = db_with_vault();
        let text = "Pipes | are fine\nand so is a backslash \\";
        save_learning(&db, vault.path(), "2026-12-05", text).expect("save");

        let content =
            fs::read_to_string(vault.path().join("Notes/Dec-26.md")).expect("monthly file");
        assert!(content.contains("Pipes \\| are fine<br>and so is a backslash \\\\"));
        assert_eq!(
            get_learning(vault.path(), "2026-12-05")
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
            get_learning(vault.path(), "2026-12-08").expect("read"),
            None
        );
        let content =
            fs::read_to_string(vault.path().join("Notes/Dec-26.md")).expect("monthly file");
        assert!(!content.contains("08 Dec 2026"));
    }

    #[test]
    fn monthly_notes_are_regular_vault_notes() {
        let (db, vault) = db_with_vault();
        save_learning(&db, vault.path(), "2027-01-03", "New year").expect("save");
        let connection = db.lock().expect("db");
        let note = notes::find_by_file_path(&connection, "Notes/Jan-27.md")
            .expect("lookup")
            .expect("indexed note");
        assert_eq!(note.title, "January 2027 — Learnings");
        assert_eq!(note.file_path, "Notes/Jan-27.md");
    }
}
