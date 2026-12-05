-- Lane A: a frozen meal cell keeps the rule that produced it (LEAVE/OVERRIDE/PATTERN/DEFAULT), so a
-- locked cell shows the same status AND source after later pattern, override or leave edits.
ALTER TABLE meal_snapshots ADD COLUMN source TEXT NOT NULL DEFAULT 'DEFAULT';
