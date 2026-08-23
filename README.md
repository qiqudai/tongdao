# Payment orchestration API foundation

This repository is the server-side foundation for a multi-merchant payment aggregation platform. It has a versioned PostgreSQL baseline for tenant identity, RBAC, immutable audit records and China data-lifecycle policy, plus transactional, idempotent payment-order registration (registry, order, immutable event and Outbox). Product authorization, versioned merchant pricing and one published product-channel route are resolved server-side in the same internal PostgreSQL transaction; fee and safe routing snapshots are written into the order and its immutable event. An internally verified collection-success fact has a real PostgreSQL transaction boundary: it changes an eligible order to `paid`, writes immutable callback evidence and merchant settlement-count entry, and creates the durable merchant-notification schedule atomically. The task worker delivers a signed MD5 HTTPS notification with a leased, immutable 53-attempt retry record; its exact boundary is documented in [merchant notification delivery](docs/merchant-notification-delivery.md). It is not a public provider callback endpoint and is reachable only after a future provider-specific signature/replay verifier. The operations console has strict supplier-connection configuration, Vault references only, immutable configuration versions, recent-MFA writes, direct publication (except settlement approval) and transactionally recorded audits. It also supports controlled merchant onboarding: service-generated merchant/App IDs and API/MD5 credentials are separately AES-GCM encrypted; only a super administrator with a recent MFA assertion may reveal or rotate them. A task-internal service copies a complete UTC day older than 90 days into immutable `cold_data` tables in the same controlled PostgreSQL database, validates count/amount/order/status/event hashes, versions failed attempts immutably and supports super-admin-only, recent-MFA, audit-recorded recovery views. The legacy cross-database archive path remains only for migration compatibility. It does **not** delete hot data, dispatch to channels, make any upstream HTTP call, execute payments, or accept public callbacks until the remaining channel, callback, reconciliation and retention gates are implemented.

The current implementation and the production target topology are separated explicitly in [the architecture document](docs/architecture.md).

Product and data-model review documents: [product requirements](docs/product-requirements.md), [business scope](docs/business-scope.md), [database design](docs/database-design.md), [supplier connection configuration](docs/supplier-integration-profile.md), [merchant balance, approval and transfer confirmation](docs/merchant-balance-withdrawal-design.md), [merchant notification delivery](docs/merchant-notification-delivery.md), [Telegram settlement-bot contract](docs/telegram-settlement-bot-contract.md), [console frontend design](docs/console-frontend-design.md), [service/API and source-directory design](docs/service-api-design.md), [development roadmap](docs/development-roadmap.md), [reference evidence and design boundaries](docs/reference-evidence-golangpay.md), and the [P0 product-decision record](docs/p0-decision-record.md).

The executable-front-end adoption contract and current operations-console implementation are in [Vben Admin 5 integration](docs/vben-frontend-integration.md). The first Vben `web-antd` slice is located under `frontend/vben-admin`; it uses only real operations APIs, leaves mock services disabled, and does not render simulated financial outcomes while server capabilities are incomplete.

The supplied reference repository was assessed separately in [golangpay/1 reference analysis](docs/golangpay-1-reference-analysis.md).

## Current API boundary

