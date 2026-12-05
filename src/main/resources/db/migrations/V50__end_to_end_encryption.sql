-- End-to-end encryption with owner-held keys (see PLAN.md section 10 and dev.thiru.nestly.crypto.E2e).
-- The server stores public keys, ciphertext and wrapped keys only. Nothing here can be opened with
-- anything the server, its logs or its environment hold. JSON columns hold E2e envelope records.

-- Plaintext PII is gone. Render's database is ephemeral and holds demo data only, so the old table
-- is dropped rather than migrated: no plaintext copy survives in this file.
DROP TABLE member_pii;

-- One encrypted PII blob per member: AES-GCM of the PII JSON under a random content key, wrapped
-- to the PG key (owner/managers) and, once they have one, to the member's own key.
CREATE TABLE member_pii (
  member_id     INTEGER PRIMARY KEY REFERENCES members(id),
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  sealed        TEXT NOT NULL,      -- Sealed {v,iv,ct}
  pg_key_id     TEXT NOT NULL,
  pg_wrap       TEXT NOT NULL,      -- KeyWrap of the content key to the PG key
  member_key_id TEXT,               -- NULL until an admin's browser wraps it to the member's key
  member_wrap   TEXT,
  updated_at    TEXT NOT NULL
);
CREATE INDEX member_pii_pg ON member_pii(pg_id);

-- Each member's ECDH P-256 key pair: public key in the clear, private scalar under PBKDF2(password).
CREATE TABLE member_keys (
  member_id    INTEGER PRIMARY KEY REFERENCES members(id),
  pg_id        INTEGER NOT NULL REFERENCES pgs(id),
  key_id       TEXT NOT NULL,       -- first 16 bytes of SHA-256(SPKI), hex
  public_key   TEXT NOT NULL,       -- base64 SPKI
  private_wrap TEXT NOT NULL,       -- PasswordWrap of the private scalar
  created_at   TEXT NOT NULL
);
CREATE INDEX member_keys_pg ON member_keys(pg_id);

-- Each PG's ECDH P-256 key pair: public key in the clear (any member encrypts to it); the private
-- scalar only as wraps: to a recovery code here, and to owner/manager member keys in pg_key_grants.
CREATE TABLE pg_keys (
  pg_id         INTEGER PRIMARY KEY REFERENCES pgs(id),
  key_id        TEXT NOT NULL,
  public_key    TEXT NOT NULL,
  recovery_wrap TEXT NOT NULL,      -- PasswordWrap under PBKDF2(recovery code)
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL,
  recovery_at   TEXT NOT NULL       -- when the current recovery code was set
);

CREATE TABLE pg_key_grants (
  pg_id         INTEGER NOT NULL REFERENCES pgs(id),
  member_id     INTEGER NOT NULL REFERENCES members(id),
  member_key_id TEXT NOT NULL,      -- the member key the wrap is for; stale once the member re-keys
  wrap          TEXT NOT NULL,      -- KeyWrap of the PG private scalar
  granted_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL,
  PRIMARY KEY (pg_id, member_id)
);

-- DM channel keys. A channel can have several generations (a new one when no participant can open
-- the old one any more); each participant holds one wrap per generation, for their current key.
CREATE TABLE chat_dm_keys (
  channel_id    INTEGER NOT NULL REFERENCES chat_channels(id),
  gen           INTEGER NOT NULL CHECK (gen >= 1),
  member_id     INTEGER NOT NULL REFERENCES members(id),
  member_key_id TEXT NOT NULL,
  wrap          TEXT NOT NULL,      -- KeyWrap of the channel key
  created_at    TEXT NOT NULL,
  PRIMARY KEY (channel_id, gen, member_id)
);

-- Uploaded files are ciphertext: the content IV and key wraps live in envelope (FileEnvelope).
ALTER TABLE files ADD COLUMN envelope TEXT;
