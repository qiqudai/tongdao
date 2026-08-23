ALTER TABLE archive_manifest
  ADD COLUMN expected_event_count BIGINT NOT NULL DEFAULT 0 CHECK (expected_event_count >= 0),
  ADD COLUMN status_checksum CHAR(64),
  ADD COLUMN event_checksum CHAR(64),
  ADD COLUMN archived_count BIGINT CHECK (archived_count >= 0),
  ADD COLUMN archived_amount_fen BIGINT CHECK (archived_amount_fen >= 0),
  ADD COLUMN archived_event_count BIGINT CHECK (archived_event_count >= 0),
  ADD COLUMN archived_content_checksum CHAR(64),
  ADD COLUMN archived_status_checksum CHAR(64),
  ADD COLUMN archived_event_checksum CHAR(64),
  ADD COLUMN validated_at TIMESTAMPTZ,
  ADD COLUMN lease_token UUID,
  ADD COLUMN lease_expires_at TIMESTAMPTZ,
  ADD COLUMN failure_code VARCHAR(64),
  ADD COLUMN failed_at TIMESTAMPTZ;

ALTER TABLE archive_manifest
  DROP CONSTRAINT archive_manifest_state_check;

ALTER TABLE archive_manifest
  ADD CONSTRAINT archive_manifest_state_check
    CHECK (state IN ('preparing', 'copying', 'copied', 'validated', 'completed', 'failed', 'rolled_back')),
  ADD CONSTRAINT archive_manifest_lease_check
    CHECK (
      (state = 'copying' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR (state <> 'copying' AND lease_token IS NULL AND lease_expires_at IS NULL)
    ),
  ADD CONSTRAINT archive_manifest_validation_check
    CHECK (
      (state IN ('validated', 'completed')) = (validated_at IS NOT NULL)
    );

CREATE INDEX archive_manifest_retry_idx
  ON archive_manifest (source_domain, source_day_utc ASC)
  WHERE state IN ('preparing', 'failed');
