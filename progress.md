# Progress Log

## Session: 2026-07-22

### Phase 9: Reference evidence and documentation baseline

- **Status:** complete; all supplied funding, permission, configuration, time, deployment, retention and feature-gate decisions recorded.
- Actions taken:
  - Read the GitHub repository-orientation and persistent-planning instructions before starting reference research.
  - Opened the public golangpay.com system-info site and verified its visible navigation labels for sections 4.2 through 4.6.
  - Initially saw the 4.2 route become active while its visible article body remained the introduction; retried after the documentation app initialized and verified its visible operations-platform and agent-login text. The initial UI mismatch is retained as a transient observation, not evidence.
  - Retrieved the public README and exposed Go entry/session/dependency files from `golangpay/1`; captured verified module and feature statements while retaining the boundary that most imported implementation directories are not publicly available.
  - Read browser-visible text for sections 4.3 and 4.4; captured their stated configuration scopes without inferring unshown payout workflow details.
  - Read browser-visible text for sections 4.5 and 4.6; captured their first-login, channel-test, dynamic-interface-import, configuration, and test workflow claims, noting omitted security and release controls.
  - Inspected site-observed reference screenshots for login, channel-pool configuration, and dynamic parameter editing; recorded required security improvements without retaining or reproducing displayed credential material.
  - Created the source-evidence and design-tradeoff document for all publicly retrievable 4.2–4.6 material and repository files.
  - Created a single P0 decision record that consolidates all remaining money, authorization, compliance, dynamic-adapter, locale, and production-test choices before implementation.
  - Linked the evidence record and P0 decision record from the repository entry point so the future implementation phase has one traceable source of truth.
  - Paused the design-to-implementation transition after three consecutive turns without the required B1–B7, C1–C3, and D1–D2 business decisions. No financial-domain assumptions were added.
  - Recorded the user's subsequent decisions: configurable platform and merchant advance limits; daily netting; bank-card and Alipay recipients; merchant payout disabled by default; no initial upstream payout integration; immediately effective configurable risk controls; immutable reversal support; configurable daily merchant settlement and production-test limits; administrator-only dynamic-interface operation; UTC storage with UTC+8 presentation.
  - Updated the product decision record and business scope to make the absence of an upstream payout provider an explicit real-execution gate, rather than treating it as a failed or simulated payout path.
  - Recorded the final compliance decision: production data is deployed in China; orders and runtime logs move from 90-day hot storage to permanent cold storage; identity, recipient ciphertext, financial, settlement, configuration and audit data remain permanently retained.
- Files created/modified:
  - task_plan.md
  - findings.md
  - progress.md
  - README.md
  - docs/reference-evidence-golangpay.md
  - docs/p0-decision-record.md
  - docs/business-scope.md
  - docs/database-design.md
  - docs/console-frontend-design.md
  - docs/architecture.md
  - README.md

### Phase 10: Product, frontend, backend, and operations documentation

- **Status:** assessment-level document set complete; production-release lifecycle policy remains open
- Actions taken:
  - Created a product requirements document covering the three-domain scope, role/data boundaries, menus, workflows, configuration behavior, mobile interaction, states, audit requirements and acceptance criteria.
  - Created the service/API/source-directory document, distinguishing the current non-financial NestJS/Fastify code from the target domain modules, process roles, API contracts, reliability constraints and payout execution gate.
  - Created a dependency-ordered development roadmap with milestones, Definition of Done, frontend/backend work packages, testing strategy, release/rollback gates and risk register.
  - Updated existing frontend, database, architecture, business-scope and decision documents with the confirmed B1–D2 rules and the remaining C1 production-compliance gate.
  - Validated local Markdown links for the edited documentation set and verified that obsolete unresolved-rule wording was absent.
- Files created/modified:
  - docs/product-requirements.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - README.md
  - task_plan.md
  - findings.md
  - progress.md

### Phase 11: Implementation entry gate

- **Status:** all P0 product, authority and data-lifecycle rules confirmed; ready for M0/M1 implementation
- Actions taken:
  - Replaced the previous unconfirmed data-residency/retention gate with the confirmed China deployment policy, UTC storage/UTC+8 presentation, 90-day hot-to-permanent-cold order/runtime-log lifecycle, and permanent retention for all other specified data.
  - Applied the policy to product, frontend, database, service/API, architecture and delivery documents; no document now treats it as an unresolved business rule.
  - Added the M0/M1 persistence and identity implementation phase, keeping real collection and player-payout execution safely disabled until durable transaction and provider gates have real verification evidence.
- Files created/modified:
  - docs/p0-decision-record.md
  - docs/business-scope.md
  - docs/database-design.md
  - docs/console-frontend-design.md
  - docs/architecture.md
  - docs/product-requirements.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - findings.md
  - progress.md

### Phase 12: M0/M1 persistence and identity implementation

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Verified the local Docker CLI and the absence of a local PostgreSQL listener/client, then inspected the existing application configuration and dependencies.
  - Confirmed that the current service deliberately has no persistence dependency and that payment execution is still hard-disabled; no in-memory or mocked financial fallback was introduced.
  - Started the existing local Colima Docker runtime, created a local-only PostgreSQL 17.5 `payment_dev` container and named data volume, and verified readiness plus its UTC database timezone. The startup emitted a non-blocking port-53 forwarding warning while completing successfully.
  - Added the `pg` driver, a checksummed SQL migration runner, local-only compose configuration and three isolated `_test` databases.
  - Added versioned tenant/application, RBAC, audit and China lifecycle migrations. Seeded only a local development merchant application; raw credentials are not written to the database.
  - Replaced configured-key authentication with a PostgreSQL SHA-256 API-key-digest lookup whenever a database is configured; the local configuration fallback remains unavailable to payment-order registration.
  - Ran real migration, schema, durable credential and compiled HTTP checks. The compiled route authenticated the seeded merchant but continued to return `PERSISTENCE_NOT_READY` for execution.
- Files created/modified:
  - task_plan.md
  - findings.md
  - progress.md

### Phase 13: M2 payment-order persistence and outbox

- **Status:** core transaction, product authorization and immutable fee snapshots implemented and verified; public order acceptance remains intentionally disabled
- Actions taken:
  - Added migration `003_payment_order_registration_outbox.sql` for the global idempotency registry, partitioned order table, immutable event stream, transactional Outbox and permanent archive manifest catalogue.
  - Added CNY integer-fen request validation and an HTTPS callback-address gate that rejects local/private literal targets before any future notifier can use them.
  - Added durable application identity to API-key authentication; a key identifies both the merchant and its internal application ID, so callers cannot select another application.
  - Implemented a UUIDv7 order-registration transaction. One transaction inserts registry, order, immutable `registered` event and pending Outbox event; same request replays return the same order and changed payloads receive `IDEMPOTENCY_CONFLICT`.
  - Kept `POST /api/v1/payments` behind the execution gate: no channel routing, callback verification or notification worker exists, so the public endpoint cannot create a stuck production order or simulate success.
  - Added real PostgreSQL integration tests for normal registration, 20 concurrent identical registrations, immutable-request conflict and a database-triggered Outbox failure that proves full transaction rollback.
  - Added versioned products, merchant product entitlements, amount ranges and append-only merchant pricing. Pricing supports explicit `floor`/`half_up`/`ceiling` basis-point rounding; the selected version, fee and settlement amount are stored with every new order.
  - Added real PostgreSQL tests proving product isolation, amount-range rejection, pricing immutability, new-version-only pricing changes, fee-over-amount rollback and clean-schema migration from an empty database.
- Files created/modified:
  - db/migrations/003_payment_order_registration_outbox.sql
  - db/migrations/004_product_pricing_snapshot.sql
  - src/core/uuidv7.ts
  - src/persistence/postgres.service.ts
  - src/access/merchant-principal.ts
  - src/access/merchant-credential.repository.ts
  - src/access/merchant-access.service.ts
  - src/access/access.controller.ts
  - src/payments/payment-request.schema.ts
  - src/payments/merchant-product-pricing.repository.ts
  - src/payments/payment-order.repository.ts
  - src/payments/payment-registration.service.ts
  - src/payments/payments.module.ts
  - src/payments/payments.controller.ts
  - test/payment-order.integration.spec.ts
  - test/api.spec.ts
  - README.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - findings.md
  - progress.md

### Phase 14: Redis shared rate-limit control plane

- **Status:** implemented and verified with two real local API replicas and Redis 8
- Actions taken:
  - Added `ioredis`, optional local Redis compose service, rate-limit URL/window/max/namespace configuration, and a production startup gate for gateway/all without Redis.
  - Connected the Fastify limiter to Redis when configured, retained process-local behavior only where Redis is absent outside production, and configured `skipOnError=false` so Redis incidents never become unlimited traffic.
  - Normalized Fastify limiter exceptions through the global error filter to a stable `429 RATE_LIMIT_EXCEEDED` response instead of incorrectly returning `500`.
  - Added a real Redis test that creates two independently initialized Nest/Fastify apps; two requests across replicas succeed and the third is rejected from the shared counter.
- Files created/modified:
  - package.json
  - pnpm-lock.yaml
  - compose.dev.yml
  - .env.example
  - src/config/application-config.ts
  - src/app.factory.ts
  - src/platform/http-exception.filter.ts
  - test/redis-rate-limit.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - findings.md
  - progress.md

### Phase 15: Operations-console durable authentication baseline

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added the `console_session` migration: expiring/revocable session rows retain only a SHA-256 bearer-token digest and login/logout audit events.
  - Added fixed-parameter scrypt password hashes; login behavior does not reveal whether the login name or subject type was wrong.
  - Added operations-console login, current-subject and logout endpoints. Permissions are read from `user_role`/`role_permission`; no request header or frontend menu can grant them.
  - Refused MFA-bound accounts with `428 CONSOLE_MFA_REQUIRED` rather than issuing an unverified session.
  - Added real PostgreSQL HTTP tests for login, hashed-session storage, server-derived permissions, logout revocation, equal credential failure and MFA refusal.
- Files created/modified:
  - db/migrations/005_console_session.sql
  - src/console-access/console-password.ts
  - src/console-access/console-principal.ts
  - src/console-access/console-auth.repository.ts
  - src/console-access/console-auth.service.ts
  - src/console-access/console-auth.guard.ts
  - src/console-access/console-auth.controller.ts
  - src/console-access/console-access.module.ts
  - src/manage/manage.module.ts
  - src/config/application-config.ts
  - .env.example
  - test/console-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - findings.md
  - progress.md

### Phase 16: Platform product-pricing approval and audit hardening

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added a server-side console-permission declaration/guard. It reads the authenticated principal that was derived from the persisted session; no role, subject type or permission can be supplied by a browser request to gain access.
  - Added platform-only product listing/creation, active-merchant product entitlement, fee-draft submission, independent publication and rejection HTTP endpoints. Product rate values use integer basis points/fen and an explicit rounding mode.
  - Added fee-review columns and a new-write database constraint. A draft has a creator; published/rejected versions must record a distinct reviewer. The service locks the merchant-product row while allocating a version, so concurrent draft submissions cannot reuse a version number.
  - Wrote product creation, merchant enablement, fee draft, publication and rejection audit records in the same PostgreSQL transaction as each business mutation. Publishing affects new orders immediately because pricing resolution reads only published versions; previously registered orders retain their stored snapshot.
  - Discovered during full regression that `occurred_at + UUIDv7` did not provide a stable audit sort when rapid actions shared a timestamp. Added database-generated `audit_sequence` and changed audit timelines/tests to use that sequence; added a database trigger that rejects all audit updates and deletes.
  - Added true HTTP/PostgreSQL tests for permission denial, self-approval denial even when the applicant holds the approval permission, independent publication, rejection and audit history; added persistence tests for audit ordering and immutability.
  - Made the migration runner execute its CLI entry point only when invoked directly. Importing it from integration tests no longer runs an unintended second migration against `DATABASE_URL`.
