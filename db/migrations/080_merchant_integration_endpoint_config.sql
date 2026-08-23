-- One global public base URL controls the four merchant integration URLs.
-- NULL deliberately means "derive from the runtime bind address" so a fresh
-- deployment has a visible, deterministic default without a hidden domain.
CREATE TABLE merchant_integration_endpoint_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  public_base_url VARCHAR(2048),
  updated_by_user_id INTEGER REFERENCES console_user(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO merchant_integration_endpoint_config (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;
