-- Lane C: utility charges (EB = electricity, INTERNET) are rent dues of their own kind, so they flow
-- through the existing payment + verification flow. SQLite cannot change a CHECK constraint in place,
-- so the table is rebuilt with every row, id and the AUTOINCREMENT position kept.
--
-- rent_payments.due_id references rent_dues(id), and migrations run inside a transaction where
-- PRAGMA foreign_keys cannot be switched off. So: foreign keys are deferred to commit, the data is
-- copied aside, rent_dues is dropped and re-created under the SAME name (no RENAME, so the
-- REFERENCES text in rent_payments never changes), and the rows are inserted back. The drop counts
-- the payments as pending violations; re-inserting their parent rows clears them, so the commit
-- check passes - and would fail the migration if any referenced due were lost.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE rent_dues_v41_copy AS SELECT * FROM rent_dues;
CREATE TABLE rent_dues_v41_seq AS SELECT seq FROM sqlite_sequence WHERE name = 'rent_dues';

DROP TABLE rent_dues;

CREATE TABLE rent_dues (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  member_id  INTEGER NOT NULL REFERENCES members(id),
  period     TEXT NOT NULL,           -- YYYY-MM
  kind       TEXT NOT NULL DEFAULT 'RENT' CHECK (kind IN ('RENT','EXTRA','EB','INTERNET')),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  due_date   TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

INSERT INTO rent_dues (id, pg_id, member_id, period, kind, amount, due_date, note, created_at)
  SELECT id, pg_id, member_id, period, kind, amount, due_date, note, created_at FROM rent_dues_v41_copy ORDER BY id;

-- Never hand out an id that was used before the rebuild.
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT MAX(seq) FROM rent_dues_v41_seq), 0)) WHERE name = 'rent_dues';
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'rent_dues', seq FROM rent_dues_v41_seq WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'rent_dues');

DROP TABLE rent_dues_v41_copy;
DROP TABLE rent_dues_v41_seq;

CREATE UNIQUE INDEX rent_dues_one_rent ON rent_dues(member_id, period) WHERE kind = 'RENT';
CREATE INDEX rent_dues_pg ON rent_dues(pg_id, period);
-- Utility generation is idempotent per member, period and kind: re-running inserts only missing lines.
CREATE UNIQUE INDEX rent_dues_one_utility ON rent_dues(member_id, period, kind) WHERE kind IN ('EB','INTERNET');