- Files created/modified:
  - db/migrations/006_pricing_change_approval.sql
  - db/migrations/007_audit_event_sequence.sql
  - db/migrations/008_audit_event_immutability.sql
  - scripts/migrate.ts
  - vitest.config.ts
  - src/console-access/console-permission.decorator.ts
  - src/console-access/console-permission.guard.ts
  - src/console-access/console-access.module.ts
  - src/manage-products/manage-product.controller.ts
  - src/manage-products/manage-product.module.ts
  - src/manage-products/manage-product.repository.ts
  - src/manage-products/manage-product.service.ts
  - src/manage/manage.module.ts
  - test/manage-product.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - test/persistence.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/console-frontend-design.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - findings.md
  - task_plan.md
  - progress.md

### Phase 17: Merchant and agent portal session boundaries

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Moved the operations login controller out of the reusable console-access module so an isolated merchant/agent process cannot accidentally expose `/manage/auth` merely by importing session services.
  - Added merchant and agent login/current-subject/logout endpoints. Each login endpoint supplies its own fixed subject type to the authentication service; callers cannot select a different portal subject in the request body.
  - Added portal-subject enforcement to `me` and `logout`: a merchant or agent token is rejected at the operations endpoint, and an agent token is rejected at the merchant endpoint.
  - Verified merchant subject-to-merchant binding in the session response. No merchant or agent business-data endpoint was opened: tenant/agent-tree predicates, real MFA, IP restrictions and sensitive-operation assertions remain prerequisites.
- Files created/modified:
  - src/console-access/console-access.module.ts
  - src/console-access/console-auth.controller.ts
  - src/manage/manage.module.ts
  - src/merchant/merchant-auth.controller.ts
  - src/merchant/merchant.module.ts
  - src/agent/agent-auth.controller.ts
  - src/agent/agent.module.ts
  - test/console-auth.integration.spec.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 18: Merchant product catalogue tenant scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/merchant/products`, requiring a merchant subject and `merchant:product:read` permission.
  - The query derives `merchant_id` solely from the durable console session and applies it as the SQL predicate. It does not accept a merchant selector; an unexpected `merchantId` query parameter fails validation.
  - Returned only the current merchant's product entitlement, amount range and latest published fee; no other merchant's product, rate or configuration is returned. Pagination uses product-code cursor semantics.
  - Extended the real portal HTTP test with an own-versus-other-merchant fixture, published fee visibility, forbidden client tenant selection and agent-token rejection.
- Files created/modified:
  - src/merchant/merchant-product-catalog.repository.ts
  - src/merchant/merchant-product-catalog.service.ts
  - src/merchant/merchant-product-catalog.controller.ts
  - src/merchant/merchant.module.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 19: Merchant application catalogue tenant scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/merchant/apps`, requiring a merchant subject and `merchant:application:read` permission.
  - The query derives `merchant_id` only from the durable portal session, rejects an unexpected client `merchantId`, uses an App-ID cursor, and does not return an API key, key hash or signing secret.
  - Extended the real portal HTTP fixture with a second merchant/application and verified that only the logged-in merchant's application is visible.
- Files created/modified:
  - src/merchant/merchant-application-catalog.repository.ts
  - src/merchant/merchant-application-catalog.service.ts
  - src/merchant/merchant-application-catalog.controller.ts
  - src/merchant/merchant.module.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 20: Merchant live-order catalogue tenant scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/merchant/orders` and `GET /api/v1/merchant/orders/:orderId`, requiring a merchant subject and `merchant:order:read` permission.
  - Both queries derive `merchant_id` only from the portal session. The list has a default one-day and maximum 31-day UTC range, strict filters, a stable `(created_at, id)` cursor, and reads only registry rows in the `live` tier. The detail endpoint scopes both the order and immutable event timeline to the session merchant; a cross-merchant ID returns the same not-found contract as a missing ID.
  - The endpoints are read-only and deliberately do not turn the internal M2 registration transaction into public payment acceptance. Cold-order query, notification and settlement reads remain closed until their archive/data-scope implementations and tests exist.
  - Corrected the integration fixture so each merchant's order references its own published pricing version, then verified own-list pagination, own event detail, rejected client tenant selection, cross-merchant non-disclosure and agent-token rejection through real PostgreSQL HTTP tests.
- Files created/modified:
  - src/merchant/merchant-order-catalog.repository.ts
  - src/merchant/merchant-order-catalog.service.ts
  - src/merchant/merchant-order-catalog.controller.ts
  - src/merchant/merchant.module.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 21: Agent hierarchy and merchant-tree scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added migration `009_agent_scope_hierarchy.sql`: durable `agent` hierarchy, optional merchant ownership, agent-account ownership, indexes, and a database trigger that rejects both direct and indirect parent cycles.
  - Replaced the old two-subject `console_user` scope check with a three-subject rule. New merchant users must have only a merchant binding, new agent users must have only an agent binding, and platform users must have neither. The replacement is intentionally `NOT VALID` for legacy rows: a production migration must first map any existing agent accounts; unbound legacy accounts cannot obtain an agent data scope because the service rejects them.
  - Added agent ID propagation through durable login sessions and read-only `GET /api/v1/agent/subagents` / `GET /api/v1/agent/merchants` APIs. Both resolve the active root from the session, never from a client query/body field, enforce dedicated permissions, paginate by business ID, and expose no applications, credentials, prices, channels or financial data.
  - Verified real HTTP reads include only root/subtree records, reject a forged `agentId`, retain portal token isolation, and verified PostgreSQL rejects both an unbound new agent user and an attempted hierarchy cycle.
  - Ran a fresh randomly named local PostgreSQL database through all nine migrations, asserted the agent table, merchant table, cycle trigger and subject-scope constraint, then dropped only that test database.
- Files created/modified:
  - db/migrations/009_agent_scope_hierarchy.sql
  - src/console-access/console-principal.ts
  - src/console-access/console-auth.repository.ts
  - src/console-access/console-auth.service.ts
  - src/console-access/console-auth.controller.ts
  - src/agent/agent-auth.controller.ts
  - src/agent/agent-scope.repository.ts
  - src/agent/agent-scope.service.ts
  - src/agent/agent-scope.controller.ts
  - src/agent/agent.module.ts
  - test/api.spec.ts
  - test/persistence.integration.spec.ts
  - test/manage-product.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 22: Agent live-order catalogue scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/agent/orders`, requiring an agent subject, `agent:order:read`, an active persisted root agent and a session-derived recursive merchant tree.
  - The query reads only live registry rows, defaults to one UTC day, refuses ranges over 31 days, supports status/merchant/merchant-order filters and `(created_at, id)` pagination, and strictly rejects a client `agentId` selector.
  - The response deliberately contains order identity, scoped merchant identity, amount, CNY, payment/notification/reconciliation states and storage tier only. It does not disclose merchant fee snapshots, platform cost/profit, channel configuration or any write action.
  - Extended the real portal HTTP test to prove only root-tree orders are listed, cursor pagination remains inside the tree, and a forged agent scope is rejected.
- Files created/modified:
  - src/agent/agent-scope.repository.ts
  - src/agent/agent-scope.service.ts
  - src/agent/agent-scope.controller.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 23: Agent live-order detail scope

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/agent/orders/:orderId`, protected by the same agent subject, permission and active session-derived tree as the list API.
  - The database first proves the order belongs to a merchant assigned to the current root or descendant agent, then reads only that order's immutable event timeline. A tree-external ID intentionally receives the same `AGENT_ORDER_NOT_FOUND` response as an absent ID.
  - Returned no notify URL, event payload, merchant fee, platform cost/profit, channel information or modification capability. This is a read-only operational detail, not an order-repair or settlement surface.
  - Extended the real HTTP integration test with successful own-tree event detail and non-disclosing external-order detail rejection.
- Files created/modified:
  - src/agent/agent-scope.repository.ts
  - src/agent/agent-scope.service.ts
  - src/agent/agent-scope.controller.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 24: Agent live operational collection statistics

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `GET /api/v1/agent/collection-statistics`, protected by `agent:statistics:read` and the same active session-derived recursive agent scope as other agent reads.
  - The endpoint aggregates only the current live-order tier by merchant within a bounded UTC window: order count, requested amount, paid-order count and paid amount. It omits fee, commission, cost, profit, settlement, payout and channel values.
  - Every response carries `aggregation: operational_live_orders_only` and the UTC time range. It is intentionally not a settlement, commission or financial-statement endpoint; those require immutable finance/settlement facts that do not exist yet.
  - Extended the real portal HTTP test to prove correct root-tree aggregate totals, external-merchant exclusion and rejection of a forged agent selector.
- Files created/modified:
  - src/agent/agent-scope.repository.ts
  - src/agent/agent-scope.service.ts
  - src/agent/agent-scope.controller.ts
  - test/console-portal-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 25: Encrypted TOTP MFA enrollment and login verification

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `010_console_totp_mfa.sql` with disabled/pending/enabled lifecycle state and schema checks for AES-GCM ciphertext, 12-byte IV, 16-byte tag and encryption-key ID, then `011_validate_console_totp_mfa.sql` to validate the material constraint against all existing rows. Existing legacy `mfa_secret_ref` accounts retain their fail-closed login behavior.
  - Added an injected JSON keyring (`CONSOLE_MFA_ENCRYPTION_KEYS_JSON`) plus active key ID. The service refuses enrollment without an active 32-byte AES key and refuses login if an enabled account's historical key is unavailable; this prevents a cryptographic configuration failure from bypassing MFA.
  - Implemented standards-compatible Base32/HOTP-SHA1 TOTP generation/verification, 30-second period and one adjacent-window skew tolerance using Node's crypto primitives. The generated seed and `otpauth://` URI appear only in the password-confirmed enrollment response; the database and audit rows receive only encrypted material and metadata.
  - Added enrollment/confirmation endpoints for platform, merchant and agent portals. Confirmation activates MFA transactionally with audit evidence; enabled accounts require a six-digit code at subsequent login. MFA recovery/disable and a time-bound high-risk assertion remain deliberately unopened.
  - Verified end-to-end using a real operations login: encrypted pending material, activation, missing-code rejection, invalid-code rejection, valid-code login and the two expected audit actions.
- Files created/modified:
  - db/migrations/010_console_totp_mfa.sql
  - db/migrations/011_validate_console_totp_mfa.sql
  - src/config/application-config.ts
  - src/console-access/console-totp.ts
  - src/console-access/console-auth.repository.ts
  - src/console-access/console-auth.service.ts
  - src/console-access/console-auth.controller.ts
  - src/merchant/merchant-auth.controller.ts
  - src/agent/agent-auth.controller.ts
  - test/console-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 26: Session-local recent MFA assertion foundation

- **Status:** implemented and verified against isolated local PostgreSQL 17.5
- Actions taken:
  - Added `012_console_mfa_assertion.sql` with a nullable `console_session.mfa_verified_at` and an index for active asserted sessions.
  - A successful MFA-protected login writes the assertion time into its new session. Enabled users can also re-enter TOTP through `/auth/mfa/verify`, which updates only their active unrevoked session and writes `console.mfa_asserted` audit evidence.
  - Surfaced the assertion time in the server-derived principal/`me` response. This is the secure foundation for a maximum-age guard on future high-risk writes; it does not falsely imply any currently absent financial/configuration write is protected.
  - Extended the TOTP integration flow to assert the active session and verify its persistent timestamp/audit event.
