-- `order_event` remains the immutable authority for state transitions.  This
-- projection makes the first verified paid transition queryable without
-- repeatedly scanning the event stream for every merchant order page.
ALTER TABLE payment_order
  ADD COLUMN paid_at TIMESTAMPTZ;

UPDATE payment_order AS payment_order
SET paid_at = paid_event.paid_at
FROM (
  SELECT order_id, MIN(occurred_at) AS paid_at
  FROM order_event
  WHERE to_status = 'paid'
  GROUP BY order_id
) AS paid_event
WHERE payment_order.id = paid_event.order_id
  AND payment_order.order_status = 'paid'
  AND payment_order.paid_at IS NULL;

CREATE INDEX payment_order_merchant_paid_idx
  ON payment_order (merchant_id, paid_at DESC, id DESC)
  WHERE paid_at IS NOT NULL;
