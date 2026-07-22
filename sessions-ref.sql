DROP TABLE IF EXISTS chat_message;
DROP TABLE IF EXISTS chat_session;

CREATE TABLE chat_session (
  id BIGSERIAL PRIMARY KEY,
  title TEXT,
  document_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE chat_message (
  id BIGSERIAL PRIMARY KEY,
  session_id BIGINT NOT NULL REFERENCES chat_session(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chat_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_message ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anon_select_chat_session" ON chat_session
  FOR SELECT TO anon USING (true);
CREATE POLICY "anon_insert_chat_session" ON chat_session
  FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "anon_delete_chat_session" ON chat_session
  FOR DELETE TO anon USING (true);

CREATE POLICY "anon_select_chat_message" ON chat_message
  FOR SELECT TO anon USING (true);
CREATE POLICY "anon_insert_chat_message" ON chat_message
  FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "anon_delete_chat_message" ON chat_message
  FOR DELETE TO anon USING (true);
