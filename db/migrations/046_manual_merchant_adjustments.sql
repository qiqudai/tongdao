CREATE TABLE merchant_manual_adjustment (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(96) NOT NULL UNIQUE,
  signed_amount_fen BIGINT NOT NULL CHECK (signed_amount_fen <> 0),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  created_by_user_id UUID NOT NULL REFERENCES console_user(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX merchant_manual_adjustment_merchant_created_idx
  ON merchant_manual_adjustment (merchant_id, created_at DESC);

CREATE OR REPLACE FUNCTION forbid_merchant_manual_adjustment_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'merchant manual adjustments are immutable';
END;
$$;

CREATE TRIGGER merchant_manual_adjustment_immutable
  BEFORE UPDATE OR DELETE ON merchant_manual_adjustment
  FOR EACH ROW EXECUTE FUNCTION forbid_merchant_manual_adjustment_mutation();

INSERT INTO permission (code, display_name) VALUES
  ('settlement:adjustment:write', 'Record manual merchant balance adjustments')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_code)
SELECT role.id, 'settlement:adjustment:write'
FROM role
WHERE role.code IN ('platform.super_admin', 'platform.finance')
ON CONFLICT DO NOTHING;
