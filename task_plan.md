# Task Plan: Multi-merchant payment orchestration server foundation

## Goal

Create a runnable NestJS/Fastify multi-merchant service foundation and a traceable product, frontend, backend, database, architecture, source-directory, operations and delivery-documentation set. Preserve secure request admission, tenant context propagation, API versioning, rate limiting, observability and explicit persistence boundaries; do not implement financial orders before durable storage, compliance and channel gates are satisfied. Support all-in-one development and isolated gateway/manage/merchant/agent/task production roles.

## Current Phase

Phase 35

## Phases

### Phase 1: Requirements and workspace discovery

- [x] Capture the requested multi-merchant, high-concurrency service foundation.
- [x] Identify the empty workspace and the lack of a current application structure.
- [x] Record the financial-system constraint: no durable store means no order or ledger implementation.
- **Status:** complete

### Phase 2: Foundation design

- [x] Define the smallest modular NestJS/Fastify structure and public API boundary.
- [x] Define tenant and request identity invariants without client-trusting authorization.
- [x] Define the persistence contract that blocks payment endpoints until PostgreSQL is introduced.
- **Status:** complete

### Phase 3: Scaffold implementation

- [x] Create the Node/TypeScript workspace and NestJS/Fastify service.
- [x] Implement health, request context, API key admission, versioning, rate limiting, structured logs, and protected metrics.
- [x] Add safe placeholder routes that refuse payment execution until persistence is configured.
- **Status:** complete

### Phase 4: Tests and verification

- [x] Run dependency, type, lint, unit, audit, build, and HTTP integration checks.
- [x] Verify tenant spoofing and payment execution are rejected.
- [x] Record command evidence and resolve failures before rerunning the same validations.
- **Status:** complete

### Phase 5: Delivery

- [x] Review scope, security boundaries, and test evidence.
- [x] Document the PostgreSQL/Outbox work required before payment execution.
- **Status:** complete

### Phase 6: Role-based runtime composition

- [x] Define the process-role map and port resolution rules.
- [x] Compose all-in-one and isolated Nest runtime roots without duplicating business logic.
- [x] Keep task execution disabled until it has a durable single-node/distributed-lock design.
- [x] Add tests proving a non-gateway runtime cannot expose payment endpoints.
- [x] Document local and production runtime commands, then run the full verification suite.
- **Status:** complete

### Phase 7: Operations-console and collection/merchant-settlement design

- [x] Analyse the supplied dashboard, table, order, and supplier-configuration references.
- [x] Define the navigation and role boundaries for operations, merchant, and agent consoles.
- [x] Define page-level fields, filters, actions, and high-risk operation controls for collection and merchant settlement.
- [x] Document the responsive design system and phased implementation order.
- [x] Separate collection, merchant settlement, and player payout in an explicit business-scope baseline.
- **Status:** collection and merchant-settlement design draft complete. Player-payout configuration and controls are defined; real payout remains disabled because no provider is being integrated in the first phase.

### Phase 8: Player-payout domain design

- [x] Confirm the merchant advance-limit/netting model, payout initiators, recipient types, debit/freeze timing, limits, risk controls, and upstream-provider deferral.
- [x] Define the assessment-level independently partitioned `payout_order` schema, state machine, outbox, notification, reconciliation, and archive behavior.
- [x] Define assessment-level player-payout APIs, role permissions, operations pages, merchant pages, and high-risk action controls.
- **Status:** assessment-level design complete; executable channel flow is deferred until a future provider contract is approved. China deployment and retention rules now require implementation verification.

### Phase 9: Reference evidence and documentation baseline

- [x] Verify the publicly accessible material for golangpay/1 and golangpay.com system-info sections 4.2–4.6, recording only evidence that can be retrieved.
- [x] Reconcile the reference terminology with the platform's confirmed collection, merchant-settlement, and player-payout boundaries.
- [x] Produce a requirements-confirmation pack that isolates every P0 decision before implementation.
- **Status:** complete; all supplied product, funds, permissions, deployment and retention rules are recorded.

### Phase 10: Product, frontend, backend, and operations documentation

- [x] Produce a traceable product requirements document with roles, menus, workflows, states, permissions, audit, errors, and acceptance criteria.
- [x] Produce a technical architecture, deployment, source-directory, API-contract, data-model, and reliability design set.
- [x] Produce module-by-module frontend and backend specifications that map to milestones and test evidence.
- **Status:** complete at assessment level; implementation must verify the confirmed China deployment and retention lifecycle.

### Phase 11: Development roadmap and implementation entry gate

