package bot

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"nebula/server/internal/platform/apperror"
)

type ControlOptions struct {
	RepeatMode *string
	Shuffle    *bool
}

type advanceOptions struct {
	Natural        bool
	ExpectedItemID string
}

func playedKey(roomID string) string { return "nebula:bot:played:" + roomID }

// pauseMarkerKey records that a room was auto-paused because its current track
// failed to convert, so a later successful conversion can resume it.
func pauseMarkerKey(roomID string) string { return "nebula:bot:paused:" + roomID }

func (s *Service) clearPauseMarker(ctx context.Context, roomID string) {
	if s.rdb != nil {
		_ = s.rdb.Del(ctx, pauseMarkerKey(roomID)).Err()
	}
}

func (s *Service) getPlayedSet(ctx context.Context, roomID string) map[string]bool {
	out := map[string]bool{}
	if s.rdb == nil {
		return out
	}
	ids, err := s.rdb.SMembers(ctx, playedKey(roomID)).Result()
	if err != nil {
		return out
	}
	for _, id := range ids {
		out[id] = true
	}
	return out
}

func (s *Service) markPlayed(ctx context.Context, roomID string, ids ...string) {
	if s.rdb == nil || len(ids) == 0 {
		return
	}
	args := make([]any, 0, len(ids))
	for _, id := range ids {
		if id != "" {
			args = append(args, id)
		}
	}
	if len(args) == 0 {
		return
	}
	s.rdb.SAdd(ctx, playedKey(roomID), args...).Result()
	s.rdb.Expire(ctx, playedKey(roomID), 12*time.Hour)
}

func (s *Service) clearPlayed(ctx context.Context, roomID string) {
	if s.rdb != nil {
		s.rdb.Del(ctx, playedKey(roomID))
	}
}

