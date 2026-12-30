ALTER TABLE room_bot_state DROP CONSTRAINT IF EXISTS room_bot_state_repeat_mode_check;
ALTER TABLE room_bot_state DROP COLUMN IF EXISTS shuffle;
ALTER TABLE room_bot_state DROP COLUMN IF EXISTS repeat_mode;

ALTER TABLE server_members DROP CONSTRAINT IF EXISTS server_members_role_check;
ALTER TABLE server_members ADD CONSTRAINT server_members_role_check CHECK (role IN ('owner', 'admin', 'moderator', 'member'));
UPDATE server_members SET role = 'owner' WHERE user_id IN (SELECT owner_id FROM servers WHERE server_members.server_id = servers.id);

ALTER TABLE users DROP COLUMN IF EXISTS is_superuser;