- [x] Create a dependency-ordered development backlog, milestone definition of done, risk register, test strategy, and release/rollback plan.
- [x] Confirm all P0 money, authorization, compliance, and upstream-contract rules in one decision record.
- [x] Begin uninterrupted implementation after the decision record was approved and the database migration scope was verified locally.
- **Status:** implementation has started. Real payout is separately deferred until a provider contract is approved.

### Phase 12: M0/M1 persistence and identity implementation

- [x] Inspect and provision the local PostgreSQL-compatible development environment without production credentials.
- [x] Add versioned migrations for the confirmed China data lifecycle, tenant identity, roles, applications and immutable audit baseline.
- [x] Replace development-only credential configuration with durable repository contracts while keeping all financial execution disabled until its transaction/outbox tests exist.
- [x] Run real PostgreSQL migration, authorization and compiled-process checks. Recovery-path testing is deferred to the order-archive milestone because no order data exists yet.
- **Status:** M0/M1 baseline is implemented and verified against isolated local PostgreSQL 17.5. Payment and player-payout execution remain disabled; begin M2 order persistence/outbox.

### Phase 13: M2 payment-order persistence and outbox

- [x] Add the payment-order registry, immutable order-event and transactional-outbox migrations with CNY-fen invariants and UTC time.
- [x] Persist only idempotent payment-order registration with merchant product authorization and immutable fee/settlement snapshots; retain the `PERSISTENCE_NOT_READY` execution boundary until routing and channel contracts exist.
- [x] Add real PostgreSQL concurrent-idempotency, tenant/product authorization, pricing-version and transaction rollback tests.
- [x] Add the 90-day order/runtime-log cold-archive manifest schema without deleting primary evidence.
- [x] Implement and test payment-order cold-archive copy, hash validation, retry and internal recovery reads against a real independent PostgreSQL target, without deleting hot records.
- [ ] Implement active-work split, 7-day verified double-copy cutoff, authorized history routing, runtime-log cold storage, backup/restore drill and automatic task scheduling before enabling destructive retention.
- **Status:** core transaction, product authorization, fee snapshots, Redis shared limiting and non-destructive payment-order cold-archive staging are implemented and verified. Public acceptance, channel routing, callback processing and destructive archive lifecycle remain blocked by later milestones.

### Phase 27: Cold-archive execution hardening

- [x] Create a separate checksummed cold-PostgreSQL migration path and require its URL to differ from the hot database URL.
- [x] Add per-day lease ownership, source/cold count, amount, full-order/status/event digest validation and internal recovery routing only to a validated archive attempt.
- [x] Make failed or expired-lease retries append a fresh immutable archive attempt rather than overwriting a prior snapshot.
- [x] Verify hot/cold migrations from empty databases and full cross-database archive behavior with real local PostgreSQL.
- [ ] Add runtime-log storage, active-work lifecycle, 7-day double-copy deletion, authorized cross-tier list/detail APIs, automated schedule, metrics/alerts and backup/restore drill.
- **Status:** non-destructive payment-order archive staging is verified. The confirmed complete order/runtime-log retention lifecycle is not yet complete and must not be enabled automatically.

### Phase 29: Supplier connection configuration baseline

- [x] Add versioned supplier and supplier-connection configuration records with Vault references only, immutable evidence and profile checksums.
- [x] Add platform-only `channel:read/configure/approve` APIs with a recent-MFA requirement on every write/review action.
- [x] Enforce a strict non-script mapping profile, reject explicit local/private endpoint addresses, prohibit endpoint credentials/query/fragment, and prevent self-approval.
- [x] Add real PostgreSQL HTTP tests for permission ordering, MFA, strict endpoint validation, credential non-disclosure, immutable database evidence, independent approval and audit.
- [x] Add shared runtime DNS resolution that rejects every local/private/reserved answer and returns approved addresses for a future pinned connection; it makes no HTTP request itself.
- [ ] Add a real-provider adapter contract that pins approved addresses and disables redirects, plus provider signature/replay parsing, active query, notification delivery and reconciliation before any outbound connection is enabled. No Sandbox is permitted.
- **Status:** supplier configuration metadata is implemented and verified. It is not a channel executor: no upstream connection, payment acceptance, callback, or routing behavior exists.

### Phase 30: Product multi-channel route configuration baseline