- Files created/modified:
  - db/migrations/012_console_mfa_assertion.sql
  - src/console-access/console-principal.ts
  - src/console-access/console-auth.repository.ts
  - src/console-access/console-auth.service.ts
  - src/console-access/console-auth.controller.ts
  - src/merchant/merchant-auth.controller.ts
  - src/agent/agent-auth.controller.ts
  - test/console-auth.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 27: Payment-order cold-archive staging and recovery baseline

- **Status:** implemented and verified against separate real local PostgreSQL hot/cold databases; destructive retention remains intentionally disabled.
- Actions taken:
  - Added `013_archive_manifest_execution.sql` and `014_archive_manifest_attempt.sql`: a per-UTC-day manifest now has a renewable task lease, expected/archived counts and amounts, order/status/event SHA-256 values, failure code, validation time and current immutable archive-attempt ID.
  - Added checksummed independent cold-database migrations under `db/archive-migrations/` and `pnpm db:migrate-archive`. Cold orders and events retain the original facts and are guarded by PostgreSQL immutability triggers; every retry uses a new attempt ID, so a changing source cannot overwrite a failed historical copy.
  - Added `ColdArchiveService` to the task boundary. It accepts only complete UTC days older than 90 days, scans source rows by bounded keyset pagination, leases the day, idempotently copies into a separate PostgreSQL database, re-scans both stores and validates order count, CNY fen amount, full-order, status and event digests. It fails closed on a live-source change, lease loss, missing cold target or hash mismatch.
  - Added internal recovery lookup that first resolves a validated source-day/attempt from the hot registry/manifest and then reads only that exact cold attempt. There is no HTTP route, scheduler, hot-row deletion, `storage_tier` flip or runtime-log archiver.
  - Added real integration tests that create a unique local cold PostgreSQL database, migrate both stores, copy terminal and non-terminal 90-day-old orders/events, validate hot data remains, verify idempotent rerun and recovery, exercise a changed-source failed attempt retry, and drop only the uniquely created database on teardown.
- Files created/modified:
  - db/migrations/013_archive_manifest_execution.sql
  - db/migrations/014_archive_manifest_attempt.sql
  - db/archive-migrations/001_cold_payment_order_archive.sql
  - db/archive-migrations/002_cold_archive_attempt_versioning.sql
  - scripts/migrate-archive.ts
  - src/task/cold-archive.service.ts
  - src/task/task.module.ts
  - src/config/application-config.ts
  - test/cold-archive.integration.spec.ts
  - .env.example
  - package.json
  - docs/architecture.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - docs/business-scope.md
  - docs/product-requirements.md
  - docs/p0-decision-record.md
  - task_plan.md
  - progress.md

### Phase 28: Recent-MFA enforcement for product and pricing writes

- **Status:** implemented and verified against real PostgreSQL console sessions.
- Actions taken:
  - Added a configurable `CONSOLE_MFA_MAX_AGE_SECONDS` (default 600 seconds) and extended the existing server-side console-access metadata with an explicit `requireRecentMfa` gate.
  - The permission guard now first checks durable subject and permissions, then rejects missing/invalid/expired MFA assertions with HTTP 428. This ordering prevents callers without a required permission from probing whether another actor has MFA enabled or asserted.
  - Applied the guard to platform product creation, merchant-product enablement, pricing draft submission and pricing publication/rejection. Reads remain unaffected; all configured actions still retain their transaction and audit behavior.
  - Extended the real manage HTTP integration test to prove permission denial, missing assertion rejection, expired assertion rejection and a current persisted assertion permitting the existing independent-review workflow. The separate console-auth test continues to cover the real TOTP assertion creation path.
- Files created/modified:
  - src/config/application-config.ts
  - src/console-access/console-permission.decorator.ts
  - src/console-access/console-permission.guard.ts
  - src/manage-products/manage-product.controller.ts
  - test/manage-product.integration.spec.ts
  - .env.example
  - README.md
  - docs/architecture.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 29: Supplier connection configuration baseline

- **Status:** implemented and verified against real PostgreSQL console sessions; this is configuration-only and does not make upstream network calls.
- Actions taken:
  - Added `015_supplier_configuration_versions.sql` with supplier metadata and append-only supplier-connection versions. Credentials are persisted only as `vault://` references. The database rejects deletion, configuration mutation and post-review mutation; only a non-applicant can transition a draft to published or rejected.
  - Added a strict JSON mapping contract for order/query/callback fields and signature policy. It has no script or arbitrary code field, rejects sensitive mapping names, and configuration URLs require HTTPS while rejecting local/private/link-local literal addresses, URL credentials, query strings and fragments.
  - Added platform-only `channel:read`, `channel:configure` and `channel:approve` routes. Every write/review requires an existing recent MFA session assertion; server response and audit summary intentionally omit the credential reference and mapping document.
  - Added a real HTTP/PostgreSQL test for permission-before-MFA ordering, current-MFA gate, invalid local address rejection, credential/reference non-disclosure, database-level immutability, self-approval denial, independent publish and immutable audit sequence.
  - This is deliberately not an adapter: it performs no DNS resolution, no external HTTP request, no payment routing, no callback acceptance and no mock payment behavior. Runtime DNS-based SSRF control and real-provider contract evidence remain M3 release gates; the current product decision does not permit a Sandbox path.
- Files created/modified:
  - db/migrations/015_supplier_configuration_versions.sql
  - src/manage-suppliers/manage-supplier.controller.ts
  - src/manage-suppliers/manage-supplier.module.ts
  - src/manage-suppliers/manage-supplier.repository.ts
  - src/manage-suppliers/manage-supplier.service.ts
  - src/manage/manage.module.ts
  - test/manage-supplier.integration.spec.ts
  - README.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 30: Product multi-channel route configuration baseline

- **Status:** implemented and verified against real PostgreSQL console sessions; this remains configuration-only and cannot select or dispatch a payment.
- Actions taken:
  - Added `016_product_channel_route_versions.sql` with an append-only, approval-gated route from a product to a published supplier-connection version. A route can be platform-default or merchant-scoped and carries only integer priority/weight; it does not contain an executable expression, credential or route-result field.
  - Added platform-only route list/submit/publish/reject APIs. Submission and review require a current MFA assertion, the product/supplier must be active, the referenced connection must already be published, and the applicant cannot review their own route. PostgreSQL triggers retain rejected/published evidence and block all configuration mutation/deletion.
  - Added a real PostgreSQL HTTP test that independently publishes two routes for one product, verifies the reader result contains both safe route records with no `vault://` reference, and verifies the four corresponding audit actions. No test creates payment or external-network state.
  - Route-version review URLs use the route UUID rather than only a numeric version. This is necessary because two independent supplier connections can correctly both have local version `1` under the same product.
- Files created/modified:
  - db/migrations/016_product_channel_route_versions.sql
  - src/manage-channel-routes/manage-channel-route.controller.ts
  - src/manage-channel-routes/manage-channel-route.module.ts
  - src/manage-channel-routes/manage-channel-route.repository.ts
  - src/manage-channel-routes/manage-channel-route.service.ts
  - src/manage/manage.module.ts
  - test/manage-channel-route.integration.spec.ts
  - README.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 31: Internal route-selection and order-snapshot baseline

- **Status:** implemented and verified with real PostgreSQL; the selector writes facts only and performs no external action.
- Actions taken:
  - Added `017_payment_order_route_snapshot.sql`. New internal order registrations persist the selected route version, supplier-connection version and a safe JSON snapshot; a database consistency constraint requires all three fields together. Existing historical rows remain forward-migration compatible.
  - Added `PaymentRouteSelectionRepository` to the registration transaction. It reads only active products/suppliers and published connection/route versions, prefers a valid merchant-specific scope over platform-default routes, keeps only the minimum-priority group, and applies deterministic integer-weight selection using a server-generated order UUID. It never returns endpoint, credential or mapping data.
  - Extended `PaymentOrderRepository` so registration resolves product/fee and route before inserting the order, immutable event and Outbox. A route failure rolls back the just-created registry claim and every other artifact in the same PostgreSQL transaction.
  - Extended the real order test with route snapshot persistence, merchant-scoped override and no-valid-route rollback. The public controller remains deliberately disconnected from this service and still returns `PERSISTENCE_NOT_READY`.
- Files created/modified:
  - db/migrations/017_payment_order_route_snapshot.sql
  - src/payments/payment-route-selection.repository.ts
  - src/payments/payment-order.repository.ts
  - src/payments/payments.module.ts
  - test/payment-order.integration.spec.ts
  - README.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 32: Channel and sub-account configuration baseline

- **Status:** implemented and verified against real PostgreSQL console sessions; this remains configuration-only until it is explicitly bound to a product route.
- Actions taken:
  - Added `018_channel_account_versions.sql` with logical channels, sub-accounts and append-only account versions. Versions carry a published supplier-connection reference, a Vault reference only, a fixed or range amount rule, and cost rate/fixed-fee parameters.
  - Added platform-only channel/account/version APIs with `channel:read/configure/approve`, recent MFA for writes/reviews, same-supplier published-connection verification, distinct reviewer enforcement, safe response/audit summaries and database-level immutability.
  - Verified invalid fixed/range data, credential-reference non-disclosure, self-approval rejection, independent publication and direct database mutation rejection through real PostgreSQL HTTP tests.
- Files created/modified:
  - db/migrations/018_channel_account_versions.sql
  - src/manage-channels/manage-channel.controller.ts
  - src/manage-channels/manage-channel.module.ts
  - src/manage-channels/manage-channel.repository.ts
  - src/manage-channels/manage-channel.service.ts
  - src/manage/manage.module.ts
  - test/manage-channel.integration.spec.ts
  - README.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 33: Channel-account route binding and snapshot safety

- **Status:** implemented and verified with real PostgreSQL; this is internal selection only and cannot dispatch, accept a public order, move funds or calculate final cost/profit.
- Actions taken:
  - Added `019_channel_account_route_binding.sql`. A product-route version now has exactly one source: the legacy direct supplier-connection version or a published channel-account version. It extends immutable-trigger coverage and safely adds `payment_order.selected_channel_account_version_id` with a forward-compatible consistency constraint/index. `020_validate_channel_account_route_binding.sql` then validates both constraints against all historical rows; the invariant is no longer merely new-write-only.
  - Extended platform route submit/review endpoints. A server-side source-exclusive contract rejects ambiguous/missing source identifiers; active product/supplier and published source-chain checks run under transaction locks. Recent MFA, server-derived `channel:*` permissions, applicant/reviewer separation and audit summaries remain unchanged.
  - Extended internal order registration. It reads direct and account-backed candidates under key-share locks; selects a valid merchant scope, filters account candidates by their immutable fixed/range amount rule, then deterministically selects the minimum-priority weighted candidate. The order/event snapshot records the selected account-version ID, amount-rule type and immutable cost parameters without credentials or endpoints.
  - Explicitly deferred final provider-cost and platform-profit arithmetic: the channel-account model has no approved cost-rounding/accounting rule, so this change freezes only input parameters and never derives a monetary result.
  - Added real PostgreSQL tests for direct-route backward compatibility, source-exclusivity validation, account-route independent review and immutability, fixed-amount rejection/range-account selection and transactionally persisted snapshots.
