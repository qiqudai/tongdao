-- Cold orders must retain the same immutable list/export projections as live
-- orders.  Existing historical archive rows intentionally remain NULL when
-- the original fact was never stored; readers must not infer it from current
-- configuration or a later notification attempt.
ALTER TABLE cold_data.payment_order
  ADD COLUMN paid_at TIMESTAMPTZ,
  ADD COLUMN notification_delivered_at TIMESTAMPTZ,
  ADD COLUMN order_source VARCHAR(24),
  ADD COLUMN channel_code VARCHAR(64),
  ADD COLUMN channel_name VARCHAR(128);

CREATE INDEX cold_data_payment_order_merchant_paid_idx
  ON cold_data.payment_order (merchant_id, paid_at DESC, id DESC)
  WHERE paid_at IS NOT NULL;
