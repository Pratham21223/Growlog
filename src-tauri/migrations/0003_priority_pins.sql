-- Task priority and note pin/view state.

ALTER TABLE tasks
    ADD COLUMN priority INTEGER NOT NULL DEFAULT 0
    CHECK (priority BETWEEN 0 AND 3);

CREATE INDEX idx_tasks_priority
    ON tasks(scheduled_date, priority DESC)
    WHERE completed_at IS NULL;

ALTER TABLE notes
    ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0
    CHECK (pinned IN (0, 1));

ALTER TABLE notes
    ADD COLUMN last_viewed_at TEXT;

CREATE INDEX idx_notes_pinned ON notes(pinned, updated_at DESC);
CREATE INDEX idx_notes_viewed ON notes(last_viewed_at DESC);
