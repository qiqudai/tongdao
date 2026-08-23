-- These fields are immutable display and grouping snapshots.  They avoid
-- rewriting historical merchant orders when a channel is renamed or retired.
ALTER TABLE payment_order
  ADD COLUMN order_source VARCHAR(24) NOT NULL DEFAULT 'api'
    CHECK (order_source IN ('api', 'manual_test', 'test')),
  ADD COLUMN channel_code VARCHAR(64),
  ADD COLUMN channel_name VARCHAR(128);

-- Historical account-routed orders can be backfilled from their selected
-- account version.  Direct supplier routes have no verified channel identity
-- in the current model and intentionally remain NULL/unknown.
UPDATE payment_order AS payment_order
SET channel_code = channel.channel_code,
    channel_name = channel.display_name
FROM payment_channel_account_version AS account_version
INNER JOIN payment_channel_account AS account
  ON account.id = account_version.channel_account_id
INNER JOIN payment_channel AS channel
  ON channel.id = account.channel_id
WHERE payment_order.selected_channel_account_version_id = account_version.id
  AND payment_order.channel_code IS NULL
  AND payment_order.channel_name IS NULL;

CREATE INDEX payment_order_merchant_channel_created_idx
  ON payment_order (merchant_id, channel_code, created_at DESC, id DESC)
  WHERE channel_code IS NOT NULL;
