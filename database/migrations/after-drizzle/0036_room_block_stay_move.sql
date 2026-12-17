-- A stay extension holds the room a guest moves to for the nights their own
-- room is already booked; the hold is a room block of type STAY_MOVE.
ALTER TABLE room_blocks DROP CONSTRAINT IF EXISTS ck_room_block_type;
ALTER TABLE room_blocks
  ADD CONSTRAINT ck_room_block_type CHECK (
    block_type IN ('MAINTENANCE', 'OUT_OF_ORDER', 'OWNER', 'OTHER', 'STAY_MOVE')
  );
