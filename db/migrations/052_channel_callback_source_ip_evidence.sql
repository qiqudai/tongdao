ALTER TABLE channel_callback_event
  ADD COLUMN source_ip INET;

CREATE INDEX channel_callback_event_source_ip_created_idx
  ON channel_callback_event (source_ip, created_at DESC)
  WHERE source_ip IS NOT NULL;
