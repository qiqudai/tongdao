-- Permanent cold-data retention still needs bounded, stable super-admin
-- catalogue reads. These indexes support keyset pagination without mutating
-- immutable cold facts.
CREATE INDEX cold_data_payment_order_created_cursor_idx
  ON cold_data.payment_order (created_at DESC, id DESC);
CREATE INDEX cold_data_payment_order_source_day_created_cursor_idx
  ON cold_data.payment_order (source_day_utc, created_at DESC, id DESC);