- Files created/modified:
  - db/migrations/019_channel_account_route_binding.sql
  - db/migrations/020_validate_channel_account_route_binding.sql
  - src/manage-channel-routes/manage-channel-route.controller.ts
  - src/manage-channel-routes/manage-channel-route.repository.ts
  - src/manage-channel-routes/manage-channel-route.service.ts
  - src/payments/payment-route-selection.repository.ts
  - src/payments/payment-order.repository.ts
  - test/manage-channel-route.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - README.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/development-roadmap.md
  - task_plan.md
  - progress.md

### Phase 35: Runtime DNS SSRF guard baseline

- **Status:** implementation and focused verification complete; full PostgreSQL/Redis regression subsequently passed after the local Docker environment was provisioned. No upstream request, public payment acceptance, callback HTTP handler or notification delivery behavior was enabled.
- Actions taken:
  - Consolidated supplier-endpoint and merchant-notification static address checks in `src/core/network-address.ts`, eliminating the previously inconsistent private-address logic.
  - Added a reusable runtime HTTPS endpoint resolver. It performs a DNS lookup with all answers retained, rejects invalid, local, private, link-local, reserved, multicast and documentation-only addresses, and fails closed when a hostname has any forbidden answer; it returns the approved address set so a future adapter can pin the connection rather than re-resolve the hostname.
  - Added focused tests for IPv4/IPv6 private and reserved ranges, IPv4-mapped IPv6, DNS rebinding to a private answer, mixed DNS answers, endpoint URL restrictions, and the merchant notification request schema. The tests use resolver fixtures to exercise the same runtime validation path without starting an external HTTP request.
  - Restored the root dependency tree from the checked-in lockfile with the bundled Node 24 runtime after pnpm initially found a stale module layout. The first full regression then reached test initialization but PostgreSQL and Redis were unavailable on `127.0.0.1`; this is recorded as an environment failure, not a test pass.
- Files created/modified:
  - src/core/network-address.ts
  - src/manage-suppliers/manage-supplier.controller.ts
  - src/payments/payment-request.schema.ts
  - test/network-address.spec.ts
  - README.md
  - docs/development-roadmap.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 36: Verified collection callback settlement and local Docker environment

- **Status:** implemented and verified with real PostgreSQL/Redis. The capability is an internal post-verification transaction only; public order acceptance, provider callback parsing/signature verification, outbound dispatch, merchant notification delivery and reconciliation remain disabled.
- Actions taken:
  - Installed a user-scoped Docker toolchain (`docker` client, Compose plugin, Colima and its Lima VM runtime) without modifying privileged system paths. The `colima` Docker context is persistent through `/Users/mac/.zprofile` and the project containers bind only to `127.0.0.1`.
  - Started the project `postgres:17.5-alpine` and `redis:8-alpine` services. Container health checks returned `accepting connections` and `PONG`; hot database migrations `001`–`021`, cold database migrations `001`–`002`, and the development merchant seed all executed against these local containers.
  - Added `021_collection_callback_settlement.sql`: immutable `channel_callback_event` evidence with supplier event/transaction idempotency constraints, plus immutable `merchant_position_entry` facts. A verified paid callback now atomically records evidence, changes an eligible order to `paid`, creates the snapshot-based `collection_settlement` entry and queues merchant notification work.
  - Added `PaymentCallbackSettlementService`, deliberately downstream of a future provider-specific verifier. It rejects unrecognized IDs, source-route mismatches, amount/currency mismatches and invalid order states; a duplicate verified callback returns the established result without a second financial fact.
  - Recorded the product decision: collection business risk has no additional rule engine; only source-IP request frequency is limited by the existing Redis-backed `RATE_LIMIT_*` configuration. Signature, replay, tenant, amount, currency, state and idempotency checks are mandatory integrity/security controls, not optional risk rules. The product does not provide a Sandbox or simulated payment path.
  - Replaced the prior Sandbox wording in product, API, frontend, roadmap and evidence documents with real-provider contract and controlled-production admission requirements.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm exec vitest run test/payment-order.integration.spec.ts` → exit 0, 1 file / 16 tests passed; includes concurrent duplicate callback, swapped provider-event/transaction evidence, amount conflict, immutable entry and forced-Outbox rollback cases against PostgreSQL.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm test` → exit 0, 12 files / 69 tests passed against the provisioned PostgreSQL and Redis services.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck`, `pnpm lint`, `pnpm build` → each exit 0.
  - `/Users/mac/code/mir/sifangtongdao`: `docker compose -f compose.dev.yml exec -T postgres pg_isready -U payment_dev -d payment_dev` → exit 0, accepting connections; Redis `redis-cli ping` → exit 0, `PONG`.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm db:migrate` → exit 0, migrations `001`–`021` applied; `pnpm db:migrate-archive` first failed with exit 1 because `ARCHIVE_DATABASE_URL` was absent, then passed with exit 0 after the local distinct archive URLs were added to `.env`; `pnpm db:seed-dev` → exit 0.
  - `/Users/mac/code/mir/sifangtongdao`: temporary `PORT=13000 pnpm start` booted against the local services; `GET /api/v1/health/live` returned HTTP 200 with `{"status":"ok"}`. The temporary process was stopped after the probe.
- Files created/modified:
  - .env
  - db/migrations/021_collection_callback_settlement.sql
  - src/payments/payment-callback-settlement.service.ts
  - src/payments/payments.module.ts
  - test/payment-order.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/golangpay-1-reference-analysis.md
  - docs/p0-decision-record.md
  - docs/product-requirements.md
  - docs/reference-evidence-golangpay.md
  - docs/service-api-design.md
  - docs/console-frontend-design.md
  - task_plan.md
  - progress.md

### Phase 37: Dedicated collection source-IP rate limit

- **Status:** implemented and verified with real Redis. This is the sole collection business risk rule; it does not add merchant, amount, device, list, manual-review or other risk-policy behavior.
- Actions taken:
  - Added `COLLECTION_IP_RATE_LIMIT_MAX` and `COLLECTION_IP_RATE_LIMIT_WINDOW_MS`. They default to the existing general `RATE_LIMIT_*` values, retain the same range validation and can be changed only through deployment configuration.
  - Reused the existing Fastify Redis limiter rather than adding a second rate-limit system. `POST /api/v1/payments` now receives a route-specific group ID, so its source-IP budget is independent of general API traffic while still using the same Redis connection, `skipOnError=false` failure policy and stable `429 RATE_LIMIT_EXCEEDED` contract.
  - Added a real Redis two-replica test that proves: the same source IP exhausts the collection budget across app instances; health traffic from that IP does not consume it; and another source IP retains a separate collection budget. The payment endpoint remains execution-gated and returns `503` before any order is accepted.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm exec vitest run test/redis-rate-limit.integration.spec.ts` → exit 0, 1 file / 2 tests passed against Redis.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm test` → exit 0, 12 files / 70 tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck`, `pnpm lint`, `pnpm build` → each exit 0.
- Files created/modified:
  - .env
  - .env.example
  - src/config/application-config.ts
  - src/app.factory.ts
  - src/payments/payments.controller.ts
  - test/redis-rate-limit.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/p0-decision-record.md
  - docs/product-requirements.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 38: Trusted-proxy-safe collection source-IP identity

- **Status:** implemented and verified. This changes only how the existing collection IP budget obtains its source address; it does not add any collection risk policy.
- Actions taken:
  - Added the optional comma-separated `TRUSTED_PROXY_CIDRS` deployment configuration. It accepts at most 32 valid IPv4/IPv6 addresses or CIDRs and defaults to an empty list.
  - Passed the validated list to Fastify as `trustProxy`. With no configured proxy, the rate-limit key remains the direct socket peer. With a configured controlled ingress, Fastify resolves the forwarded client chain; an untrusted direct peer cannot choose a different budget with `X-Forwarded-For`.
  - Kept a blanket trust-all setting unavailable, documented the reverse-proxy contract, and preserved the existing Redis failure-closed limiter and collection-only key group.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm exec vitest run test/trusted-proxy.integration.spec.ts` → exit 0, 1 file / 2 tests passed. A controlled proxy obtained distinct client budgets for two forwarded clients; an untrusted peer received one shared direct-peer budget despite changing `X-Forwarded-For`; the unsafe `TRUSTED_PROXY_CIDRS=true` value was rejected during configuration loading.
- Files created/modified:
  - .env.example
  - src/config/application-config.ts
  - src/app.factory.ts
  - test/trusted-proxy.integration.spec.ts
  - README.md
  - docs/architecture.md
  - docs/development-roadmap.md
  - docs/p0-decision-record.md
  - docs/product-requirements.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 39: Supplier protocol and supply-chain rate configuration

- **Status:** implemented and verified. No external payment or Sandbox behavior was introduced.
- Actions taken:
  - Replaced supplier connection submission with strict immutable `integrationProfile` v2: independent order-request and callback-verification profiles, MD5/HMAC/RSA validation, lower/upper hexadecimal or Base64 restrictions, signature fields, canonical/ignored fields, callback fields, exact paid values, per-transaction order handling and supplier acknowledgement settings.
  - Added an immutable `operating_rate_bps` to each channel-account version alongside existing supplier cost rate and fixed cost. It is audited, independently approved and snapshot into newly registered account-routed orders; it does not recalculate historical orders or create a profit ledger.
  - Added [supplier integration profile documentation](docs/supplier-integration-profile.md), including JSON shape, field meanings, when a configured success acknowledgement is valid and the required persistent handling of duplicates and out-of-order events.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck && pnpm db:migrate && pnpm exec vitest run test/manage-channel.integration.spec.ts test/payment-order.integration.spec.ts test/manage-supplier.integration.spec.ts` → exit 0. Migration `022_channel_operating_rate.sql` applied; 3 files / 18 real PostgreSQL tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck && pnpm test` → exit 0, 13 files / 72 tests passed; `pnpm lint && pnpm build` → exit 0.
- Files created/modified:
  - db/migrations/022_channel_operating_rate.sql
  - src/manage-suppliers/manage-supplier.controller.ts
  - src/manage-channels/manage-channel.controller.ts
  - src/manage-channels/manage-channel.repository.ts
  - src/manage-channels/manage-channel.service.ts
  - src/payments/payment-route-selection.repository.ts
  - test/manage-supplier.integration.spec.ts
  - test/manage-channel.integration.spec.ts
  - test/manage-channel-route.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - docs/supplier-integration-profile.md
  - README.md

### Phase 40: Supplier duplicate semantics and internal-rate terminology correction

- **Status:** implemented and verified. No external payment, callback HTTP endpoint, or Sandbox behavior was introduced.
- Actions taken:
  - Revised the immutable supplier `integrationProfile` to v3. Callback configuration now requires `duplicateHandling: "first_event_wins"`; a supplier-provided event sequence, out-of-order buffer, and gap policy are no longer accepted or required. The existing verified-callback settlement transaction remains the actual first-event idempotency enforcement point.
  - Renamed the per-channel-account rate from `operating_rate_bps` to `internal_rate_bps`. It is now explicitly an internal profit-analysis input and is not a merchant deduction. Merchant operating deduction remains the independently approved merchant-product rate/fixed-fee configuration.
  - Added migration `023_channel_internal_rate.sql`. Applying it exposed the immutable-version trigger left by migration 022 still referencing the renamed column; migration `024_fix_channel_internal_rate_trigger.sql` replaces that trigger function with the corrected column name. This was a real migration defect, not a test change.
  - Added the confirmed design boundary for immediate withdrawal, negative refund entries, non-balance chargebacks and robot automatic external-payout registration. It documents that source credentials/signatures and authenticated bank/payment-receipt data are still required before a real robot ingress or reconciliation can be implemented.