- `GET /api/v1/health/live`: process liveness.
- `GET /api/v1/health/ready`: reports that payment persistence is not yet configured.
- `GET /api/v1/metrics`: returns Prometheus process and low-cardinality HTTP metrics after `x-metrics-token` verification.
- `GET /api/v1/access/context`: validates the merchant API key and returns the credential-derived tenant identity.
- `POST /api/v1/payments`: validates an integer-`amountFen`, CNY-only, HTTPS-callback request then returns `503 PERSISTENCE_NOT_READY`; it never pretends a payment has been executed.
- Future channel execution policy is failure-closed: a channel timeout or retry attempt returns failure without automatic re-submission. Provider dispatch, provider query and callback integration remain disabled until their real contract and tests are supplied.
- `POST /api/v1/manage/auth/login`, `GET /api/v1/manage/auth/me`, `POST /api/v1/manage/auth/logout`: durable operations-console sessions. Enabled MFA accounts must supply a real TOTP code; every new account is required to bind MFA before it can access business APIs.
- `POST /api/v1/merchant/auth/login` and `/api/v1/agent/auth/login` plus their `me/logout` routes: independently subject-bound portal sessions. A merchant or agent token cannot be used at the operations portal.
- `POST /api/v1/{manage|merchant|agent}/auth/mfa/enroll`, `/mfa/confirm`, and `/mfa/verify`: authenticated password-confirmed TOTP enrollment plus a current-session assertion. The one-time enrollment response includes an `otpauth://` URI for Google Authenticator-compatible clients; only AES-256-GCM ciphertext, IV, tag and encryption-key ID are stored. Enabled accounts must supply `mfaCode` at the next login. Product, merchant-product and pricing write/review routes already require a fresh `/mfa/verify` assertion (default maximum age: 10 minutes); later sensitive routes must opt in to the same server guard.
- `GET /api/v1/merchant/products`: a merchant-only, permission-protected and cursor-paginated view of its own product entitlements and current published fee. The merchant ID comes only from the persisted session; request-supplied merchant selection is rejected.
- `GET /api/v1/merchant/orders` and `GET /api/v1/merchant/orders/{orderId}`: merchant-only live-order list/detail APIs with a bounded UTC time range, filters and composite cursor pagination. They never accept a client-selected merchant ID, return only the calling merchant's immutable order events, and do not modify payment state.
- `POST /api/v1/merchant/orders/test`: creates a real `manual_test` order through the same product/pricing/routing transaction as registration. It requires the merchant's test-order permission, writes an immutable registration event and Outbox record, and never marks the order paid or calls an upstream channel.
- `GET /api/v1/merchant/withdrawals/available-balance`, `GET /api/v1/merchant/withdrawals/payout-destinations`, and `POST /api/v1/merchant/withdrawals`: merchant-only, permission- and recent-MFA-protected settlement-request APIs. Creation atomically reserves sufficient balance and enters `pending_approval`; it never executes a bank transfer.
- `GET /api/v1/agent/subagents`, `/agent/merchants`, `/agent/products`, `/agent/orders`, `/agent/orders/{orderId}`, and `/agent/collection-statistics`: agent-only, permission-protected catalogues. The confirmed one-level policy makes `/subagents` return an empty compatibility list; merchant, product-availability, order, and statistics reads match only merchants directly assigned to the persisted session agent. Clients cannot select another agent. Product availability returns only product identity, state and amount range; agent reads omit merchant fees, platform costs, channel credentials and all write actions; statistics are not a settlement statement.
- `GET/POST /api/v1/manage/products`, `POST /api/v1/manage/merchant-products`, and pricing-version endpoints: platform-only, server-derived `product:*` permission checks. New versions are immutable and directly published after recent MFA validation; older policy-era drafts require explicit `activate` with a reason and are never silently enabled.
- `GET/POST /api/v1/manage/merchants` plus nested application credential endpoints: operations/super administrators may onboard a merchant with only a name, login name and initial password after recent MFA. The service generates IDs and credentials, never includes raw credentials in the onboarding response, and creates a merchant account that must bind MFA. Only a super administrator with `merchant:credential:read`/`merchant:credential:rotate` can use the audited, no-store reveal/rotation APIs; rotation invalidates the old API Key immediately.
- `GET/POST /api/v1/manage/agents`: super administrators and operations users with `agent:read`/`agent:write` can list or create a first-level agent after recent MFA. The service generates the agent number, creates a mandatory-MFA agent administrator, assigns the persistent `agent.owner` direct-scope read role, records the operation in immutable audit data, and does not expose any hierarchy-change endpoint.
- `GET/POST /api/v1/manage/suppliers`, `GET/POST /api/v1/manage/suppliers/{supplierId}/connection-versions`, and historical-draft `activate` endpoint: platform-only `channel:*` configuration metadata. New versions directly publish after a recent MFA assertion. Only `vault://` references are persisted for supplier credentials, API responses/audit summaries exclude them, mapping profiles are strict data (not executable scripts), and this boundary never contacts a supplier. A shared resolver rejects explicit or DNS-resolved local/private/reserved addresses before any future adapter can connect; that adapter must still pin the approved address and disable redirects.
- `GET/POST /api/v1/manage/products/{productId}/channel-routes` and historical-draft `activate` endpoint: platform-only `channel:*` product routing configuration. A route has exactly one immutable source: a published supplier connection (legacy/direct path) **or** a published channel-account version. One product can hold multiple weighted/priority routes, optionally scoped to a merchant; every write requires recent MFA and is directly published after server validation.
- `GET/POST /api/v1/manage/channels`, sub-account, and account-version endpoints: platform-only `channel:*` channel identity and sub-account configuration. A version binds an account to a published supplier connection, a Vault-only credential reference, fixed/range amount rules and cost parameters; it requires recent MFA and direct server publication. During internal order registration, the selector first applies merchant scope, then account amount eligibility, then priority and deterministic weights, and writes the selected account-version ID plus its immutable cost parameters into the routing snapshot. This is selection metadata only: it cannot initiate an upstream request, calculate final provider cost/profit, or accept a public payment.
- `POST /api/v1/manage/merchants/{merchantId}/payout-destinations`, destination publish, `POST /api/v1/manage/settlements/{id}/approve|cancel|confirm-transfer`, and manual-refund endpoints: platform-only `settlement:*` actions with recent MFA. Financial/super-admin approval is required; approved requests may be cancelled only within 12 hours while no external record exists. Manual confirmation requires no voucher or external-reference input and never calls a bank. Telegram has an internal idempotent bookkeeping contract but no webhook or bot token is configured in this repository.

