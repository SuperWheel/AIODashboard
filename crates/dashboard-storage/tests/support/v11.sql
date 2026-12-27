ALTER TABLE todos ADD COLUMN start_day TEXT;
ALTER TABLE todos ADD COLUMN start_time TEXT;
ALTER TABLE todos ADD COLUMN start_period TEXT CHECK(start_period IN ('morning','afternoon','evening'));
ALTER TABLE todos ADD COLUMN end_day TEXT;
ALTER TABLE todos ADD COLUMN end_time TEXT;
ALTER TABLE todos ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0 CHECK(all_day IN (0,1));
ALTER TABLE todos ADD COLUMN location TEXT NOT NULL DEFAULT '';
ALTER TABLE todos ADD COLUMN remind_minutes INTEGER;
ALTER TABLE todos ADD COLUMN tag_id TEXT;

UPDATE todos SET
  start_day    = CASE WHEN day_inherited=0 AND time_kind IS NOT 'before' THEN planned_day END,
  start_time   = CASE WHEN time_kind='at' THEN time_value END,
  start_period = CASE WHEN time_kind='period' THEN time_value END,
  end_day      = CASE WHEN day_inherited=0 AND time_kind='before' THEN planned_day END,
  end_time     = CASE WHEN time_kind='before' THEN time_value END;

CREATE INDEX idx_todos_first_day ON todos(COALESCE(start_day,end_day));
CREATE INDEX idx_todos_last_day ON todos(COALESCE(end_day,start_day));

CREATE TABLE tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort_order REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
INSERT INTO tags VALUES ('tag_old','旧标签','#123456',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',NULL);
UPDATE todos SET tag_id='tag_old', location='家', remind_minutes=30;
PRAGMA user_version = 11;
