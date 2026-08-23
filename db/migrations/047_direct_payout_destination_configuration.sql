-- User-confirmed rule: only settlement applications use approval. A settlement
-- destination is a configuration input, so an authorized platform operator's
-- MFA-gated write becomes effective immediately. Historical drafts remain
-- immutable audit evidence and are deliberately not auto-published.
DELETE FROM role_permission
WHERE permission_code = 'settlement:destination:approve';

DELETE FROM permission
WHERE code = 'settlement:destination:approve';