Tenant identity is derived from `x-api-key`. Any `x-merchant-id` request header is rejected, preventing header-based tenant impersonation.

The payment-order registration application service is deliberately not yet exposed through this public route: its real PostgreSQL transaction is covered by integration tests and will be invoked by the channel-routing milestone. This prevents an externally accepted order from becoming permanently stuck before a real routing and callback path exists.

When `REDIS_URL` is configured, the rate limiter uses a shared Redis control plane and never silently bypasses failures. A production `all` or `gateway` runtime refuses to start without it. The collection-domain business risk decision is limited to the dedicated source-IP budget on `POST /api/v1/payments` (`COLLECTION_IP_RATE_LIMIT_MAX` and `COLLECTION_IP_RATE_LIMIT_WINDOW_MS`, defaulting to the general `RATE_LIMIT_*` values); its Redis key is separated from the general API budget. Signature, tenant, amount, currency, state and idempotency validation remain mandatory security/integrity checks. Development/test can omit Redis and use a process-local limiter only for isolated work. Keep the protected metrics route reachable only by the monitoring network even though it also requires its own token.

`TRUSTED_PROXY_CIDRS` is empty by default, so the budget uses the direct peer address. Set it only to the CIDRs/IPs of controlled ingress proxies; Fastify then derives the client IP from their forwarding chain. A blanket “trust all proxies” setting is intentionally unavailable.

## Local run

```bash
cp .env.example .env
pnpm install
pnpm dev
```

## Local PostgreSQL development

Start the local-only PostgreSQL and Redis services, apply migrations, and seed repeatable development identities/configuration from `.env`:

```bash
docker compose -f compose.dev.yml up -d
pnpm db:migrate
pnpm db:seed-dev
pnpm test
```

