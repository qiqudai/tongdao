-- Product, supplier, channel, and routing configuration is published directly
-- after the existing recent-MFA permission gate. Only settlement workflows keep
-- approval permissions, so revoke obsolete approval capability from every role.
DELETE FROM role_permission
WHERE permission_code IN ('product:approve', 'channel:approve');

DELETE FROM permission
WHERE code IN ('product:approve', 'channel:approve');