- Failure and repair evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck && pnpm db:migrate && pnpm exec vitest run test/manage-channel.integration.spec.ts test/manage-supplier.integration.spec.ts test/payment-order.integration.spec.ts` initially exited 1 after migration 023. `manage-channel.integration.spec.ts` received HTTP 500 when publishing an account version. Direct inspection of PostgreSQL showed `enforce_payment_channel_account_version_immutability()` still referenced `NEW.operating_rate_bps`. Migration 024 corrected the function.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm db:migrate && pnpm typecheck && pnpm exec vitest run test/manage-channel.integration.spec.ts test/manage-supplier.integration.spec.ts test/payment-order.integration.spec.ts` → exit 0. Migrations 023 and 024 applied; 3 files / 18 real PostgreSQL tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm db:migrate && pnpm typecheck && pnpm test` → exit 0. All migrations through 024 were already applied; 13 files / 72 tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm lint && pnpm build` → exit 0. ESLint and the production TypeScript build both passed.
- Files created/modified:
  - db/migrations/023_channel_internal_rate.sql
  - db/migrations/024_fix_channel_internal_rate_trigger.sql
  - src/manage-suppliers/manage-supplier.controller.ts
  - src/manage-channels/manage-channel.controller.ts
  - src/manage-channels/manage-channel.repository.ts
  - src/manage-channels/manage-channel.service.ts
  - src/payments/payment-route-selection.repository.ts
  - test/manage-supplier.integration.spec.ts
  - test/manage-channel.integration.spec.ts
  - test/manage-channel-route.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - docs/supplier-integration-profile.md
  - docs/merchant-balance-withdrawal-design.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/product-requirements.md
  - docs/business-scope.md
  - docs/development-roadmap.md
  - docs/p0-decision-record.md
  - docs/architecture.md
  - README.md
  - task_plan.md

### Phase 41: Immediate withdrawal, manual refund, and Telegram bookkeeping boundary

- **Status:** implemented and verified. No bank, supplier, Telegram, Sandbox, or simulated external-payment call was introduced.
- Actions taken:
  - Added `025_merchant_withdrawal_refund_ledger.sql`: an atomic `merchant_withdrawable_balance` read model; immutable negative `collection_refund` entries; auto-approved settlement applications; external payout bookkeeping; and manual-refund evidence with separate order-refund and merchant-debit caps.
  - Added `026_payout_destination_review.sql`: Vault-referenced merchant payout destinations must be submitted and published by different platform users; published configuration is immutable.
  - Verified collection settlement now atomically increases the read model together with callback evidence, the paid order, immutable merchant position entry and notification Outbox.
  - Added merchant balance, published-payout-destination listing and withdrawal APIs, platform destination review, manual transfer confirmation, and manual refund APIs. All financial writes require their role-specific server permission and a recent MFA assertion; a merchant cannot choose another merchant, submit an arbitrary payout reference, or exceed its locked balance.
  - Added an internal-only Telegram payout-record contract. Telegram update ID is idempotent, amount/currency come from the existing approved application, and record state remains `recorded` until a platform operator confirms the matching external reference. No webhook is exposed without real credentials and allowlists.
  - Recorded the confirmed profit formula: merchant operating fee minus supplier cost. `internalRateBps` remains stored/snapshotted but deliberately unused until its business meaning is explicitly resolved.
