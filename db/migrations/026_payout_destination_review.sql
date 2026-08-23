ALTER TABLE merchant_payout_destination
  ADD COLUMN created_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  ADD COLUMN published_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  ADD COLUMN published_at TIMESTAMPTZ,
  ADD COLUMN rejected_by_user_id UUID REFERENCES console_user(id) ON DELETE RESTRICT,
  ADD COLUMN rejected_at TIMESTAMPTZ,
  ADD COLUMN rejection_reason TEXT;

ALTER TABLE merchant_payout_destination
  DROP CONSTRAINT merchant_payout_destination_status_check;

ALTER TABLE merchant_payout_destination
  ADD CONSTRAINT merchant_payout_destination_status_check
    CHECK (status IN ('draft', 'published', 'rejected', 'disabled')),
  ADD CONSTRAINT merchant_payout_destination_review_check
    CHECK (
      (status = 'published') = (published_by_user_id IS NOT NULL AND published_at IS NOT NULL)
    ),
  ADD CONSTRAINT merchant_payout_destination_rejection_check
    CHECK (
      (status = 'rejected') = (
        rejected_by_user_id IS NOT NULL AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL
      )
    );

DROP INDEX merchant_payout_destination_active_name_idx;

CREATE UNIQUE INDEX merchant_payout_destination_published_name_idx
  ON merchant_payout_destination (merchant_id, display_name)
  WHERE status = 'published';

CREATE OR REPLACE FUNCTION enforce_merchant_payout_destination_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'merchant payout destinations are retained as audit evidence';
  END IF;

  IF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'published, rejected, or disabled merchant payout destinations are immutable';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
    OR NEW.destination_ref IS DISTINCT FROM OLD.destination_ref
    OR NEW.destination_fingerprint IS DISTINCT FROM OLD.destination_fingerprint
    OR NEW.display_name IS DISTINCT FROM OLD.display_name
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'merchant payout destination configuration is immutable; create a new version instead';
  END IF;

  IF NEW.status = 'published'
    AND NEW.published_by_user_id IS NOT NULL
    AND NEW.published_by_user_id <> OLD.created_by_user_id
    AND NEW.published_at IS NOT NULL
    AND NEW.rejected_by_user_id IS NULL
    AND NEW.rejected_at IS NULL
    AND NEW.rejection_reason IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'rejected'
    AND NEW.published_by_user_id IS NULL
    AND NEW.published_at IS NULL
    AND NEW.rejected_by_user_id IS NOT NULL
    AND NEW.rejected_by_user_id <> OLD.created_by_user_id
    AND NEW.rejected_at IS NOT NULL
    AND NEW.rejection_reason IS NOT NULL THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'invalid merchant payout destination review transition';
END;
$$;

CREATE TRIGGER merchant_payout_destination_immutable
  BEFORE UPDATE OR DELETE ON merchant_payout_destination
  FOR EACH ROW EXECUTE FUNCTION enforce_merchant_payout_destination_immutability();
