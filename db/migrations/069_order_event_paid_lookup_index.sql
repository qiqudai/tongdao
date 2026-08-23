-- The merchant paid-time filter needs the first immutable paid transition for
-- legacy orders whose projected paid_at is null. Keep this lookup index-only
-- for the LATERAL fallback path.
CREATE INDEX order_event_paid_order_occurred_idx
  ON order_event (order_id, occurred_at ASC, id ASC)
  WHERE to_status = 'paid';
