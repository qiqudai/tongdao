-- Cover the live operational-statistics read path when the registry is not
-- needed for the requested scope. The registry remains the authoritative
-- fallback whenever archived or unregistered rows are detected.
CREATE INDEX payment_order_merchant_statistics_cover_idx
  ON payment_order (merchant_id, created_at)
  INCLUDE (order_status, amount_fen, merchant_fee_fen, merchant_settlement_fen, channel_code, channel_name);
