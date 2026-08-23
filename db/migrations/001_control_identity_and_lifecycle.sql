CREATE TABLE merchant (
  id UUID PRIMARY KEY,
  merchant_no VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('pending', 'active', 'suspended', 'archived')),
  payout_enabled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE merchant_app (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchant(id),
  app_id VARCHAR(96) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  api_key_hash TEXT NOT NULL,
  signing_key_version VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, display_name)
);

CREATE TABLE console_user (
  id UUID PRIMARY KEY,
  login_name VARCHAR(96) NOT NULL UNIQUE,
  subject_type VARCHAR(24) NOT NULL CHECK (subject_type IN ('platform', 'merchant', 'agent')),
  merchant_id UUID REFERENCES merchant(id),
  password_hash TEXT NOT NULL,
  mfa_secret_ref TEXT,
  status VARCHAR(24) NOT NULL CHECK (status IN ('active', 'suspended', 'locked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((subject_type = 'merchant') = (merchant_id IS NOT NULL))
);

CREATE TABLE role (
  id UUID PRIMARY KEY,
  code VARCHAR(96) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  subject_type VARCHAR(24) NOT NULL CHECK (subject_type IN ('platform', 'merchant', 'agent')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE permission (
  code VARCHAR(128) PRIMARY KEY,
  display_name VARCHAR(160) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_role (
  user_id UUID NOT NULL REFERENCES console_user(id),
  role_id UUID NOT NULL REFERENCES role(id),
  granted_by UUID REFERENCES console_user(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE role_permission (
  role_id UUID NOT NULL REFERENCES role(id),
  permission_code VARCHAR(128) NOT NULL REFERENCES permission(code),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE audit_event (
  id UUID PRIMARY KEY,
  request_id UUID NOT NULL,
  actor_user_id UUID REFERENCES console_user(id),
  merchant_id UUID REFERENCES merchant(id),
  action VARCHAR(128) NOT NULL,
  resource_type VARCHAR(96) NOT NULL,
  resource_id UUID,
  source_ip INET,
  reason TEXT,
  before_summary JSONB,
  after_summary JSONB,
  evidence_ref TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_event_merchant_occurred_idx ON audit_event (merchant_id, occurred_at DESC);
CREATE INDEX audit_event_resource_idx ON audit_event (resource_type, resource_id, occurred_at DESC);

CREATE TABLE data_lifecycle_policy (
  policy_key VARCHAR(96) PRIMARY KEY,
  deployment_region VARCHAR(32) NOT NULL,
  timestamp_storage_timezone VARCHAR(32) NOT NULL,
  default_display_timezone VARCHAR(32) NOT NULL,
  order_hot_retention_days INTEGER NOT NULL CHECK (order_hot_retention_days = 90),
  order_cold_retention VARCHAR(16) NOT NULL CHECK (order_cold_retention = 'permanent'),
  runtime_log_hot_retention_days INTEGER NOT NULL CHECK (runtime_log_hot_retention_days = 90),
  runtime_log_cold_retention VARCHAR(16) NOT NULL CHECK (runtime_log_cold_retention = 'permanent'),
  permanent_data_categories JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO data_lifecycle_policy (
  policy_key,
  deployment_region,
  timestamp_storage_timezone,
  default_display_timezone,
  order_hot_retention_days,
  order_cold_retention,
  runtime_log_hot_retention_days,
  runtime_log_cold_retention,
  permanent_data_categories
) VALUES (
  'china-v1',
  'CN',
  'UTC',
  'UTC+08:00',
  90,
  'permanent',
  90,
  'permanent',
  '["merchant_identity", "recipient_ciphertext", "financial_entries", "settlement_evidence", "configuration_versions", "audit_evidence"]'::jsonb
);
