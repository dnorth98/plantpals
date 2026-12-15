-- Multi-probe cluster support: link satellite probes (channels 2..8) to a primary PlantPal pod
ALTER TABLE devices ADD COLUMN parent_device_id TEXT REFERENCES devices(device_id) ON DELETE CASCADE;
ALTER TABLE devices ADD COLUMN probe_channel INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_devices_parent ON devices(parent_device_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_parent_channel
  ON devices(parent_device_id, probe_channel)
  WHERE parent_device_id IS NOT NULL;
