-- When a device became the member's active device (bound at sign-in/join, or approved). A REVOKED
-- device with activated_at set was once approved; without it, it was a pending request that never
-- was (superseded or wiped by a reset), and the device-request list shows it as REJECTED.
ALTER TABLE devices ADD COLUMN activated_at TEXT;
UPDATE devices SET activated_at = COALESCE(decided_at, created_at) WHERE status = 'ACTIVE';
-- Best effort for history: a revoked row with an approver was approved first (a rejection would
-- have left it REJECTED). Revoked rows bound without approval cannot be told apart from
-- superseded requests and stay NULL.
UPDATE devices SET activated_at = decided_at WHERE status = 'REVOKED' AND decided_by IS NOT NULL;
