-- Keep merchant order list pagination on the same index order as its
-- deterministic cursor and deep-page ORDER BY.
CREATE INDEX payment_order_merchant_created_id_idx
  ON payment_order (merchant_id, created_at DESC, id DESC);