- [x] Add immutable product-to-published-supplier-connection route versions with platform-default or merchant-specific scope, priority and weight.
- [x] Require `channel:*` server permissions, recent MFA, a distinct reviewer, active product/supplier checks and transactionally immutable audit records.
- [x] Verify with real PostgreSQL HTTP tests that one product can retain multiple independently approved routes without exposing Vault references or starting routing.
- [x] Add deterministic selection and immutable order snapshots using a published product route, without any dispatcher or upstream request.
- [ ] Add confirmed cost/profit rules, real-provider dispatch using the shared DNS guard, signature/replay parsing, query, notification delivery and reconciliation before any selected route is used externally. Collection risk remains limited to the configured source-IP rate budget; no Sandbox is permitted.
- **Status:** multi-channel configuration, internal selection and order snapshotting are implemented and verified. No outbound network/payment behavior exists.

### Phase 31: Internal route-selection snapshot baseline

- [x] Resolve active product, published supplier connection and merchant-specific/default route scope inside the same order-registration transaction.
- [x] Select only the lowest-priority candidate group, apply deterministic integer-weight selection, and persist a safe route snapshot in both order and immutable event.
- [x] Verify real PostgreSQL registration, merchant-scoped override and no-route rollback; retain the public payment execution gate.
- [ ] Add confirmed amount/cost eligibility, health/circuit controls, an actual real-provider adapter using the shared DNS guard, signature/replay callback parsing, notification delivery and reconciliation before exposing payment acceptance. No Sandbox is permitted.
- **Status:** internal route selection is verified and non-executing. It is not evidence that a payment has been sent or accepted publicly.

### Phase 32: Channel and sub-account configuration baseline

- [x] Add logical channel, sub-account and append-only account-version structures with Vault references, amount rules and cost parameters.
- [x] Add platform-only list/create/review APIs with recent MFA, same-supplier published-connection checks, independent approval and immutable audit evidence.
- [x] Verify fixed/range validation, credential non-disclosure, self-approval denial, independent publication and direct database mutation rejection using real PostgreSQL HTTP tests.
- [x] Bind published account versions to product routes; enforce fixed/range amount eligibility and snapshot immutable account cost parameters before any future external dispatch.
- [ ] Add configurable risk eligibility and a confirmed cost-rounding/accounting rule before cost/profit values are calculated or exposed.
- **Status:** channel/sub-account configuration is verified and selectable only inside the non-executing order-registration transaction. It remains deliberately non-executable.

### Phase 33: Channel-account route binding and snapshot safety

- [x] Add a versioned route-source migration requiring exactly one source: direct published supplier connection or published channel-account version.
- [x] Validate both new route-source and order-snapshot constraints against all existing rows in a follow-up migration, before treating the invariant as complete.
- [x] Extend platform route APIs with source exclusivity, current-MFA permission checks, independent approval, active-chain validation and immutable audit evidence.
- [x] Resolve merchant scope, account amount eligibility, priority and deterministic weight inside the existing order-registration transaction; persist the selected account version and safe cost metadata in the immutable routing snapshot.
- [x] Verify direct-route compatibility, ambiguous-source rejection, account-route review/immutability and account amount-rule selection using real PostgreSQL HTTP/integration tests.
- [x] Implement the internal verified-paid-callback transaction: provider event/transaction idempotency, eligible-state transition, immutable merchant settlement entry and notification Outbox in one PostgreSQL transaction.
- [x] Apply a dedicated, configurable Redis-shared source-IP request budget to `POST /api/v1/payments`, isolated from general API traffic, and verify it across two API replicas.
- [x] Default collection source-IP parsing to the direct peer; accept forwarding headers only from explicit `TRUSTED_PROXY_CIDRS`, and verify that an untrusted peer cannot rotate its budget by changing `X-Forwarded-For`.
- [ ] Implement approved cost rounding/profit ledger, real-provider adapter dispatch using the shared DNS guard, signature/replay callback parsing, active query, notification delivery and reconciliation before public payment acceptance. Collection risk remains only the configured source-IP rate budget; no Sandbox is permitted.
- **Status:** internal selection and verified-callback settlement are implemented and verified with real PostgreSQL. No upstream HTTP request, public order acceptance, callback HTTP handler, notification delivery or final cost/profit calculation exists.

### Phase 34: Vben operations-console first slice

