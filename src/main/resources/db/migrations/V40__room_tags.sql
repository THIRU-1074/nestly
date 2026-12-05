-- Lane C: free-form room tags (ATTACHED_BATH, BALCONY, ...) as a JSON array of UPPER_SNAKE strings.
-- AC / NON_AC stays in rooms.kind. At most 10 tags of at most 24 chars each, enforced by the API.
ALTER TABLE rooms ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
