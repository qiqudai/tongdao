-- The registry is the live/archive visibility authority. These partial
-- indexes keep live-order scope checks index-only and give agent operational
-- statistics a selective frozen-agent/date access path.
CREATE INDEX payment_order_registry_live_order_idx
  ON payment_order_registry (order_id)
  INCLUDE (merchant_id)
  WHERE storage_tier = 'live';

CREATE INDEX payment_order_registry_merchant_live_created_cursor_idx
  ON payment_order_registry (merchant_id, created_at DESC, order_id DESC)
  WHERE storage_tier = 'live';

CREATE INDEX payment_order_agent_created_stats_idx
  ON payment_order (agent_id, created_at, merchant_id)
  INCLUDE (amount_fen, order_status)
  WHERE agent_id IS NOT NULL;