- [x] Initialize an isolated Vben 5.7 `web-antd` working tree at the verified upstream commit, with development and production mocks disabled.
- [x] Replace template login/response handling with the actual operations authentication contract, server-derived permissions and runtime Zod response parsing.
- [x] Implement responsive operations overview, product, safe channel/account read and product-route draft/review pages against only currently implemented APIs.
- [x] Keep the interface non-financial: no static orders, balances, profit, provider dispatch or false payment/payout result appears anywhere.
- [x] Verify Vben workspace lint, dependency audit, typecheck and production build; validate the local Vite proxy carries the real unauthenticated API rejection unchanged.
- [x] Repair the root local `pnpm dev` toolchain so Nest decorator metadata is emitted through `ts-node`; verify the isolated manage process starts and exposes the real session boundary.
- [x] Add a non-secret browser E2E fixture/flow for the implemented operations pages using dedicated local console-test identities; do not reuse or persist production credentials. Real browser evidence covers MFA login, product creation, channel/account-version read, route draft, logout, independent approver login and publication.
- [ ] Create independent `merchant-web` and `agent-web` Vben applications; do not multiplex user subjects in the operations app.
- **Status:** operations-console first slice is implemented, production-built and verified in a real browser against the isolated local manage runtime. Its scope remains limited to implemented operations configuration/read/review APIs; merchant/agent portals and financial execution pages are not implemented and must not be represented as tested UI functionality.

### Phase 35: Supplier protocol and supply-chain rate configuration

- [x] Replace the legacy supplier mapping profile submission schema with immutable `integrationProfile` v3, separating outbound signing and callback verification.
- [x] Make MD5/HMAC/RSA encoding, case, signature field, canonical/ignored fields, first-valid-event duplicate handling and required supplier acknowledgement explicit, strictly validated configuration; supplier event ordering is not required.
- [x] Configure immutable per-channel-account supplier cost rate/fixed cost and snapshot both during route selection. Merchant operating charges remain in independently approved merchant-product pricing; profit rate derives as merchant operating rate minus supplier cost rate, without a separate internal rate.
- [x] Verify real PostgreSQL submission, approval, immutability and routing snapshots without exposing Vault references.
- [ ] Implement the real Vault-backed signature executor, durable callback receipt/active-query worker, HTTP acknowledgement delivery, provider dispatch and reconciliation after each supplier supplies official contract, production credentials and test vectors. No Sandbox is permitted.
- **Status:** configuration and persistence boundary implemented; duplicate side effects are first-valid-event-wins, without a supplier sequence requirement. Real supplier execution remains closed.

### Phase 36: Immediate merchant withdrawal and manual refund ledger

- [x] Add an atomic merchant withdrawable-balance read model updated by verified collection settlement and manual refund facts.
- [x] Require an independently published, Vault-referenced merchant payout destination before a merchant can create an immediate auto-approved withdrawal.
- [x] Freeze sufficient balance in the same transaction as auto-approval; reject concurrent over-withdrawal and make `withdrawalNo` idempotent.
- [x] Require a platform user with recent MFA to confirm an externally completed manual transfer by reference number.
- [x] Require a platform user with recent MFA to record a manual refund with immutable order evidence and a negative balance entry; cap refund and merchant debit totals independently at the original order amounts.
- [x] Define an internal-only Telegram payout-record contract keyed by Telegram update ID; keep all bot HTTP ingress, credentials and command mapping closed until production Telegram configuration is supplied.
- [ ] Implement accounting-specific supplier-cost rounding and a durable profit ledger using the derived merchant-operating-rate minus supplier-cost-rate rule.
- [ ] Implement Telegram webhook authentication, chat/operator allowlists and deployed command mappings after the real Token/Webhook secret are supplied.
- **Status:** immediate withdrawal, manual confirmation and manual refund are implemented and PostgreSQL integration-tested; no bank/Telegram network call is implemented.

### Phase 43: Full functional-module TCP E2E gate

- [x] Add a durable E2E suite that migrates an isolated local `_test` PostgreSQL database, binds each runtime to an ephemeral loopback TCP port, and uses real `fetch` requests rather than `app.inject`.
- [x] Verify all six deployable modes (`all`, `gateway`, `manage`, `merchant`, `agent`, `task`), health/metrics/access boundaries, expected fail-closed statuses, and unavailable-route isolation.
- [x] Verify all three subject authentication lifecycles over TCP: login, current-session lookup, encrypted TOTP enroll/confirm/verify, logout and revoked-token denial.
- [x] Verify product/pricing, supplier signature-profile configuration, channel/account cost configuration, route review, payout-destination review, withdrawal, manual transfer confirmation and manual refund as successful real HTTP → PostgreSQL workflows; cover both published and rejected configuration-version paths.
- [x] Verify final database state after the TCP workflows: published route, product, finalized transfer and refund records are all durable.
- **Status:** the implemented backend functional modules now have a durable real-TCP E2E suite in addition to their focused PostgreSQL integration tests. The user-facing operations pages were previously verified in a real browser; merchant/agent UI applications and any real provider/bank/Telegram execution remain unimplemented and are not represented as passed UI/external E2E.

### Phase 14: Redis shared rate-limit control plane

