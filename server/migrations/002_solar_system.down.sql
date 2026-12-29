DROP INDEX IF EXISTS idx_rooms_unique_per_parent;
DROP INDEX IF EXISTS idx_rooms_parent;

DELETE FROM rooms WHERE kind = 'moon';
UPDATE rooms SET kind = 'voice' WHERE kind = 'planet';

ALTER TABLE rooms DROP COLUMN IF EXISTS parent_id;
ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_kind_check;
ALTER TABLE rooms ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('voice', 'lounge'));

ALTER TABLE rooms ADD CONSTRAINT rooms_server_id_name_key UNIQUE (server_id, name);
