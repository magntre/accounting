ALTER TABLE held_resolutions DROP CONSTRAINT held_resolutions_resolution_check;
ALTER TABLE held_resolutions ADD CONSTRAINT held_resolutions_resolution_check
  CHECK (resolution IN ('released', 'accepted', 'adopted', 'dismissed'));
