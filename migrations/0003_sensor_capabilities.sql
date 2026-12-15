ALTER TABLE devices ADD COLUMN hardware_type TEXT NOT NULL DEFAULT 'standalone' CHECK(hardware_type IN ('standalone', 'cluster', 'child'));
ALTER TABLE devices ADD COLUMN max_probes INTEGER NOT NULL DEFAULT 1;

UPDATE devices SET hardware_type = 'child', max_probes = 0 WHERE parent_device_id IS NOT NULL;
UPDATE devices SET hardware_type = 'cluster', max_probes = 4
  WHERE device_id IN (SELECT DISTINCT parent_device_id FROM devices WHERE parent_device_id IS NOT NULL);
