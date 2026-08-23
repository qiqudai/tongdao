-- This file is executed only when the local PostgreSQL Docker volume is first initialized.
-- It creates isolated local-only databases; production databases must be provisioned by the deployment platform.
CREATE DATABASE payment_archive_dev;
CREATE DATABASE payment_api_test;
CREATE DATABASE payment_persistence_test;
CREATE DATABASE payment_order_test;
CREATE DATABASE payment_console_test;
CREATE DATABASE payment_archive_test;
