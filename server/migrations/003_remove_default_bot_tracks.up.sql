-- Remove default seeded tracks from room bot players (empty queue by default).
UPDATE room_bot_state
SET current_item_id = NULL, is_playing = FALSE, position_ms = 0, started_at = NULL
WHERE current_item_id IN (
    SELECT id FROM bot_items
    WHERE source_id = '60ItHLz5WEA' AND title = 'Alan Walker - Faded' AND added_by_name = 'Nebula'
);

DELETE FROM bot_items
WHERE source_id = '60ItHLz5WEA' AND title = 'Alan Walker - Faded' AND added_by_name = 'Nebula';