func (s *Service) Control(ctx context.Context, roomID, userID, action, itemID string, positionMs int64, opts ...ControlOptions) (State, error) {
	var ctrl ControlOptions
	if len(opts) > 0 {
		ctrl = opts[0]
	}
	// Any explicit user action supersedes an automatic failure-pause marker.
	s.clearPauseMarker(ctx, roomID)
	if positionMs < 0 {
		positionMs = 0
	}
	switch action {
	case "play":
		st, err := s.getState(ctx, roomID, false)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem == nil {
			// Restart from first available queued item (or clear played history to replay all).
			var nextID *string
			_ = s.pool.QueryRow(ctx, `SELECT id::text FROM bot_items WHERE room_id=$1 ORDER BY position ASC LIMIT 1`, roomID).Scan(&nextID)
			if nextID == nil {
				return State{}, apperror.ErrValidation("The queue is empty.")
			}
			_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET current_item_id=$2, is_playing=TRUE, position_ms=0, started_at=NOW(), updated_at=NOW() WHERE room_id=$1`, roomID, *nextID)
			if err != nil {
				return State{}, err
			}
			s.clearPlayed(ctx, roomID)
		} else {
			_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET is_playing=TRUE, started_at=NOW(), updated_at=NOW() WHERE room_id=$1`, roomID)
			if err != nil {
				return State{}, err
			}
		}
	case "pause":
		st, err := s.getState(ctx, roomID, false)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem == nil {
			return State{}, apperror.ErrValidation("The queue is empty.")
		}
		if _, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET is_playing=FALSE, position_ms=$2, started_at=NULL, updated_at=NOW() WHERE room_id=$1`, roomID, st.PositionMs); err != nil {
			return State{}, err
		}
	case "seek":
		_, err := s.pool.Exec(ctx, `UPDATE room_bot_state SET position_ms=$2, started_at=CASE WHEN is_playing THEN NOW() ELSE NULL END, updated_at=NOW() WHERE room_id=$1`, roomID, positionMs)
		if err != nil {
			return State{}, err
		}
	case "next", "skip":
		return s.advanceMode(ctx, roomID, advanceOptions{Natural: false})
	case "ended":
		// Triggered by <audio onEnded>: only advance if this item is still current,
		// so 10 listeners finishing together never skip 10 songs.
		return s.advanceMode(ctx, roomID, advanceOptions{Natural: true, ExpectedItemID: itemID})
	case "repeat":
		mode := "off"
		st, err := s.getState(ctx, roomID, false)
		if err != nil {
			return State{}, err
		}
		if ctrl.RepeatMode != nil {
			mode = strings.ToLower(strings.TrimSpace(*ctrl.RepeatMode))
			if mode != "off" && mode != "all" && mode != "one" {
				return State{}, apperror.ErrValidation("Repeat mode must be off, all, or one.")
			}
		} else {
			switch st.RepeatMode {
			case "off":
				mode = "all"
			case "all":
				mode = "one"
			default:
				mode = "off"
			}
		}
		_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET repeat_mode=$2, updated_at=NOW() WHERE room_id=$1`, roomID, mode)
		if err != nil {
			return State{}, err
		}
	case "shuffle":
		st, err := s.getState(ctx, roomID, false)
		if err != nil {
			return State{}, err
		}
		val := !st.Shuffle
		if ctrl.Shuffle != nil {
			val = *ctrl.Shuffle
		}
		_, err = s.pool.Exec(ctx, `UPDATE room_bot_state SET shuffle=$2, updated_at=NOW() WHERE room_id=$1`, roomID, val)
		if err != nil {
			return State{}, err
		}
	case "play_item":
		if itemID == "" {
			return State{}, apperror.ErrValidation("Missing item ID.")
		}
		// If a played item is explicitly picked from history/queue, make it current again.
		res, err := s.pool.Exec(ctx, `UPDATE room_bot_state SET current_item_id=$2, is_playing=TRUE, position_ms=0, started_at=NOW(), updated_at=NOW() WHERE room_id=$1 AND EXISTS(SELECT 1 FROM bot_items WHERE id=$2 AND room_id=$1)`, roomID, itemID)
		if err != nil || res.RowsAffected() == 0 {
			return State{}, apperror.ErrValidation("Track is not in this room's queue.")
		}
		if s.rdb != nil {
			s.rdb.Del(ctx, votesKey(roomID))
			s.rdb.SRem(ctx, playedKey(roomID), itemID)
		}
	case "remove":
		if itemID == "" {
			return State{}, apperror.ErrValidation("Missing item ID.")
		}
		st, err := s.getState(ctx, roomID, false)
		if err != nil {
			return State{}, err
		}
		if st.CurrentItem != nil && st.CurrentItem.ID == itemID {
			return s.advanceMode(ctx, roomID, advanceOptions{Natural: false})
		}
		if _, err := s.pool.Exec(ctx, `DELETE FROM bot_items WHERE id=$1 AND room_id=$2`, itemID, roomID); err != nil {
			return State{}, err
		}
	case "clear":
		_, err := s.pool.Exec(ctx, `DELETE FROM bot_items WHERE room_id=$1 AND id NOT IN (SELECT current_item_id FROM room_bot_state WHERE room_id=$1 AND current_item_id IS NOT NULL)`, roomID)
		if err != nil {
			return State{}, err
		}
		s.clearPlayed(ctx, roomID)
	default:
		return State{}, apperror.ErrValidation("Unknown bot action.")
	}
	return s.publish(ctx, roomID)
}

func (s *Service) advance(ctx context.Context, roomID string) (State, error) {
	return s.advanceMode(ctx, roomID, advanceOptions{Natural: false})
}

