-- Solar system hierarchy: planets (rooms) contain exactly three moons (sub-rooms).
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES rooms(id) ON DELETE CASCADE;

ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_kind_check;
ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_server_id_name_key;

UPDATE rooms SET kind = 'planet' WHERE kind IN ('voice', 'lounge') OR kind NOT IN ('planet', 'moon');

ALTER TABLE rooms ADD CONSTRAINT rooms_kind_check CHECK (kind IN ('planet', 'moon'));
ALTER TABLE rooms ALTER COLUMN kind SET DEFAULT 'planet';

CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_unique_per_parent
    ON rooms (server_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

CREATE INDEX IF NOT EXISTS idx_rooms_parent ON rooms(parent_id);

-- Give pre-existing planets three real moon names if they do not have moons yet.
INSERT INTO rooms (server_id, name, topic, kind, parent_id, position, spatial_x, spatial_y, size_tier)
SELECT r.server_id, m.moon_name, m.topic, 'moon', r.id, m.ord, 0, 0, 1
FROM rooms r
CROSS JOIN LATERAL (
    VALUES ('Luna', 0, 'Inner moon'), ('Phobos', 1, 'Second moon'), ('Titan', 2, 'Outer moon')
) AS m(moon_name, ord, topic)
WHERE r.parent_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM rooms c WHERE c.parent_id = r.id)
ON CONFLICT DO NOTHING;
