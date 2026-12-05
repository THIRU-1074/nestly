-- Lane C: kitchen (FOOD) and housekeeping (CLEANING) stock. Quantities are integer thousandths of the
-- unit (2.5 kg = 2500) so repeated moves never drift; the API exposes them as decimals.
CREATE TABLE inventory_items (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id              INTEGER NOT NULL REFERENCES pgs(id),
  name               TEXT NOT NULL,
  category           TEXT NOT NULL CHECK (category IN ('FOOD','CLEANING')),
  unit               TEXT NOT NULL CHECK (unit IN ('kg','g','L','ml','pcs','packet','bottle')),
  qty_milli          INTEGER NOT NULL DEFAULT 0 CHECK (qty_milli >= 0),
  reorder_milli      INTEGER NOT NULL DEFAULT 0 CHECK (reorder_milli >= 0),
  last_purchase_cost INTEGER,                -- rupees per unit, from the latest PURCHASE
  active             INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  UNIQUE (pg_id, name)
);
CREATE INDEX inventory_items_pg ON inventory_items(pg_id, category);

CREATE TABLE inventory_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pg_id       INTEGER NOT NULL REFERENCES pgs(id),
  item_id     INTEGER NOT NULL REFERENCES inventory_items(id),
  kind        TEXT NOT NULL CHECK (kind IN ('PURCHASE','USE','WASTE','ADJUST')),
  qty_milli   INTEGER NOT NULL CHECK (qty_milli >= 0), -- as entered; for ADJUST the new absolute count
  delta_milli INTEGER NOT NULL,                        -- signed change applied to the stock
  unit_cost   INTEGER,                                 -- rupees per unit (PURCHASE)
  total_cost  INTEGER,                                 -- rupees (PURCHASE)
  note        TEXT NOT NULL DEFAULT '',
  by_id       INTEGER NOT NULL REFERENCES members(id),
  local_date  TEXT NOT NULL,                           -- PG-local YYYY-MM-DD, for monthly totals
  at          TEXT NOT NULL
);
CREATE INDEX inventory_moves_item ON inventory_moves(item_id, id);
CREATE INDEX inventory_moves_pg ON inventory_moves(pg_id, kind, local_date);