func (s *Service) advanceMode(ctx context.Context, roomID string, opts advanceOptions) (State, error) {
	s.clearPauseMarker(ctx, roomID)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return State{}, err
	}
	defer tx.Rollback(ctx)

	var currentID *string
	var isPlaying bool
	var posMs int64
	var startedAt *time.Time
	var repeatMode string
	var shuffle bool
	err = tx.QueryRow(ctx, `SELECT current_item_id::text, is_playing, position_ms, started_at, COALESCE(repeat_mode,'off'), COALESCE(shuffle,FALSE) FROM room_bot_state WHERE room_id=$1 FOR UPDATE`, roomID).
		Scan(&currentID, &isPlaying, &posMs, &startedAt, &repeatMode, &shuffle)
	if errors.Is(err, pgx.ErrNoRows) {
		_ = tx.Rollback(ctx)
		return s.getState(ctx, roomID, false)
	}
	if err != nil {
		return State{}, err
	}
	if startedAt != nil && isPlaying {
		posMs += time.Since(*startedAt).Milliseconds()
	}

	// Another listener already advanced past the ended track -> do not double-skip.
	if opts.ExpectedItemID != "" && (currentID == nil || *currentID != opts.ExpectedItemID) {
		_ = tx.Rollback(ctx)
		return s.getState(ctx, roomID, false)
	}

	// Repeat-one on natural track end restarts current track immediately.
	if opts.Natural && currentID != nil && repeatMode == "one" {
		if _, err := tx.Exec(ctx, `UPDATE room_bot_state SET is_playing=TRUE, position_ms=0, started_at=NOW(), updated_at=NOW() WHERE room_id=$1`, roomID); err != nil {
			return State{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return State{}, err
		}
		s.resetVotes(ctx, roomID)
		return s.publish(ctx, roomID)
	}

	// Load unplayed queue candidates.
	played := s.getPlayedSet(ctx, roomID)
	rows, err := tx.Query(ctx, `SELECT `+itemCols+` FROM bot_items WHERE room_id=$1 ORDER BY position ASC LIMIT 300`, roomID)
	if err != nil {
		return State{}, err
	}
	var unplayed []Item
	var allIDs []string
	for rows.Next() {
		it, err := scanItem(rows)
		if err != nil {
			rows.Close()
			return State{}, err
		}
		allIDs = append(allIDs, it.ID)
		if (currentID == nil || it.ID != *currentID) && !played[it.ID] {
			unplayed = append(unplayed, it)
		}
	}
	rows.Close()

	markPlayedAfter := []string{}
	pickNextSQL := func(nextID *string, play bool) error {
		_, err := tx.Exec(ctx, `INSERT INTO room_bot_state(room_id, current_item_id, is_playing, position_ms, started_at, updated_at)
			VALUES($1,$2,$3,0,CASE WHEN $3 THEN NOW() ELSE NULL END,NOW())
			ON CONFLICT (room_id) DO UPDATE SET current_item_id=EXCLUDED.current_item_id, is_playing=EXCLUDED.is_playing, position_ms=0, started_at=EXCLUDED.started_at, updated_at=NOW()`,
			roomID, nextID, play)
		return err
	}

	if len(unplayed) > 0 {
		chosen := unplayed[0]
		if shuffle && len(unplayed) > 1 {
			chosen = unplayed[pickRandomIndex(len(unplayed))]
		}
		if currentID != nil && *currentID != chosen.ID {
			markPlayedAfter = append(markPlayedAfter, *currentID)
		}
		// Remove any stale duplicate played flag on chosen item so it shows cleanly.
		_ = chosen
		if err := pickNextSQL(&chosen.ID, true); err != nil {
			return State{}, err
		}
	} else {
		// No unplayed tracks remain. Decide whether to loop back or stop cleanly.
		canLoop := repeatMode == "all" || (repeatMode == "one" && !opts.Natural) || len(allIDs) == 1 && repeatMode != "off"
		if canLoop && len(allIDs) > 0 {
			// Clear played markers so tracks become available again, then pick among non-current items.
			s.clearPlayed(ctx, roomID)
			others := make([]string, 0, len(allIDs))
			for _, id := range allIDs {
				if currentID == nil || id != *currentID {
					others = append(others, id)
				}
			}
			if len(others) == 0 && currentID != nil {
				// Single track loop: restart current in place.
				if _, err := tx.Exec(ctx, `UPDATE room_bot_state SET is_playing=TRUE, position_ms=0, started_at=NOW(), updated_at=NOW() WHERE room_id=$1`, roomID); err != nil {
					return State{}, err
				}
				if err := tx.Commit(ctx); err != nil {
					return State{}, err
				}
				s.resetVotes(ctx, roomID)
				return s.publish(ctx, roomID)
			}
			pickID := others[0]
			if shuffle && len(others) > 1 {
				pickID = others[pickRandomIndex(len(others))]
			}
			if currentID != nil {
				markPlayedAfter = append(markPlayedAfter, *currentID)
			}
			if err := pickNextSQL(&pickID, true); err != nil {
				return State{}, err
			}
		} else {
			// Playlist finished: clean slate so a later AddItem or Play starts fresh.
			_, _ = tx.Exec(ctx, `DELETE FROM bot_items WHERE room_id=$1`, roomID)
			if err := pickNextSQL(nil, false); err != nil {
				return State{}, err
			}
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return State{}, err
	}
	s.markPlayed(ctx, roomID, markPlayedAfter...)
	s.resetVotes(ctx, roomID)
	return s.publish(ctx, roomID)
}

func (s *Service) resetVotes(ctx context.Context, roomID string) {
	if s.rdb != nil {
		s.rdb.Del(ctx, votesKey(roomID))
	}
}
