-- Lane C: electricity meter readings, the PG's recurring bills and its expenses.
-- Money is integer rupees, like everywhere else.

-- One reading per room per billing period (YYYY-MM), in whole kWh. closing >= opening.
CREATE TABLE meter_readings (
  pg_id      INTEGER NOT NULL REFERENCES pgs(id),
  room_id    INTEGER NOT NULL REFERENCES rooms(id),
  period     TEXT NOT NULL,
  opening    INTEGER NOT NULL CHECK (opening >= 0),
  closing    INTEGER NOT NULL,
  updated_by INTEGER REFERENCES members(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (pg_id, room_id, period),
  CHECK (closing >= opening)
);
CREATE INDEX meter_readings_period ON meter_readings(pg_id, period);

-- The PG's own recurring bills: EB connection, broadband, water, LPG, staff salary ...
CREATE TABLE bills (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id           INTEGER NOT NULL REFERENCES pgs(id),
  name            TEXT NOT NULL,
  category        TEXT NOT NULL,
  vendor          TEXT NOT NULL DEFAULT '',
  account_ref     TEXT NOT NULL DEFAULT '',  -- consumer no. / fibre account id / plan
  amount_estimate INTEGER NOT NULL DEFAULT 0,
  due_day         INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  active          INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL
);
CREATE INDEX bills_pg ON bills(pg_id, active);

CREATE TABLE expenses (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id             INTEGER NOT NULL REFERENCES pgs(id),
  category          TEXT NOT NULL CHECK (category IN ('ELECTRICITY','INTERNET','WATER','GAS','GROCERIES',
                      'CLEANING_SUPPLIES','SALARY','MAINTENANCE','RENT_LEASE','FURNITURE','OTHER')),
  title             TEXT NOT NULL,
  vendor            TEXT NOT NULL DEFAULT '',
  amount            INTEGER NOT NULL CHECK (amount > 0),
  expense_date      TEXT NOT NULL,           -- YYYY-MM-DD
  status            TEXT NOT NULL CHECK (status IN ('PAID','UNPAID')),
  paid_on           TEXT,                    -- YYYY-MM-DD when PAID
  method            TEXT CHECK (method IS NULL OR method IN ('CASH','UPI','BANK_TRANSFER','CARD','CHEQUE')),
  bill_file_id      INTEGER REFERENCES files(id),
  bill_id           INTEGER REFERENCES bills(id),
  period            TEXT,                    -- YYYY-MM, set for bill payments
  inventory_move_id INTEGER,                 -- set when created by an inventory PURCHASE
  note              TEXT NOT NULL DEFAULT '',
  created_by        INTEGER NOT NULL REFERENCES members(id),
  created_at        TEXT NOT NULL
);
CREATE INDEX expenses_pg_date ON expenses(pg_id, expense_date);
CREATE INDEX expenses_pg_paid ON expenses(pg_id, status, paid_on);
-- At most one expense per bill per period.
CREATE UNIQUE INDEX expenses_bill_period ON expenses(bill_id, period) WHERE bill_id IS NOT NULL;