- Failure and repair evidence:
  - `/Users/mac/code/mir/sifangtongdao`: initial `pnpm exec vitest run test/settlement.integration.spec.ts test/payment-order.integration.spec.ts` exited 1. The new test supplied a full request context to a balance method requiring a principal, and PostgreSQL rejected an untyped unary-minus query parameter. The test now passes the principal and the SQL explicitly casts the negative `BIGINT` expression; the original command then exited 0 with 20 tests passed.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck && pnpm exec vitest run test/settlement.integration.spec.ts` → exit 0, 1 file / 5 tests passed. Covers MFA/role endpoint flow, distinct destination reviewer, idempotent auto-approval, manual confirmation, negative refunds, concurrent over-withdrawal rejection, Telegram replay and cross-application replay conflict.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm db:migrate && pnpm typecheck && pnpm test` → exit 0. Migrations through 026 applied; 14 files / 77 tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm lint && pnpm build` → exit 0.
- Files created/modified:
  - db/migrations/025_merchant_withdrawal_refund_ledger.sql
  - db/migrations/026_payout_destination_review.sql
  - src/payments/payment-callback-settlement.service.ts
  - src/settlement/settlement.service.ts
  - src/settlement/settlement.module.ts
  - src/settlement/merchant-settlement.controller.ts
  - src/settlement/manage-settlement.controller.ts
  - src/merchant/merchant.module.ts
  - src/manage/manage.module.ts
  - test/settlement.integration.spec.ts
  - test/payment-order.integration.spec.ts
  - docs/merchant-balance-withdrawal-design.md
  - docs/telegram-settlement-bot-contract.md
  - docs/database-design.md
  - docs/service-api-design.md
  - docs/business-scope.md
  - docs/product-requirements.md
  - docs/development-roadmap.md
  - docs/p0-decision-record.md
  - README.md
  - task_plan.md
  - docs/architecture.md
  - docs/database-design.md
  - docs/development-roadmap.md
  - docs/p0-decision-record.md
  - docs/service-api-design.md
  - task_plan.md
  - progress.md

### Phase 1: Requirements and workspace discovery

- **Status:** complete
- Actions taken:
  - Read planning and minimal-structure design instructions.
  - Checked the workspace for planning files and application manifests.
  - Confirmed no package manifest was present and the directory is not a Git repository.
  - Confirmed that payment execution cannot safely exist before durable storage is designed.
- Files created/modified:
  - task_plan.md (created)
  - findings.md (created)
  - progress.md (created)

### Phase 2: Foundation design

- **Status:** complete
- Actions taken:
  - Selected a stateless NestJS/Fastify modular-monolith foundation.
  - Confirmed that the code graph is stale; the active workspace contains no source files or package manifest.
- Files created/modified:
  - task_plan.md
  - findings.md
  - progress.md

### Phase 3: Scaffold implementation

- **Status:** complete
- Actions taken:
  - Started a new isolated service scaffold in the otherwise empty workspace.
  - Added NestJS/Fastify runtime and TypeScript/Vitest/ESLint development dependencies.
  - Added protected Prometheus process and low-cardinality HTTP metrics.
  - Implemented tenant credential admission, header-based tenant-spoofing rejection, request IDs, default security headers, and a safe `PERSISTENCE_NOT_READY` payment boundary.
- Files created/modified:
  - package.json
  - pnpm-lock.yaml
  - src/
  - test/
  - README.md
  - TypeScript, ESLint, ignore, and environment configuration files

### Phase 4: Tests and verification

- **Status:** complete
- Actions taken:
  - Resolved package lifecycle, peer-version, Nest module wiring, validation-pipeline, error-shape, and metrics-label issues before rerunning the failing commands.
  - Started the compiled process on `127.0.0.1:3100` with runtime-only test credentials and validated protected metrics, tenant-spoofing rejection, and payment refusal by HTTP.
  - Stopped the temporary process after the checks.

### Phase 5: Delivery review

- **Status:** complete
- Actions taken:
  - Documented the actual scope, target topology, durability invariants, and the PostgreSQL/outbox/reconciliation delivery gates.
  - Recorded the limitation that the bootstrap rate limiter is process-local and cannot be used as a distributed limiter.

### Phase 6: Role-based runtime composition

- **Status:** complete
- Actions taken:
  - Captured the requested all-in-one development and multi-process production model.
  - Preserved the safety rule that task execution cannot be enabled before durable persistence and a lock strategy exist.
  - Mapped all-in-one and isolated runtime modes to the requested service boundaries and default ports.
  - Verified the compiled `manage` process starts without merchant credentials on port 12309 and cannot expose gateway routes.
  - Verified the compiled `gateway` process starts on port 12305 and cannot expose manage routes.

### Phase 7: Operations-console product design

- **Status:** assessment-level design updated; real financial implementation remains gated by data residency/retention and the deferred payout-provider integration
- Actions taken:
  - Began analysis of the supplied visual references and written operating workflows.
  - Read the public `golangpay/1` README and its exposed Go entry/session/dependency files; recorded which product claims are evidenced and which source code is unavailable.
  - Created database, lifecycle-archive, navigation, responsive-layout, and sensitive-operation design documents without introducing financial production code or test data.
  - Recorded confirmed product decisions: CNY only, real-time settlement counting with system-external merchant payment, 90-day complete-order archiving with active-work safety retention, one authorized non-requester approver, 500 TPS per merchant ceiling, phase-two prepayment/write-off, and controlled production test orders.
  - Clarified the settlement boundary: upstream settles to the platform and platform-to-merchant payments occur outside the system. The product now records settlement counts, approvals, external payout evidence, and reconciliation only; no automated bank/代付 transfer is designed.
  - Corrected a terminology conflict: “代付” means an actual merchant-requested payout to a player/recipient, not a merchant settlement payment. Added a three-domain scope baseline and separated it from merchant settlement.
  - Confirmed player-payout funding: the platform advances funds first and the merchant later settles the debt. The scope and data design require an atomic merchant-advance reservation with the payout order.
  - Updated the player-payout design with platform-default and merchant-override credit policies, daily netting, Bank Card/Alipay recipients, configurable rule versions, immutable reversals, UTC storage/UTC+8 presentation, and an explicit no-provider/no-real-payout first-phase gate.

## Error Log (continued)

| Timestamp | Error | Attempt | Resolution |
|-----------|-------|---------|------------|
| 2026-07-22 | GitHub file-read call used `repo_full_name`; the connector required `repository_full_name` | 1 | Read the exposed tool contract and retry using the documented parameter name. |
| 2026-07-22 | golangpay.com section 4.2 route was active but its article body remained the site introduction, so the requested section text/screenshots were unavailable in the rendered page | 1 | Record the evidence gap; inspect public repository files and site-observed resources instead of inventing missing chapter content. |
| 2026-07-22 | Scope-document lexical check matched a valid sentence because its regular expression spanned “玩家代付” and a later “给商户” phrase | 1 | Narrow the check to exact obsolete terms, then rerun the documentation consistency check. |
| 2026-07-22 | GitHub connector rejected a raw Git tree API URL because it only supports contents endpoints | 1 | Used the repository page plus exact-file connector reads; no repository data was invented. |
| 2026-07-22 | Initial planning catch-up command expanded an unset temporary shell variable and tried `/scripts/session-catchup.py` | 1 | Retried with the explicit absolute script path; it completed with no unsynchronised-context report. |
| 2026-07-22 | A single broad documentation patch contained an outdated console-document context and failed to apply | 1 | Read the current matching sections, then split the update into smaller verified patches; no partial change was written by the failed patch. |
| 2026-07-22 | `docker info` could not connect to the configured Colima socket; `psql` and a local PostgreSQL listener were absent | 1 | Recorded the missing real database environment. Do not create financial persistence with memory/mock storage; inspect whether the existing Colima runtime can be started safely. |
| 2026-07-22 | First M2 `pnpm typecheck` exited 2: strict index access and optional principal/`RETURNING` rows were not narrowed | 1 | Added explicit byte/index defaults, a durable principal after the app-ID guard, and an impossible-but-guarded missing `RETURNING` branch; reran the original typecheck and migration command successfully. |
| 2026-07-22 | First Redis change `pnpm typecheck` exited 2 because `ApplicationConfigService` was used in the app factory without importing it | 1 | Added the missing explicit import, then reran the original typecheck/lint/test command. |
| 2026-07-22 | Redis two-replica test returned 500 instead of the required 429 after limit exhaustion | 1 | Read the Fastify limiter source and found its `Error.statusCode` was discarded by the global filter; safely map bounded non-Nest statuses and emit the stable `RATE_LIMIT_EXCEEDED` contract, then rerun the failed test. |
| 2026-07-22 | First console-auth check failed: Nest did not export a `PreconditionRequiredException`, and promisified `scrypt` did not preserve the options overload | 1 | Use a bounded `HttpException` with status 428 and a typed callback-to-Promise wrapper around `crypto.scrypt`; rerun typecheck and migration. |
| 2026-07-22 | Console-auth lint failed because temporary destructuring used intentionally unused `sessionId` variables | 1 | Build the public-principal DTO explicitly and rerun the original typecheck/lint/test command. |
| 2026-07-22 | A broad documentation patch did not match the current plan text | 1 | The patch was atomic and made no changes; reread exact sections and applied smaller, targeted updates. |
| 2026-07-22 | Initial compiled HTTP assertion used `curl --fail-with-body` against the expected 503 execution gate | 1 | Replaced it with explicit status/error-code assertions; the expected `PERSISTENCE_NOT_READY` response is now verified without treating the intended safety gate as a test failure. |
| 2026-07-22 | First M2 compiled-process probes sourced `.env` as shell syntax, used zsh's reserved `status` name, and tried to `require()` a temporary JSON response without a `.json` extension | 3 | Do not source dotenv files as shell programs; let Node load `.env`, use `http_status`, parse the response with `fs.readFileSync`, and rerun the isolated port-13000 probe successfully. |

## Error Log (continued)

| Timestamp | Error | Attempt | Resolution |
|-----------|-------|---------|------------|
| 2026-07-22 | `pnpm test` exited 1: role-specific root modules were selected, but `ApplicationConfigService` still read `APP_MODE=all` and therefore selected port 3000 | 1 | Drive both module composition and port resolution from the same environment mode; rerun the original test command. |
| 2026-07-22 | First full suite after product-price approval failed because rapid audit rows were sorted by equal timestamps plus a non-monotonic UUIDv7 random tail | 1 | Added a database-generated `audit_sequence`, used it for timeline ordering, and added an audit immutability trigger; reran the original full test suite with all tests passing. |
| 2026-07-23 | Merchant-catalog first check failed lint because an imported catalogue-status type was unused | 1 | Removed the unused import without changing runtime behavior, then reran the original typecheck/lint/portal-test command successfully. |
| 2026-07-23 | First fresh-schema migration probe exited 1 because plain Node cannot load the TypeScript `scripts/migrate.ts` module | 1 | Reran the same temporary-database probe with the project's `tsx` runner; all nine migrations and required agent objects were verified, then the uniquely created temporary database was dropped. |
| 2026-07-23 | First MFA-assertion test failed because its verification query ordered `console_session` by a non-existent `created_at` column | 1 | Changed only the inaccurate test query to scope the current user's non-revoked session and order by the existing `expires_at`; reran the original typecheck/lint/MFA integration command successfully. |
| 2026-07-23 | First cold-archive typecheck failed because TypeScript could not infer the self-referenced paginated query result variables | 1 | Declared the live/cold PostgreSQL result shapes explicitly; reran typecheck and lint. |
| 2026-07-23 | Direct `pnpm db:migrate-archive` failed because the current local environment has no configured `ARCHIVE_DATABASE_URL` | 1 | Kept the command fail-closed; the integration test creates a distinct, validated local temporary cold-database URL and runs `migrateArchiveDatabase` against it rather than falling back to the hot database. |
| 2026-07-23 | Initial cold recovery returned the previous local day because PostgreSQL `DATE` was decoded through the application UTC+8 timezone | 1 | Selected `source_day_utc::text` and changed hot-day range/routing expressions to explicit UTC boundaries; reran the original cold-archive integration test. |
| 2026-07-23 | First archive-attempt versioning test failed because a revised cold scan retained the old `LIMIT $3` placeholder after adding an attempt argument | 1 | Corrected the cold query to use `LIMIT $4` and restored the live query to `LIMIT $3`; reran typecheck, lint and the full cold-archive integration test. |
| 2026-07-23 | First explicit local cold-database provisioning probe failed because the shell expanded PostgreSQL's `$1` parameter placeholder | 1 | Escaped the SQL placeholder, retained the local-host and fixed-database-name checks, then created/migrated only `payment_archive_dev` successfully. |
| 2026-07-23 | First supplier-configuration HTTP test returned `400` instead of the expected `201` for a valid strict mapping profile | 1 | The new field-name expression rejected legitimate camelCase canonical fields such as `merchantOrderNo`; widened only the non-initial identifier characters, then reran the original typecheck/lint/supplier integration command successfully. |
| 2026-07-23 | First fresh-schema migration probe did not start because `tsx -e` was evaluated as CommonJS and rejected top-level `await` | 1 | Wrapped the local-only probe in an async entrypoint, then created, migrated, verified and dropped one uniquely generated local database. |
| 2026-07-23 | First product-channel-route static check exited 2 because one audit helper mixed database snake-case rows with public camel-case DTOs | 1 | Added an explicit discriminating branch for the two known shapes; reran the original typecheck/lint command successfully. |
| 2026-07-23 | First product-channel-route list assertion assumed creation order; its second attempt used exact object equality for partial expected objects | 2 | Preserve the documented stable connection-ID ordering in the repository and assert the two expected route records as an order-independent array of object subsets; reran the original typecheck/lint/route integration command successfully. |
| 2026-07-23 | First route-snapshot static check exited 2 because the order integration fixture still called the order repository without its newly required route-selection dependency | 1 | Added the real route-selection repository to the fixture and created published supplier/route data under the same test database; reran the original typecheck/lint/order integration command successfully. |
| 2026-07-23 | First `018_channel_account_versions.sql` migration attempt failed near `values` because that PostgreSQL reserved word was used as a SQL-function parameter name | 1 | Renamed the function parameter to `input_amounts`; the migration transaction rolled back without partial schema state, then the original migration/test path passed. |
| 2026-07-23 | First fresh-schema probe invoked `tsx` directly, but the workspace tool is installed only through pnpm and was not on the shell PATH | 1 | Reran the same local-only probe through `pnpm exec tsx`; it created, migrated, verified and dropped a uniquely named local database. |
| 2026-07-23 | First `pnpm exec vitest run test/runtime-socket.e2e.spec.ts` loaded zero tests because its migration import targeted a non-existent `src/persistence/migrate.js` module | 1 | Reused the project’s existing `scripts/migrate` export, then reran the same E2E command. |
| 2026-07-23 | The first socket-E2E data reset referenced obsolete `channel_account*` table names, then runtime configuration used an undersized metrics token and a legacy object-shaped merchant-key value | 3 | Read the live migrations/config schema; updated only the E2E fixture to use `payment_channel_*`, a valid token and the validated credentials array, then reran the same command. |
| 2026-07-23 | Socket E2E requested `/merchant/withdrawals/destinations`, which the real route map correctly returned as 404 | 1 | Corrected the test to the mounted `/merchant/withdrawals/payout-destinations` contract and reran all TCP tests. |
| 2026-07-23 | Initial Markdown link check had no Node runtime on PATH; after that was corrected it incorrectly treated Vben upstream site-root URLs as project-relative files | 2 | Restored the project Node PATH and narrowed the same read-only checker to this repository’s maintained Markdown, excluding the upstream `frontend/**` documentation site; 18 project Markdown files then passed. |

## Test Results

| Test | Input | Expected | Actual | Status |
|------|-------|----------|--------|--------|
| Workspace discovery | `rg --files ...` | Find an existing app or confirm absence | No app manifest found | Pass |
| Dependency lifecycle | `pnpm install` | Allow only required build script | `esbuild` postinstall completed via workspace allow-list | Pass |
| Peer validation | `pnpm peers check` | No unsupported peer combinations | No peer dependency issues found | Pass |
| Type safety | `pnpm typecheck` | Exit 0 | Exit 0 after root-cause fixes | Pass |
| Lint | `pnpm lint` | Exit 0 | Exit 0 | Pass |
| M0/M1 database integration | `pnpm test` | Lifecycle policy and durable merchant uniqueness use real PostgreSQL | 2 database tests passed | Pass |
| M2 payment-order integration | `pnpm test` | Normal, concurrent idempotency, payload conflict, product authorization, pricing snapshots/immutability/ranges and transaction rollback use real PostgreSQL | 9 payment-order tests passed | Pass |
| Cold payment-order archive | `pnpm typecheck && pnpm lint && pnpm vitest run test/cold-archive.integration.spec.ts` | Real independent cold PostgreSQL copy, UTC cutoff, source/cold hash validation, non-terminal snapshot retention, idempotent validated retry, failure-attempt versioning and validated-attempt recovery | 1 file, 4 tests passed; unique cold database migrated and dropped by test teardown | Pass |
| Redis shared limit | `pnpm vitest run test/redis-rate-limit.integration.spec.ts` | Two API replicas share one Redis budget; third request is `429 RATE_LIMIT_EXCEEDED` | 1 Redis integration test passed | Pass |
| Console authentication and MFA | `pnpm vitest run test/console-auth.integration.spec.ts` | Persistent login, role permissions, token digest storage, logout revocation, non-enumerating failures, legacy MFA refusal, encrypted TOTP enrollment/activation and TOTP login verification use real PostgreSQL | 1 file/5 tests passed | Pass |
| Product pricing approval and recent MFA | `pnpm typecheck && pnpm lint && pnpm vitest run test/manage-product.integration.spec.ts test/console-auth.integration.spec.ts` | Permission denial precedes MFA; missing/expired current-session MFA assertions reject sensitive product/pricing writes; current assertion and independent approval preserve audited behavior | 2 files/6 tests passed | Pass |
| Supplier connection configuration | `pnpm typecheck && pnpm lint && pnpm vitest run test/manage-supplier.integration.spec.ts` | Platform permission before MFA, current-MFA sensitive writes/reviews, strict local-address rejection, credential-reference non-disclosure, immutable versions, self-approval rejection, independent publish and immutable audit use real PostgreSQL | 1 file/1 test passed | Pass |
| Product multi-channel route configuration | `pnpm typecheck && pnpm lint && pnpm vitest run test/manage-channel-route.integration.spec.ts` | Platform permission before MFA, current-MFA direct/account-source writes/reviews, source exclusivity, no self-approval, independent approval, no Vault-reference disclosure and immutable audit use real PostgreSQL | 1 file/2 tests passed | Pass |
| Channel/sub-account configuration | `pnpm typecheck && pnpm lint && pnpm vitest run test/manage-channel.integration.spec.ts` | Fixed/range validation, safe Vault-reference handling, recent MFA, independent account-version publication and database immutability use real PostgreSQL | 1 file/1 test passed | Pass |
| Internal route selection and order snapshots | `pnpm typecheck && pnpm lint && pnpm vitest run test/payment-order.integration.spec.ts` | Active direct/account routes are selected atomically with fee snapshots; merchant scope, account amount eligibility, immutable cost-parameter snapshot and unavailable-route rollback are covered | 1 file/12 tests passed | Pass |
| Audit persistence | `pnpm vitest run test/persistence.integration.spec.ts` | Audit sequence is stable and database rejects update/delete | 1 file/3 tests passed | Pass |
| Merchant/agent portal data scope | `pnpm typecheck && pnpm lint && pnpm vitest run test/console-portal-auth.integration.spec.ts` | Subject-bound sessions, own merchant application/product/live-order reads, agent descendant/merchant-tree reads, cursor pagination, forged scope rejection, cross-tenant non-disclosure, unbound-agent and hierarchy-cycle database rejection | 1 file/2 tests passed | Pass |
| Production Redis gate | Compiled `gateway` runtime with `.env` disabled and no `REDIS_URL` | Production public gateway refuses an in-memory rate limiter | Startup exited nonzero with the required Redis-control-plane error | Pass |
| Clean-schema migration | Fresh uniquely named local PostgreSQL database + `pnpm exec tsx` + `migrateDatabase` | All migrations apply from an empty PostgreSQL database and include validated exclusive direct/account route sources plus selected-account order snapshots | 20 migrations applied; direct source is nullable, both consistency constraints are validated and `payment_order.selected_channel_account_version_id` is present; temporary database dropped | Pass |
| Integration tests | `pnpm test` | Tenant, safety, role-isolation, configuration consistency, account-route selection, M2 persistence/route snapshots, Redis, platform/portal authentication, TOTP MFA, audit and cold archive boundaries pass | 11 files, 41 tests passed | Pass |
| M2 compiled HTTP safety gate | `PORT=13000 node dist/main.js` + authenticated CNY/fen `POST /api/v1/payments` | Valid request reaches the deliberate execution gate; no order is publicly accepted | HTTP `503`, code `PERSISTENCE_NOT_READY`; started process was stopped | Pass |
| Supplier configuration full regression | `pnpm db:migrate && pnpm db:seed-dev && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit --prod && docker compose -f compose.dev.yml config` | Migrations, seed, static checks, hot/cold DB tests, supplier immutable-version/MFA checks, build, audit and development topology pass | 015 applied, 1 dev app seeded without keys, 9 files/35 tests, build passed, no known production vulnerabilities, compose includes cold-db initialization mount | Pass |
| Product route full regression | `pnpm db:migrate && pnpm db:seed-dev && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit --prod && docker compose -f compose.dev.yml config` | Migrations, seed, static checks, hot/cold DB tests, supplier/route immutable-version/MFA checks, build, audit and development topology pass | 016 applied, 1 dev app seeded without keys, 10 files/36 tests, build passed, no known production vulnerabilities, compose includes cold-db initialization mount | Pass |
| Route snapshot full regression | `pnpm db:migrate && pnpm db:seed-dev && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit --prod && docker compose -f compose.dev.yml config` | Migrations, seed, static checks, route-snapshot/no-route-rollback tests, hot/cold DB tests, build, audit and development topology pass | 017 applied, 1 dev app seeded without keys, 10 files/38 tests, build passed, no known production vulnerabilities, compose includes cold-db initialization mount | Pass |
| Channel-account route full regression | `pnpm db:migrate && pnpm db:seed-dev && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit --prod && docker compose -f compose.dev.yml config` | Migration, seed, static checks, validated direct/account route source safety, amount-rule snapshots, full database suite, build, dependency audit and development topology pass | 020 applied, 1 dev app seeded without keys, 11 files/41 tests, build/audit/compose exit 0 | Pass |
| Production build | `pnpm build` | Exit 0 | Exit 0 | Pass |
| Dependency audit | `pnpm audit --prod` | No known production vulnerabilities | No known vulnerabilities found | Pass |
| Compiled HTTP process | `node dist/main.js` plus `curl` | Boundary responses match contracts | Metrics 401/protected scrape; spoof 403; payment 503 | Pass |
| Compiled manage role | `APP_MODE=manage node dist/main.js` plus `curl` | Start without merchant credentials; no gateway route | Port 12309; status 503; payment route 404 | Pass |
| Compiled gateway role | `APP_MODE=gateway node dist/main.js` plus `curl` | Payment boundary present; no manage route | Port 12305; payment 503; manage route 404 | Pass |
| Documentation consistency | Node local-Markdown-link resolver | All edited internal links resolve | 11 Markdown files and local links validated after account-route documentation updates | Pass |
| Vben frontend lint | `pnpm lint` in `frontend/vben-admin` | Official formatter, Oxlint and ESLint all exit 0 | All 1,756 matched files passed after correcting only the 9 new/modified operations files | Pass |
| Vben dependency audit | `pnpm audit --prod --registry=https://registry.npmjs.org` in `frontend/vben-admin` | No known production vulnerabilities | Initially found high `glob@10.4.5`; after a minimal `glob:^10.5.0` workspace override, `No known vulnerabilities found` | Pass |
| Vben type and build | `pnpm --filter @vben/web-antd typecheck && pnpm --filter @vben/web-antd build` | Operations application typechecks and produces a production bundle | `vue-tsc` exit 0; Vite transformed 8,024 modules and produced `apps/web-antd/dist`/`dist.zip` | Pass |
| Vben local proxy | Vite `GET /api/auth/me` compared with manage `GET /api/v1/manage/auth/me` | Proxy preserves actual unauthenticated API contract | Both returned `401 CONSOLE_ACCESS_TOKEN_REQUIRED` with a server request ID; no mock/success envelope | Pass |
| Vben browser smoke | In-app browser at `http://127.0.0.1:5666/` | Operations login page renders without console errors | Chinese operations login form, account/password/optional-MFA controls and Mock-disabled frontend rendered; only pre-existing storage-prefix warning observed | Pass (unauthenticated only) |
| Vben official unit suite | `pnpm test:unit` in `frontend/vben-admin` | Official Vben tests run under their own Vue/happy-dom configuration | 42 files, 370 tests passed; upstream `sortablejs` mock compatibility warning retained, exit 0 | Pass |
| Root development startup | `APP_MODE=manage PORT=12309 pnpm dev` + unauthenticated `GET /api/v1/manage/auth/me` | Local watcher starts a real Nest operations process with decorator DI | After switching dev runner to `node --watch --require ts-node/register`, process listened on 12309 and returned expected `401 CONSOLE_ACCESS_TOKEN_REQUIRED` | Pass |
| Root full regression (2026-07-23) | `pnpm typecheck && pnpm lint && pnpm test && pnpm build` | Type safety, lint, all backend tests and production compilation after browser-discovered frontend repair | Exit 0; 14 files and 77 tests passed; production TypeScript build passed | Pass |
| Vben full regression (2026-07-23) | `pnpm lint && pnpm test:unit && pnpm --filter @vben/web-antd typecheck && pnpm --filter @vben/web-antd build && pnpm test:e2e` | Formatting, official unit suite, operations-app typecheck/build and Playwright suite after browser-discovered repair | Exit 0; 1,756 files formatted, 42 files/370 unit tests passed, Vite built 8,024 modules, and Playwright 2/2 passed. The pre-existing `sortablejs` mock placement warning remains non-fatal. | Pass |
| Authenticated operations browser E2E (2026-07-23) | Real in-app browser against local Vite and isolated manage runtime | MFA login; create product; read active channel/account/published version; submit route draft; logout; independent-MFA approver login; publish route | Product became active, route became `published`, and database verification recorded distinct `e2e_configurator`/`e2e_approver` actors. No request, page-render or submission failure occurred; Vite retained non-functional StorageManager and ResizeObserver-loop development diagnostics for later framework-level review. | Pass |
| Durable test-order registration (2026-07-23) | Isolated local `ORDER_TEST_DATABASE_URL` plus `PaymentRegistrationService` and real PostgreSQL transaction | Create a uniquely identified CNY order through the implemented registration path and verify every durable write | `1050` fen order `created`; merchant fee snapshot `27`, settlement `1023`; one registry row, one `registered` event and one pending `payment.order.registered` Outbox event. | Pass |
| Public payment fail-closed boundary (2026-07-23) | Local `gateway` runtime at `127.0.0.1:12320` plus authenticated `curl POST /api/v1/payments` | Valid HTTP request reaches the production gate without external execution | HTTP `503 PERSISTENCE_NOT_READY`; direct database verification found zero rows for the submitted public merchant order number. | Pass |
| Full backend runtime TCP E2E (2026-07-23) | `pnpm exec vitest run test/runtime-socket.e2e.spec.ts` | Six runtime modes and all implemented functional-module flows operate through real loopback TCP, MFA/permissions and local PostgreSQL; unavailable/execution-closed paths remain fail-closed | 1 file, 3 tests passed. Product/pricing, configurable supplier signatures, channel-account cost/rules, route publish/reject, withdrawal, manual transfer confirmation and refund were persisted and queried after real `fetch` requests. | Pass |
| Backend full regression after TCP E2E (2026-07-23) | `pnpm typecheck && pnpm lint && pnpm test && pnpm build` | Static safety, all backend tests and compilation remain valid after adding durable socket E2E | All commands exited 0; Vitest: 15 files, 80 tests passed. | Pass |
| Frontend full regression and uncached browser E2E (2026-07-23) | Vben lint/unit/typecheck/build/e2e sequence, then direct `pnpm --filter @vben/playground exec playwright test --workers=1` | Frontend remains buildable and browser tests are actually executed rather than accepted from Turbo cache | Lint passed; 42 files/370 unit tests passed; Vite built 8,024 modules; direct Chromium run passed 2/2. Upstream StorageManager and deprecated Vben dependency-callback warnings remain non-fatal. | Pass |

### Phase 34: Vben operations-console first slice

- **Status:** authenticated real-browser E2E is complete against isolated local test identities. The operations console remains deliberately non-financial: it exposes only the implemented configuration/read/review APIs and never presents a fabricated payment, balance, settlement or payout result.
- Actions taken:
  - Cloned the official Vben 5.7 source to `frontend/vben-admin` at the verified fixed commit `28757fb9c8d15fb471e86c647e8a4a568f7a282f`, then used only its `apps/web-antd` adapter for the operations portal.
  - Disabled development and production Nitro Mock; added the development-only same-origin `/api` proxy to the real isolated manage route at `127.0.0.1:12309/api/v1/manage`.
  - Replaced Vben's template response envelope, refresh-token mock and sample-account login with the actual login/logout/current-principal contract. A 401 always clears the browser session; it cannot fabricate a replacement token.
  - Added Zod parsing for every first-slice browser response: principal, product, supplier, channel, account, account version and route version. Frontend permissions only hide or show controls; the API still derives authorization/MFA/reviewer identity from its session.
  - Added responsive operations overview, products, safe channel/account read and product-route submit/review pages. All values are real API data; the overview intentionally has no fake finance statistics, and channel cost inputs are clearly labelled as non-final.
  - Repaired the Vben initial-install build prerequisite by running its official workspace stub command. It generated internal tool entrypoints only; no payment data or external service call occurred.
  - Found and remediated the audit-reported `glob@10.4.5` dependency through a minimal non-breaking Vben workspace override to `^10.5.0`; official audit was rerun against npmjs and passed.
  - Found `tsx watch` cannot emit Nest design metadata needed by constructor injection. Added `ts-node` and changed only the root local development runner; compiled production startup remains unchanged.
  - Real-browser testing found that the operations pages used Ant Design Vue tags without globally registering Ant Design Vue and incorrectly used Element Plus `a-table-column` tags. Registered the existing Ant Design Vue dependency in the existing bootstrap and converted the two tables to Ant Design Vue `columns` plus `bodyCell` slots; no new UI framework or abstraction was introduced.
  - Corrected the three MFA input `maxlength` bindings to numeric Vue props after the real browser exposed the Ant Design Vue runtime warning.
  - Used temporary local `_test` database identities only to complete MFA login, product creation, safe channel/account version viewing, route-draft submission, explicit logout, independent approver login and route publication. Browser-visible data and a direct local database read confirmed the active product and distinct creator/publisher identities.
- Files created/modified:
  - `frontend/vben-admin/apps/web-antd/.env`
  - `frontend/vben-admin/apps/web-antd/.env.development`
  - `frontend/vben-admin/apps/web-antd/.env.production`
  - `frontend/vben-admin/apps/web-antd/vite.config.ts`
  - `frontend/vben-admin/apps/web-antd/src/api/request.ts`
  - `frontend/vben-admin/apps/web-antd/src/api/core/auth.ts`
  - `frontend/vben-admin/apps/web-antd/src/api/core/user.ts`
  - `frontend/vben-admin/apps/web-antd/src/api/payment-platform.ts`
  - `frontend/vben-admin/apps/web-antd/src/store/auth.ts`
  - `frontend/vben-admin/apps/web-antd/src/router/routes/index.ts`
  - `frontend/vben-admin/apps/web-antd/src/router/routes/modules/operations.ts`
  - `frontend/vben-admin/apps/web-antd/src/views/_core/authentication/login.vue`
  - `frontend/vben-admin/apps/web-antd/src/views/operations/`
  - `frontend/vben-admin/pnpm-workspace.yaml`
  - `frontend/vben-admin/pnpm-lock.yaml`
  - `package.json`, `pnpm-lock.yaml`
  - `README.md`, `docs/vben-frontend-integration.md`, `task_plan.md`, `findings.md`, `progress.md`

### Phase 42: Remove independent channel internal-rate configuration

- **Status:** implemented and verified. A channel supply-chain version now stores only supplier cost rate and fixed cost; the profit-rate business rule is derived as merchant operating rate minus supplier cost rate. No new order writes an independent internal-rate snapshot.
- Actions taken:
  - Added `027_remove_channel_internal_rate.sql`. It first replaces the account-version immutability trigger function without the removed field, then drops `payment_channel_account_version.internal_rate_bps`; historical migrations `022` through `024` remain unchanged for checksum integrity.
  - Removed `internalRateBps` from the managed channel-account version request schema, repository records and SQL, audit summaries, public responses, and route-selection snapshots. New route snapshots retain selected account/version, amount eligibility, supplier cost rate and fixed cost only.
  - Preserved immutable historical `payment_order.routing_snapshot` JSON without backfilling or rewriting it. Existing historical JSON may retain its former field, but it is no longer read or written by the current route-selection path.
  - Updated supplier/channel, database, API, architecture, profit/withdrawal and P0 decision documentation. The remaining explicit accounting gap is supplier-cost/fixed-cost rounding and a durable profit ledger; it is not inferred from this configuration deletion.
  - Added integration assertions against the real PostgreSQL schema and API/order snapshots: the removed column is absent, stale `internalRateBps` input is rejected with `400`, account-version responses omit it, and new order snapshots omit `channelInternalRateBps`.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm db:migrate` exited 0 and reported `Applied: 027_remove_channel_internal_rate.sql`.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck` exited 0.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm exec vitest run test/manage-channel.integration.spec.ts test/manage-channel-route.integration.spec.ts test/payment-order.integration.spec.ts` exited 0: 3 files, 19 tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm test` exited 0: 14 files, 77 tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm lint && pnpm build` exited 0.
- Files created/modified:
  - `db/migrations/027_remove_channel_internal_rate.sql`
  - `src/manage-channels/manage-channel.controller.ts`
  - `src/manage-channels/manage-channel.repository.ts`
  - `src/manage-channels/manage-channel.service.ts`
  - `src/payments/payment-route-selection.repository.ts`
  - `test/manage-channel.integration.spec.ts`
  - `test/manage-channel-route.integration.spec.ts`
  - `test/payment-order.integration.spec.ts`
  - `docs/supplier-integration-profile.md`
  - `docs/database-design.md`
  - `docs/service-api-design.md`
  - `docs/merchant-balance-withdrawal-design.md`
  - `docs/p0-decision-record.md`
  - `docs/architecture.md`
  - `task_plan.md`

### Phase 43: Durable full functional-module TCP E2E

- **Status:** implemented and verified. Every currently implemented backend functional module now has real loopback TCP E2E coverage backed by local PostgreSQL; UI work remains limited to the already browser-verified operations console.
- Actions taken:
  - Added `test/runtime-socket.e2e.spec.ts`; it migrates and resets only the validated local `_test` database, starts Nest/Fastify on ephemeral `127.0.0.1` ports and uses real `fetch`, never `app.inject`.
  - Exercised `all`, `gateway`, `manage`, `merchant`, `agent` and `task` runtime compositions, including expected fail-closed health/execution statuses and the 404 isolation of modules not mounted in each role runtime.
  - Exercised platform, merchant and agent login/current-session/MFA enrollment-confirmation-verification/logout/revocation paths over TCP, with server-derived permissions and real encrypted MFA storage.
  - Added one successful write workflow covering product and merchant pricing publication/rejection, versioned supplier profiles/signature configuration publication/rejection, channels/accounts/cost versions publication/rejection, product-route publication/rejection, payout-destination approval, immediate withdrawal, manual transfer confirmation and refund.
  - Queried the same PostgreSQL database after the HTTP requests, asserting durable product, route, transfer and refund rows; no mock, provider dispatch, bank transfer or Telegram network call was added.
- Verification evidence:
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm exec vitest run test/runtime-socket.e2e.spec.ts` exited 0: 1 file, 3 real-TCP tests passed.
  - `/Users/mac/code/mir/sifangtongdao`: `pnpm typecheck && pnpm lint && pnpm test && pnpm build` exited 0: 15 files, 80 backend tests passed.
  - `/Users/mac/code/mir/sifangtongdao/frontend/vben-admin`: frontend lint/unit/typecheck/build sequence exited 0; direct `pnpm --filter @vben/playground exec playwright test --workers=1` ran Chromium and passed 2/2 (not from Turbo cache).
- Files created/modified:
  - `test/runtime-socket.e2e.spec.ts`
  - `task_plan.md`
  - `progress.md`

## Error Log

| Timestamp | Error | Attempt | Resolution |
|-----------|-------|---------|------------|
| 2026-07-22 | `git status` reported no Git repository | 1 | Logged; no destructive Git action taken. |
| 2026-07-22 | `pnpm add -D ...` exited 1 because `esbuild` build scripts were ignored | 1 | Add `esbuild` to the explicit pnpm build allow-list and rerun installation. |
| 2026-07-22 | `pnpm peers check` found TypeScript 7 outside `typescript-eslint` support | 1 | Pin TypeScript to 5.9 and reinstall. |
| 2026-07-22 | Initial pnpm allow-list patch did not match the actual manifest layout | 1 | Inspected the manifest and applied the precise removal of the obsolete field. |
| 2026-07-22 | pnpm 11 ignored `package.json#pnpm.onlyBuiltDependencies` | 1 | Replaced it with `pnpm-workspace.yaml#allowBuilds.esbuild`. |
| 2026-07-22 | `pnpm typecheck` exited 2: Fastify types were unavailable as a direct dependency; Nest's application type does not expose Fastify-specific `addHook` or `getLogger` | 1 | Add `fastify` as a direct runtime dependency, register the hook through the retained adapter instance, and use Nest's `Logger` for bootstrap logging; rerun the same command. |
| 2026-07-22 | `pnpm test` exited 1: `PaymentsModule` could instantiate `MerchantAccessGuard` but not its `MerchantAccessService` dependency | 1 | Export the service together with the guard from `AccessModule`, then rerun the original test command. |
| 2026-07-22 | Rerun of `pnpm test` exited 1 because an unused Nest `ValidationPipe` required `class-validator` | 2 | Remove the redundant global pipe: current request contracts use Zod directly, so retaining both validation systems would add unused runtime behavior. Rerun the original test command. |
| 2026-07-22 | Runtime HTTP check returned a valid 403 code with an incorrect `Internal server error` fallback message | 1 | Use `Request rejected` for 4xx exceptions without an explicit message, add an assertion, then rerun tests and the built-server check. |
| 2026-07-22 | `pnpm typecheck` exited 2 after adding metrics because Fastify declares `routeOptions.url` as optional | 1 | Use a fixed `unmatched` label when absent, preserving low metric-cardinality; rerun the same command. |
| 2026-07-23 | Vben `vue-tsc` initially failed because the template refresh-token function was removed but the request interceptor still imported it, and the generic form submit type was not bound to login fields | 1 | Remove the obsolete import, explicitly disable unsupported refresh tokens, annotate its required unreachable return type, and convert only validated account/password/MFA fields into the exact login DTO; rerun typecheck. |
| 2026-07-23 | First Vben build could not resolve `@vben/vite-config` | 1 | Initial install intentionally skipped lifecycle scripts, so the internal workspace entrypoints did not exist. Run the official `pnpm -r run --if-present stub`, then rerun build successfully. |
| 2026-07-23 | First Vben lint failed on formatting and then 147 fixable ESLint style violations in the new pages | 2 | Apply official format/ESLint fixes only to the nine changed operations files; simplify two template constructs to styles accepted by both formatters; rerun complete lint successfully. |
| 2026-07-23 | Initial Vben audit against `registry.npmmirror.com` had no audit endpoint; npmjs audit then reported high `glob@10.4.5` | 2 | Use npmjs read-only audit endpoint; add the minimal Vben `glob:^10.5.0` override, reinstall with lifecycle scripts still disabled, regenerate stubs and rerun audit/build successfully. |
| 2026-07-23 | Root `APP_MODE=manage PORT=12309 pnpm dev` failed in `PostgresService` because `tsx` does not emit Nest decorator metadata | 1 | Replace only the development runner with Node watch plus `ts-node/register`, which uses the TypeScript compiler metadata; rerun the original command and verify its real 401 session boundary. |
| 2026-07-23 | Root `pnpm test` scanned the nested Vben upstream tests under the backend Vitest configuration, causing browser-environment and Playwright failures | 1 | Constrain the root suite to its pre-existing `test/**/*.spec.ts` directory and run Vben's own `pnpm test:unit` with its official `happy-dom`/Vue configuration. Root 11/41 and Vben 42/370 both passed. |

## 5-Question Reboot Check

| Question | Answer |
|----------|--------|
| Where am I? | Phase 27/M2: PostgreSQL identity, order/Outbox, portal security/scope and non-destructive payment-order cold-archive staging are implemented and verified; public execution remains closed. |
| Where am I going? | Complete M3 channel/callback/notification/reconciliation, then M4 settlement counting; continue M6 with runtime-log archive, active-work split, double-copy deletion, authorized historical queries, scheduler and restore drill before any destructive retention. |
| What's the goal? | A documented, durable multi-merchant payment aggregation platform with a safe all-in-one/dev and role-separated production path. |
| What have I learned? | See findings.md and docs/reference-evidence-golangpay.md. |
| What have I done? | Completed traceable documentation, M0/M1 durable identity/lifecycle migrations, M2 idempotent order-registration tests and real cross-PostgreSQL cold-order copy/validation/recovery tests without exposing real collection or payout execution. |
