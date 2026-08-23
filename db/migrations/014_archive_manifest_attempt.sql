ALTER TABLE archive_manifest
  ADD COLUMN archive_attempt_id UUID;

CREATE INDEX archive_manifest_validated_attempt_idx
  ON archive_manifest (source_domain, source_day_utc, archive_attempt_id)
  WHERE state IN ('validated', 'completed');
