-- Refresh-token records for jolt-auth's RefreshTokens (see SqliteRefreshStore), so a restart or
-- redeploy does not sign everyone out. Tenant-agnostic: the subject ("M:<memberId>" or
-- "P:<adminId>") is all the store knows. Only SHA-256 hashes of tokens are kept.
CREATE TABLE refresh_tokens (
  hash        TEXT PRIMARY KEY,
  subject     TEXT NOT NULL,
  family      TEXT NOT NULL,
  expires_ms  INTEGER NOT NULL,           -- epoch milliseconds
  used        INTEGER NOT NULL DEFAULT 0, -- 1 once redeemed (kept to detect reuse)
  created_ms  INTEGER NOT NULL
);
CREATE INDEX refresh_tokens_subject ON refresh_tokens(subject, used, created_ms);
CREATE INDEX refresh_tokens_family ON refresh_tokens(family);
CREATE INDEX refresh_tokens_expires ON refresh_tokens(expires_ms);

-- A revoked family is remembered until its last token would have expired, so nothing joins it.
CREATE TABLE refresh_families_revoked (
  family    TEXT PRIMARY KEY,
  until_ms  INTEGER NOT NULL
);
