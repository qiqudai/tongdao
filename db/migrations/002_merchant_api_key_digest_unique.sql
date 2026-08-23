ALTER TABLE merchant_app
  ADD CONSTRAINT merchant_app_api_key_hash_unique UNIQUE (api_key_hash);
