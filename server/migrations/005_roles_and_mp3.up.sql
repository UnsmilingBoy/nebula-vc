-- Server roles (admin / member), instance superusers, and MP3 player state.

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_superuser BOOLEAN NOT NULL DEFAULT FALSE;

-- Server creators are always admins. Legacy owner/moderator roles map to admin.
UPDATE server_members sm SET role = 'admin'
FROM servers s
WHERE s.id = sm.server_id AND s.owner_id = sm.user_id AND sm.role <> 'admin';

UPDATE server_members SET role = 'admin' WHERE role IN ('owner', 'moderator');
UPDATE server_members SET role = 'member' WHERE role NOT IN ('admin', 'member');

INSERT INTO server_members(server_id, user_id, role)
SELECT s.id, s.owner_id, 'admin' FROM servers s
ON CONFLICT (server_id, user_id) DO UPDATE SET role = 'admin';

ALTER TABLE server_members DROP CONSTRAINT IF EXISTS server_members_role_check;
ALTER TABLE server_members ADD CONSTRAINT server_members_role_check CHECK (role IN ('admin', 'member'));
ALTER TABLE server_members ALTER COLUMN role SET DEFAULT 'member';

-- MP3 shared music player modes.
ALTER TABLE room_bot_state ADD COLUMN IF NOT EXISTS repeat_mode TEXT NOT NULL DEFAULT 'off';
ALTER TABLE room_bot_state ADD COLUMN IF NOT EXISTS shuffle BOOLEAN NOT NULL DEFAULT FALSE;
DO $$
BEGIN
    ALTER TABLE room_bot_state ADD CONSTRAINT room_bot_state_repeat_mode_check CHECK (repeat_mode IN ('off', 'all', 'one'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
