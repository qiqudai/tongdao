CREATE TABLE payment_order_registry (
  order_id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id),
  app_id UUID NOT NULL REFERENCES merchant_app(id),
  merchant_order_no VARCHAR(64) NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  storage_tier VARCHAR(16) NOT NULL DEFAULT 'live'
    CHECK (storage_tier IN ('live', 'archive')),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, app_id, merchant_order_no),
  CHECK ((storage_tier = 'archive') = (archived_at IS NOT NULL))
);

CREATE INDEX payment_order_registry_merchant_created_idx
  ON payment_order_registry (merchant_id, created_at DESC);

CREATE TABLE payment_order (
  id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  merchant_id UUID NOT NULL REFERENCES merchant(id),
  app_id UUID NOT NULL REFERENCES merchant_app(id),
  merchant_order_no VARCHAR(64) NOT NULL,
  product_code VARCHAR(64) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL DEFAULT 'CNY' CHECK (currency = 'CNY'),
  notify_url VARCHAR(2048) NOT NULL,
  order_status VARCHAR(24) NOT NULL DEFAULT 'created'
    CHECK (order_status IN ('created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed')),
  notification_status VARCHAR(24) NOT NULL DEFAULT 'not_queued'
    CHECK (notification_status IN ('not_queued', 'pending', 'delivered', 'failed', 'stopped')),
  reconciliation_status VARCHAR(24) NOT NULL DEFAULT 'not_started'
    CHECK (reconciliation_status IN ('not_started', 'pending', 'matched', 'exception')),
  repair_status VARCHAR(24) NOT NULL DEFAULT 'none'
    CHECK (repair_status IN ('none', 'requested', 'approved', 'rejected', 'applied')),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE payment_order_default
  PARTITION OF payment_order DEFAULT;

CREATE INDEX payment_order_merchant_created_idx
  ON payment_order (merchant_id, created_at DESC);
CREATE INDEX payment_order_status_created_idx
  ON payment_order (order_status, created_at DESC);

CREATE TABLE order_event (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL,
  merchant_id UUID NOT NULL REFERENCES merchant(id),
  event_type VARCHAR(64) NOT NULL,
  from_status VARCHAR(24),
  to_status VARCHAR(24),
  source VARCHAR(32) NOT NULL,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX order_event_order_occurred_idx
  ON order_event (order_id, occurred_at ASC);

CREATE OR REPLACE FUNCTION forbid_order_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'order_event records are immutable';
END;
$$;

CREATE TRIGGER order_event_immutable
  BEFORE UPDATE OR DELETE ON order_event
  FOR EACH ROW EXECUTE FUNCTION forbid_order_event_mutation();

CREATE TABLE outbox_event (
  id UUID PRIMARY KEY,
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id UUID NOT NULL,
  event_type VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  state VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'claimed', 'delivered', 'failed', 'stopped')),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_safe TEXT,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (aggregate_type, aggregate_id, event_type)
);

CREATE INDEX outbox_event_dispatch_idx
  ON outbox_event (state, available_at ASC)
  WHERE state IN ('pending', 'failed');

CREATE TABLE archive_manifest (
  id UUID PRIMARY KEY,
  source_domain VARCHAR(32) NOT NULL CHECK (source_domain IN ('payment_order', 'runtime_log')),
  source_day_utc DATE NOT NULL,
  destination_ref VARCHAR(512) NOT NULL,
  expected_count BIGINT NOT NULL CHECK (expected_count >= 0),
  expected_amount_fen BIGINT NOT NULL CHECK (expected_amount_fen >= 0),
  content_checksum CHAR(64),
  state VARCHAR(24) NOT NULL
    CHECK (state IN ('preparing', 'copied', 'validated', 'completed', 'failed', 'rolled_back')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (source_domain, source_day_utc),
  CHECK ((state = 'completed') = (completed_at IS NOT NULL))
);
