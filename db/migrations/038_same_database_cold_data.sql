CREATE SCHEMA IF NOT EXISTS cold_data;

CREATE TABLE cold_data.payment_order (
  archive_attempt_id UUID NOT NULL,
  id UUID NOT NULL,
  source_day_utc DATE NOT NULL,
  registry_created_at TIMESTAMPTZ NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  merchant_id UUID NOT NULL,
  app_id UUID NOT NULL,
  merchant_order_no VARCHAR(64) NOT NULL,
  product_code VARCHAR(64) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL CHECK (currency = 'CNY'),
  notify_url VARCHAR(2048) NOT NULL,
  order_status VARCHAR(24) NOT NULL,
  notification_status VARCHAR(24) NOT NULL,
  reconciliation_status VARCHAR(24) NOT NULL,
  repair_status VARCHAR(24) NOT NULL,
  product_id UUID,
  merchant_pricing_version_id UUID,
  merchant_rate_bps INTEGER,
  merchant_fixed_fee_fen BIGINT,
  merchant_rounding_mode VARCHAR(24),
  merchant_fee_fen BIGINT,
  merchant_settlement_fen BIGINT,
  updated_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_attempt_id, id),
  UNIQUE (archive_attempt_id, merchant_id, app_id, merchant_order_no)
);

CREATE INDEX cold_data_payment_order_attempt_day_created_idx
  ON cold_data.payment_order (archive_attempt_id, source_day_utc, created_at DESC, id DESC);
CREATE INDEX cold_data_payment_order_merchant_created_idx
  ON cold_data.payment_order (merchant_id, created_at DESC, id DESC);

CREATE TABLE cold_data.order_event (
  archive_attempt_id UUID NOT NULL,
  id UUID NOT NULL,
  source_day_utc DATE NOT NULL,
  order_id UUID NOT NULL,
  merchant_id UUID NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  from_status VARCHAR(24),
  to_status VARCHAR(24),
  source VARCHAR(32) NOT NULL,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (archive_attempt_id, id),
  CONSTRAINT cold_data_order_event_order_attempt_fkey
    FOREIGN KEY (archive_attempt_id, order_id)
    REFERENCES cold_data.payment_order (archive_attempt_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX cold_data_order_event_attempt_order_occurred_idx
  ON cold_data.order_event (archive_attempt_id, order_id, occurred_at ASC, id ASC);

CREATE OR REPLACE FUNCTION cold_data.forbid_fact_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'cold data facts are immutable';
END;
$$;

CREATE TRIGGER cold_data_payment_order_immutable
  BEFORE UPDATE OR DELETE ON cold_data.payment_order
  FOR EACH ROW EXECUTE FUNCTION cold_data.forbid_fact_mutation();

CREATE TRIGGER cold_data_order_event_immutable
  BEFORE UPDATE OR DELETE ON cold_data.order_event
  FOR EACH ROW EXECUTE FUNCTION cold_data.forbid_fact_mutation();