- [x] Add a Redis-backed rate-limit configuration with a production gateway/all startup gate.
- [x] Add local-only Redis development infrastructure and avoid silent bypass when Redis is unavailable.
- [x] Verify two independently created API replicas consume one real Redis limit and return the stable 429 error contract.
- **Status:** completed. M2 still does not expose public order acceptance or payment execution.

### Phase 15: Operations-console authentication and product-pricing control

- [x] Add persisted, expiring and revocable console sessions with bearer token digests.
- [x] Add parameterized password verification, subject-type matching and server-derived role permissions.
- [x] Refuse MFA-bound accounts until a real verifier exists; audit login/logout writes.
- [x] Verify successful login, equal credential-failure response, logout revocation and MFA refusal against PostgreSQL.
- [x] Add password-confirmed, encrypted TOTP enrollment/confirmation and enabled-account login verification for all three portals; validate persisted TOTP material constraints.
- [x] Apply server-declared platform permissions to product/merchant-product/fee mutation and read endpoints.
- [x] Implement transactionally audited fee drafts with non-requester publication/rejection and immediate new-order effect.
- [x] Verify permission denial, self-approval denial, publication, rejection and audit history against PostgreSQL HTTP endpoints.
- [x] Add subject-bound merchant and agent portal login/current-subject/logout variants and reject cross-portal token use.
- [x] Add a merchant product catalogue whose tenant predicate derives only from the persisted merchant session.
- [x] Add a merchant application catalogue whose tenant predicate derives only from the persisted merchant session and never returns API-key material.
- [x] Add a merchant live-order catalogue with session-derived tenant predicates, bounded time range and composite cursor pagination.
- [x] Add an agent hierarchy, account/merchant binding and read-only subagent/merchant tree predicates derived only from the persisted agent session.
- [x] Add a read-only agent live-order catalogue with a session-derived tree predicate, bounded time range and composite cursor pagination.
- [x] Add a read-only agent live-order detail and immutable event timeline with a session-derived tree predicate.
- [x] Add agent-scoped, live-only operational collection statistics with an explicit non-financial label.
- [x] Require a recent MFA assertion for product, merchant-product and pricing configuration/review writes; permission checks occur before MFA checks.
- [ ] Add MFA recovery/disable and enforce the existing recent-second-factor assertion on every remaining high-risk write, merchant notification/settlement and historical-order predicates, agent settlement scopes, and IP restrictions before those business-data endpoints open.
- **Status:** platform operations-console authentication/product-pricing approval, three portal login boundaries, merchant application/product/live-order reads, and read-only agent hierarchy/merchant/live-order/detail/statistics scope are completed; broader data-scope authorization remains in progress.

## Key Questions

1. Can a no-database stage truthfully promise zero lost orders? No; payment execution remains disabled.
2. What is the smallest deployable boundary? One stateless API service plus optional workers later, rather than premature microservices.
3. How is merchant identity established? PostgreSQL-backed API-key digests resolve the merchant and internal application ID whenever `DATABASE_URL` is configured. The configured-key fallback remains local-development-only and cannot register an order.

## Decisions Made

| Decision | Rationale |
|----------|-----------|
| NestJS with the Fastify adapter | Matches the selected Node.js stack and supports a stateless high-throughput HTTP boundary. |
| Modular monolith | Keeps current requirements clear and avoids premature distributed transaction complexity. |
| No executable payment endpoint without PostgreSQL | A memory or mocked order store would be unsafe and would falsely imply zero-loss behavior. |
| API key identifies the tenant; no tenant header is trusted | Prevents a client from selecting another merchant merely by changing a request header. |
| Protected Prometheus metrics | Provides low-cardinality HTTP/process telemetry without exposing payment or tenant data as labels. |
| Registry plus local transactional Outbox | Makes the merchant/application/order-number idempotency key, payment-order row and processing intent atomic without introducing distributed transactions. |

## Errors Encountered

| Error | Attempt | Resolution |
|-------|---------|------------|
| Workspace is not a Git repository and has no app files | 1 | Scaffold a new isolated application; preserve the empty workspace. |
| pnpm blocked the `esbuild` install script | 1 | Add an explicit allow-list for `esbuild`, rerun installation, then rerun all verification commands. |
| TypeScript 7 violated the installed ESLint TypeScript plugin's peer range | 1 | Pin TypeScript to the supported 5.9 line before linting. |
| Nest module dependency resolution and redundant validation pipeline failures | 1 each | Export the required access service and remove the unused class-validator-based pipeline; original test command passed after each root-cause correction. |
| Fastify route metadata can be absent in metrics hooks | 1 | Use the fixed `unmatched` label to retain bounded metrics cardinality. |
