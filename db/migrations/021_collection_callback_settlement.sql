CREATE TABLE channel_callback_event (
  id UUID PRIMARY KEY,
  supplier_connection_version_id UUID NOT NULL REFERENCES supplier_connection_version(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  provider_event_id VARCHAR(160) NOT NULL,
  provider_transaction_id VARCHAR(160) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  provider_occurred_at TIMESTAMPTZ NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  outcome VARCHAR(16) NOT NULL CHECK (outcome = 'paid'),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (supplier_connection_version_id, provider_event_id),
  UNIQUE (supplier_connection_version_id, provider_transaction_id)
);

CREATE INDEX channel_callback_event_order_created_idx
  ON channel_callback_event (order_id, created_at ASC);

CREATE OR REPLACE FUNCTION forbid_channel_callback_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'channel callback events are immutable';
END;
$$;

CREATE TRIGGER channel_callback_event_immutable
  BEFORE UPDATE OR DELETE ON channel_callback_event
  FOR EACH ROW EXECUTE FUNCTION forbid_channel_callback_event_mutation();

CREATE TABLE merchant_position_entry (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  source_order_type VARCHAR(24) NOT NULL CHECK (source_order_type = 'collection'),
  source_order_id UUID NOT NULL REFERENCES payment_order_registry(order_id) ON DELETE RESTRICT,
  position_side VARCHAR(32) NOT NULL
    CHECK (position_side IN ('platform_owes_merchant', 'merchant_owes_platform')),
  entry_type VARCHAR(24) NOT NULL
    CHECK (entry_type IN ('collection_settlement', 'payout_advance', 'reversal', 'approved_adjustment')),
  signed_amount_fen BIGINT NOT NULL CHECK (signed_amount_fen <> 0),
  source_event_id UUID NOT NULL UNIQUE REFERENCES order_event(id) ON DELETE RESTRICT,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    entry_type = 'collection_settlement'
    AND position_side = 'platform_owes_merchant'
    AND signed_amount_fen > 0
  )
);

CREATE INDEX merchant_position_entry_merchant_created_idx
  ON merchant_position_entry (merchant_id, created_at DESC);

CREATE OR REPLACE FUNCTION forbid_merchant_position_entry_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant position entries are immutable';
END;
$$;

CREATE TRIGGER merchant_position_entry_immutable
  BEFORE UPDATE OR DELETE ON merchant_position_entry
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_position_entry_mutation();
