-- Keep the legacy agent_id-is-null compatibility probe bounded by merchant and
-- creation time. New order writes use the frozen agent_id statistics index
-- from migration 066.
CREATE INDEX payment_order_legacy_agent_created_stats_idx
  ON payment_order (merchant_id, created_at, id)
  INCLUDE (amount_fen, order_status)
  WHERE agent_id IS NULL;

CREATE INDEX payment_order_agent_created_stats_cover_idx
  ON payment_order (agent_id, created_at, merchant_id, id)
  INCLUDE (amount_fen, order_status)
  WHERE agent_id IS NOT NULL;
