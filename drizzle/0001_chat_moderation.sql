CREATE TABLE IF NOT EXISTS hidden_messages (
  message_id TEXT PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS music_created_id ON music (created DESC, id DESC);
