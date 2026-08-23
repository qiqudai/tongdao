-- A support-triggered replay may temporarily lease an already delivered or
-- explicitly stopped notification.  Keep the original terminal timestamp as
-- evidence while the replay is in flight; the state itself remains the source
-- of truth for current delivery status.
ALTER TABLE merchant_notification_schedule
  DROP CONSTRAINT merchant_notification_schedule_check1,
  DROP CONSTRAINT merchant_notification_schedule_check2;

ALTER TABLE merchant_notification_schedule
  ADD CONSTRAINT merchant_notification_schedule_delivered_timestamp_check
    CHECK (state <> 'delivered' OR delivered_at IS NOT NULL),
  ADD CONSTRAINT merchant_notification_schedule_stopped_timestamp_check
    CHECK (state <> 'stopped' OR stopped_at IS NOT NULL);
