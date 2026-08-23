-- Keep the immutable channel-provider beneficiary that is frozen on each
-- order.  The archive writer already copies this snapshot; without this
-- column, archival fails after live migration 072 introduced the field.
ALTER TABLE cold_archive.payment_order
  ADD COLUMN channel_partner_id INTEGER;

CREATE INDEX cold_payment_order_channel_partner_created_idx
  ON cold_archive.payment_order (channel_partner_id, created_at DESC, id DESC)
  WHERE channel_partner_id IS NOT NULL;
