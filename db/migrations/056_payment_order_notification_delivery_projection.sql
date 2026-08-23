-- The notification attempt/result tables remain the immutable delivery facts.
-- This projection keeps order list filtering and cross-day analysis indexed.
ALTER TABLE payment_order
  ADD COLUMN notification_delivered_at TIMESTAMPTZ;

UPDATE payment_order AS payment_order
SET notification_delivered_at = delivered_attempt.delivered_at
FROM (
  SELECT attempt.order_id, MIN(result.completed_at) AS delivered_at
  FROM merchant_notification_attempt AS attempt
  INNER JOIN merchant_notification_attempt_result AS result
    ON result.attempt_id = attempt.id
   AND result.outcome = 'delivered'
  WHERE result.completed_at IS NOT NULL
  GROUP BY attempt.order_id
) AS delivered_attempt
WHERE payment_order.id = delivered_attempt.order_id
  AND payment_order.notification_delivered_at IS NULL;

CREATE INDEX payment_order_merchant_notification_delivered_idx
  ON payment_order (merchant_id, notification_delivered_at DESC, id DESC)
  WHERE notification_delivered_at IS NOT NULL;