On a fresh local Docker volume, `db/local-init/01-development-databases.sql` creates the development and isolated test database names used by `.env.example`; it never runs against an existing volume or any production target. `pnpm db:seed-dev` is deliberately restricted to a loopback database ending in `_dev`; it creates/refreshes a root agent, one merchant/app/product entitlement, and explicitly named platform/merchant/agent accounts. Re-running it resets only those named development accounts to MFA-unbound state, revokes their sessions and writes audit events; it never prints API keys or passwords. Configure the separate MFA key ring before completing the first-login MFA flow. By default cold data is in the same controlled PostgreSQL database under the `cold_data` schema. `ARCHIVE_DATABASE_URL` is retained only to run and migrate a legacy cross-database prototype; it may point to the same database but is not the default path. The tracked compose file binds PostgreSQL and Redis only to `127.0.0.1`. Its credentials are explicitly development-only; production secrets belong in a secrets manager. Orders and runtime logs are designed to move from 90-day hot storage to permanent cold storage; no deletion task is enabled.

`APP_MODE=all` is the default local-debug profile. It composes every current backend boundary into one process on port `3000` unless `PORT` is set.

## Console credential-encryption configuration

Merchant API and MD5 signing credentials are recoverable only for the explicit super-admin reveal flow, so they require a dedicated console credential-key ring. Configure it through the deployment secret manager, never through tracked `.env` files:

- `CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON`: JSON object mapping a key ID to one unpadded base64url-encoded 32-byte AES-256-GCM key.
- `CONSOLE_CREDENTIAL_ACTIVE_KEY_ID`: key ID selected for new onboarding and rotations; it must exist in the configured key ring.

This ring is intentionally separate from `CONSOLE_MFA_ENCRYPTION_KEYS_JSON`. Retain old key IDs until every credential encrypted with them has been rotated; deleting a referenced key makes the associated credential unrecoverable and the API fails closed with a `503` error. The application does not accept a plaintext fallback, a hard-coded key, or an unset active key for onboarding/rotation.

## Process roles

| Mode | Default port | Current responsibility |
|---|---:|---|
| `all` | 3000 | Local-only composition of every role. |
| `gateway` | 12305 | Merchant-facing API-key admission and payment gateway boundary. |
| `merchant` | 12306 | Merchant-system boundary. |
| `manage` | 12309 | Operations-platform boundary. |
| `channel` | 12307 | Internal channel-provider boundary. |
| `agent` | 12310 | Agent-system boundary. |
| `task` | 12311 (internal only) | Health/metrics boundary plus internal cold-order copy/validation/recovery service. No money task, scheduler, hot-data deletion or runtime-log archive task runs yet. |

For example, after `pnpm build`, start an isolated gateway process with `APP_MODE=gateway pnpm start`. In production, deploy `gateway`, `manage`, `merchant`, `channel`, and `agent` as independently scalable services. Deploy `task` with one replica only; before financial tasks are enabled it also needs a PostgreSQL advisory lock or equivalent durable leader-election mechanism.

Use the API key defined in `MERCHANT_API_KEYS_JSON`:

```bash
curl -H 'x-api-key: replace-with-a-long-random-development-key' \
  http://127.0.0.1:3000/api/v1/access/context
```

## Before payment execution can be enabled

1. PostgreSQL schema with merchant credentials, payment orders, immutable verified callback and merchant-settlement count entries, and an archive manifest.
2. Unique constraints for merchant order IDs and upstream channel transaction IDs.
3. One transaction for verified callback evidence, payment-order state, merchant-settlement count entry and the corresponding merchant-notification Outbox event.
4. Channel callback signature verification, replay prevention, and channel-specific idempotency.
5. Real supplier callback ingress, active channel querying, reconciliation, and production provider contract acceptance. The internal merchant-notification worker already has its own durable schedule/attempt evidence but cannot make a provider callback trustworthy.

Player/recipient payout (代付) is a separate actual-outflow domain. Its credit, recipient, freeze/debit, risk, accounting and daily-netting rules are documented in the [business scope](docs/business-scope.md), but real payout remains disabled: merchant payout is off by default, no upstream payout provider is integrated in the first phase, and data-residency/retention policy is still required before production financial execution.

The API and workers may scale horizontally only after these durable invariants exist.
