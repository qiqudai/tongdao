-- Keep the separately migrated cold database compatible with the same
-- immutable portal projections as the controlled same-database cold store.
ALTER TABLE cold_archive.payment_order
  ADD COLUMN paid_at TIMESTAMPTZ,
  ADD COLUMN notification_delivered_at TIMESTAMPTZ,
  ADD COLUMN order_source VARCHAR(24),
  ADD COLUMN channel_code VARCHAR(64),
  ADD COLUMN channel_name VARCHAR(128);

CREATE INDEX cold_payment_order_merchant_paid_idx
  ON cold_archive.payment_order (merchant_id, paid_at DESC, id DESC)
  WHERE paid_at IS NOT NULL;
