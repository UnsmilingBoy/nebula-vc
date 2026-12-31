DELETE FROM messages WHERE char_length(body) = 0;
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_body_check;
ALTER TABLE messages ADD CONSTRAINT messages_body_check CHECK (char_length(body) BETWEEN 1 AND 4000);
DROP TABLE IF EXISTS server_emotes;
DROP TABLE IF EXISTS attachments;
ALTER TABLE messages DROP COLUMN IF EXISTS attachment_mime;
ALTER TABLE messages DROP COLUMN IF EXISTS attachment_size;
ALTER TABLE messages DROP COLUMN IF EXISTS attachment_name;
ALTER TABLE messages DROP COLUMN IF EXISTS attachment_kind;
