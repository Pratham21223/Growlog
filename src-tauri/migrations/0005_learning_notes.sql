-- One free-form "what I learned" note per day, shown at the bottom of the
-- Calendar tab. An empty body removes the row.

CREATE TABLE learning_notes (
    entry_date TEXT PRIMARY KEY NOT NULL,
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
