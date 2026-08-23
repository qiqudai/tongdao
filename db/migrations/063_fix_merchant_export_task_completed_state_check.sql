-- Revocation is a terminal transition of a completed file and must retain its
-- original completion timestamp for auditability.
ALTER TABLE merchant_export_task
  DROP CONSTRAINT merchant_export_task_check1;

ALTER TABLE merchant_export_task
  ADD CONSTRAINT merchant_export_task_completed_state_check
    CHECK (
      (state IN ('completed', 'revoked')) = (completed_at IS NOT NULL)
    );
