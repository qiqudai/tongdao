ALTER TABLE merchant_product_pricing_version
  ADD COLUMN created_by_user_id UUID REFERENCES console_user(id),
  ADD COLUMN published_by_user_id UUID REFERENCES console_user(id),
  ADD COLUMN rejected_by_user_id UUID REFERENCES console_user(id),
  ADD COLUMN rejected_at TIMESTAMPTZ,
  ADD COLUMN rejection_reason TEXT;

ALTER TABLE merchant_product_pricing_version
  ADD CONSTRAINT merchant_product_pricing_review_state_check
  CHECK (
    (status = 'draft'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NULL
      AND rejected_by_user_id IS NULL
      AND rejected_at IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'published'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NOT NULL
      AND published_by_user_id <> created_by_user_id
      AND rejected_by_user_id IS NULL
      AND rejected_at IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND created_by_user_id IS NOT NULL
      AND published_by_user_id IS NULL
      AND rejected_by_user_id IS NOT NULL
      AND rejected_by_user_id <> created_by_user_id
      AND rejected_at IS NOT NULL
      AND rejection_reason IS NOT NULL)
  ) NOT VALID;

CREATE INDEX merchant_product_pricing_pending_review_idx
  ON merchant_product_pricing_version (merchant_product_id, created_at ASC, version ASC)
  WHERE status = 'draft';
