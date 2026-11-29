-- Legacy one-per-day learning note. Retained so databases from 0.1.1 keep
-- their schema version; the Calendar now lists notes created today instead.

CREATE TABLE learning_notes (
    entry_date TEXT PRIMARY KEY NOT NULL,
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
