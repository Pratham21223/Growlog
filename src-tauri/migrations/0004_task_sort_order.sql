-- Manual task ordering. NULL keeps the default priority/creation order; once a
-- task list is dragged, every pending task receives an explicit position.

ALTER TABLE tasks
    ADD COLUMN sort_order INTEGER;

CREATE INDEX idx_tasks_sort_order
    ON tasks(scheduled_date, sort_order)
    WHERE completed_at IS NULL;
