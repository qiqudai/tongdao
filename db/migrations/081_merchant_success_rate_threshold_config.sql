-- One global threshold profile keeps every merchant success-rate view aligned.
-- Values use basis points so the configured percentage retains two decimals.
CREATE TABLE merchant_success_rate_threshold_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  critical_threshold_bps INTEGER NOT NULL DEFAULT 2000 CHECK (critical_threshold_bps >= 0 AND critical_threshold_bps <= 10000),
  low_threshold_bps INTEGER NOT NULL DEFAULT 4000 CHECK (low_threshold_bps >= 0 AND low_threshold_bps <= 10000),
  good_threshold_bps INTEGER NOT NULL DEFAULT 6000 CHECK (good_threshold_bps >= 0 AND good_threshold_bps <= 10000),
  high_threshold_bps INTEGER NOT NULL DEFAULT 8000 CHECK (high_threshold_bps >= 0 AND high_threshold_bps <= 10000),
  updated_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    critical_threshold_bps < low_threshold_bps
    AND low_threshold_bps < good_threshold_bps
    AND good_threshold_bps < high_threshold_bps
  )
);

INSERT INTO merchant_success_rate_threshold_config (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;
