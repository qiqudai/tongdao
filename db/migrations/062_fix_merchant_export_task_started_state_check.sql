-- A task retains started_at after processing completes, fails, is cancelled,
-- or is revoked.  The original equality check incorrectly rejected every
-- terminal transition from processing.
ALTER TABLE merchant_export_task
  DROP CONSTRAINT merchant_export_task_check;

ALTER TABLE merchant_export_task
  ADD CONSTRAINT merchant_export_task_started_state_check
    CHECK (
      (state = 'processing' AND started_at IS NOT NULL)
      OR (state IN ('capturing', 'queued') AND started_at IS NULL)
      OR state IN ('completed', 'failed', 'cancelled', 'revoked')
    );
