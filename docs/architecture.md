# Multi-merchant payment orchestration architecture

## Status of this repository

> Current callback trust policy supersedes older signature-based wording below: agent callbacks are accepted only from the precise IP addresses stored on an enabled immutable connection version. New agent entities and connection versions are closed by default; only a recent-MFA super administrator or operations user can enable them. The public callback endpoint persists the source IP and relies on order/amount/currency plus event/transaction uniqueness for integrity and re-entry prevention. Merchant `pay` and `query` remain failure-closed until real agent order dispatch is implemented; the merchant portal's separate `manual_test` registration path creates a real `created` order but no payment URL or completed order is fabricated.

The currently runnable process is the API admission layer plus a minimal PostgreSQL baseline. When `DATABASE_URL` is configured, it authenticates a merchant from the SHA-256 digest of the supplied API key and durable `merchant`/`merchant_app` records; it also has versioned tables for RBAC, immutable audit records and the China data-lifecycle policy. M2 adds a local transaction that writes the global order registry, partitioned payment-order row, immutable order event and Outbox event together; it is not public until routing exists. The process derives tenant context from credentials, assigns request IDs, emits protected Prometheus process/HTTP metrics, applies the configured Redis-shared or isolated-local rate limit, and rejects all payment execution with `503 PERSISTENCE_NOT_READY`.

It has durable platform, merchant and agent portal password/session/RBAC foundations. Portal endpoints bind login to their server-selected subject type, and a merchant/agent token is rejected at the operations portal. All three portals now support password-confirmed TOTP enrollment and confirmation; the seed is AES-256-GCM encrypted using a runtime keyring, and only ciphertext/IV/tag/key ID are persisted. An enabled account must send its six-digit TOTP at login; enrollment, activation and login remain audited. A verified TOTP records a session-local `mfa_verified_at` assertion. Login reads the global policy for password-expiry reminders and unlimited-or-bounded concurrent sessions, then returns a notice if the source IP differs from a prior session; the frontend displays these notices without trusting them for authorization. Super administrators and operations users can, after a recent MFA assertion and with an auditable reason, reset an active account's MFA material so it must bind again; this is a reset, not a weaker MFA-disable path. Product creation, merchant-product enablement, pricing submission and pricing approval/rejection now require a valid platform permission **and** a recent assertion (default 10 minutes); permission checks run first so an unauthorized caller cannot probe MFA state. Applying the same guard to every future sensitive write remains a release gate. Merchant login carries the `merchant_id` resolved from `console_user`; the implemented merchant application, product and live-order catalogues derive that ID from the session and reject client-supplied merchant selection. The order catalogue is read-only, limits one request to a 31-day UTC window, uses a `(created_at, id)` cursor and reads only rows whose registry tier is `live`; it does not make cold-store data appear as hot data. Agent login carries an `agent_id` resolved from the same persistent account. The confirmed one-level rule is first enforced for new agent/parent writes and then validated across the full table by migrations 041/042; if legacy child rows exist, the migration stops for an explicitly approved data remediation rather than changing ownership. Agent merchant/order/statistics queries match only direct `merchant.agent_id = session.agentId`; the legacy subordinate endpoint returns an empty compatibility list. Agent order list/detail results include only scoped merchant/order fields and immutable status events; their statistics are explicitly labelled as live operational aggregates rather than settlement facts. All agent reads omit merchant fees, platform costs, channel details and writes, while a non-direct order uses the same not-found contract as a missing order. Other merchant and agent business-data APIs remain closed until each query has an equivalent tenant predicate. It also has platform-only supplier, channel, sub-account and product-route configuration: a route selects exactly one published source (direct supplier connection or published account version), and the internal registration transaction applies merchant scope, account amount eligibility, priority and deterministic weight before snapshotting safe IDs and cost parameters. Merchant operating pricing is independently versioned; profit rate derives from that operating rate minus the channel cost rate, without a separately configured internal rate. A strict immutable supplier profile v3 separately records request signing and callback verification algorithms/fields, MD5 encoding/case, ignored fields, first-event duplicate handling and supplier acknowledgement. This remains non-executing: it makes no DNS query or upstream HTTP call and does not calculate provider cost/profit. The task boundary has a lease-protected same-database `cold_data` service: it copies a complete UTC day, validates count/amount/order/status/event hashes, is retry-idempotent, and exposes a super-admin-only recent-MFA audited recovery read. It deliberately does not yet delete hot rows, switch the registry to `archive`, schedule archive deletion, or archive runtime logs. It also has a merchant-notification worker: an internally verified paid fact atomically creates a durable schedule, and the worker performs leased HTTPS MD5 delivery with immutable automatic/manual attempt evidence and the confirmed 53-attempt retry policy. There is still no public order acceptance or provider signature/replay callback handler, so it must not be used to accept real payment requests.

The rate limiter uses Redis when `REDIS_URL` is configured, with `skipOnError=false`; two replicas therefore consume one shared budget and a Redis failure is never converted into unlimited traffic. `POST /api/v1/payments` is assigned a distinct source-IP group with `COLLECTION_IP_RATE_LIMIT_*`, so general API traffic cannot consume its only collection risk-control budget. Its source is the direct peer by default: `TRUSTED_PROXY_CIDRS` is empty unless deployment explicitly lists only controlled ingress CIDRs/IPs. Only then does Fastify use that trusted forwarding chain; a request coming directly from any other peer cannot select its budget by spoofing `X-Forwarded-For`. A production `all` or `gateway` runtime refuses to boot without Redis. The process-local limiter is retained only for isolated development/test without a Redis URL. The metrics endpoint has a separate constant-time-checked token, but deployment must also restrict it to the monitoring network.

## Target deployment topology

```mermaid
flowchart LR
  Merchant["Merchant / Agent / Admin"] --> Edge["WAF + TLS ingress + load balancer"]
  Edge --> API1["Fastify API replica"]
  Edge --> API2["Fastify API replica"]
  API1 --> PG[("PostgreSQL primary")]
  API2 --> PG
  PG --> Replica[("Read replica / backup")]
  PG --> ColdData[("cold_data schema (permanent cold data)")]
  PG --> Outbox["Transactional outbox"]
  Outbox --> Queue[("Redis / BullMQ")]
  Queue --> Dispatcher["Channel dispatch workers"]
  Queue --> Notify["Merchant notification workers"]
  Dispatcher --> Channels["Upstream payment adapters"]
  Channels --> Callback["Signed channel callbacks"]
  Callback --> API1
  Callback --> API2
  PG --> Reconcile["Reconciliation workers"]
  Reconcile --> Channels
  API1 --> Observability["Logs, metrics, traces, alerts"]
  API2 --> Observability
  Dispatcher --> Observability
  Notify --> Observability
```

Every API and worker replica is stateless. Horizontal scaling is performed by adding replicas behind the ingress; only PostgreSQL owns financial truth.

## Player-payout execution gate

Player payout is a separate platform-advance domain. The current product design permits configured merchant credits, recipient management, audit, risk-policy evaluation and daily netting, but merchant payout is disabled by default and the first phase has no upstream payout adapter. Therefore no deployed process may claim, simulate, or emit a successful real payout.

Real payout becomes deployable only when all four gates hold: the merchant-specific permission is enabled; an effective credit/risk-policy version passes; an approved upstream adapter satisfies idempotency, signature, callback, active-query, terminal-state and reconciliation requirements; and the data-residency/retention policy is approved. A failure at any gate rejects the request before an upstream call. Policy changes apply to new requests and all accepted orders retain their policy/recipient/credit snapshot for audit.

## Source and process map

The Java-style names are represented as module boundaries in this Node.js monorepo. `gateway` is the canonical spelling for the supplied `golangpay-getway` name; the supplied `golangpay-pay` port (`12305`) maps to the same gateway runtime.

| Requested boundary | Current Node boundary | Deployment behavior |
|---|---|---|
| `golangpay-core` | `src/core` | Shared configuration, future transport-neutral API contracts, domain types, and common utilities. Never a public process by itself. |
| `golangpay-z-api-base` | Reserved under `src/core/api` | Stable external DTO/signature contracts; add only when the signed merchant API is defined. |
| `golangpay-service` | `src/service` | Reusable business orchestration services. It is imported by API roles and workers, never exposed directly. |
| `golangpay-manage` | `src/manage` | Operations API role, default port `12309`. |
| `golangpay-merchant` | `src/merchant` | Merchant-system API role, default port `12306`. |
| `golangpay-agent` | `src/agent` | Agent-system API role, default port `12310`. |
| `golangpay-gateway` / `golangpay-pay` | `src/gateway` | Public merchant payment API role, default port `12305`. |
| `golangpay-task` | `src/task` | Internal reconciliation/settlement role, health port `12311`; its only implemented task-domain capability is a non-HTTP, lease-protected cold-order copy/validation/recovery service. Schedulers, deletion and financial tasks remain disabled. |
| Runtime composition | `src/runtime` | Selects the root Nest module from `APP_MODE`. |

`APP_MODE=all` loads every current boundary into one process for debugging. `APP_MODE=gateway`, `manage`, `merchant`, `agent`, and `task` load only their platform services plus their own boundary; a `manage` process therefore cannot expose the public `/payments` endpoint.

The present manage, merchant, agent, and task status routes deliberately return `503` rather than placeholder data. Their real interfaces require persistent authorization, tenant data, audit trails, and financial state.

## Non-negotiable payment invariants

1. Merchant identity is resolved from verified credentials, never from a client-supplied merchant ID.
2. A payment creation request carries a merchant-scoped idempotency key. PostgreSQL enforces a unique `(merchant_id, merchant_order_no)` constraint.
3. One database transaction writes the payment order, immutable ledger entries, account-balance result, and outbox event. No queue publication is allowed to stand in for this transaction.
4. Channel callback verification checks the provider signature, timestamp/replay window, channel account, amount, currency, and provider transaction ID before changing order state.
5. Callback processing is idempotent through unique provider-event and provider-transaction constraints; repeated notifications return the already-decided result.
6. Merchant notifications are written to the outbox before delivery, retried asynchronously with exponential backoff, and retain the delivery outcome and request/response audit record.
7. A future channel execution timeout is a `failed` result: the caller receives failure and the system performs no automatic retry. `unknown` is reserved for an explicitly received provider ambiguity; active query/reconciliation remains closed until the provider contract is supplied.
8. Balance changes are append-only ledger facts. A cached balance is derived or atomically updated in the same transaction; it is not the sole source of truth.
9. Risk rules, channel routing, merchant-settlement accounting, player-payout credit, recipient and action controls are versioned configuration with an audit trail. Configuration changes require server-side authorization and recent MFA, then take effect immediately for new requests; only merchant settlement applications retain a separate approver. Historical facts retain their snapshot. Merchant settlement accounting and player payout must not share an execution path.
10. Every financial state change has a correlation ID, actor, tenant, source event, timestamp, and immutable audit record.

## Request and payment flow after the persistence phase

1. The gateway authenticates the API key, derives `merchantId`, validates a signed request and idempotency key, applies tenant/channel rate limits, then emits a request ID.
2. The order service performs the idempotency lookup and, in one PostgreSQL transaction, either returns the existing order or creates the order plus its outbox event.
3. A dispatcher worker claims the outbox event, selects an active channel according to versioned routing/risk rules, and sends the upstream request with a channel idempotency reference.
4. A signed callback or active query produces an immutable channel event. A transaction atomically moves the order state, records the ledger effect where applicable, and writes merchant-notification work to the outbox.
5. The notification worker delivers the merchant callback. It never changes payment truth based only on HTTP callback delivery success.
6. Reconciliation workers compare provider statements, local channel events, ledger facts, and unsettled/unknown orders; discrepancies open auditable compensation workflows rather than silently modifying balances.

## Failure and scale behavior

- API replicas can be restarted or scaled without losing accepted work because acceptance occurs only after the PostgreSQL transaction commits.
- Workers are at-least-once. Therefore all worker handlers must be idempotent and database constraints remain the final duplicate barrier.
- Redis/BullMQ improves decoupling and retry throughput; it is not a financial ledger and cannot establish zero-loss by itself.
- If PostgreSQL is unavailable, payment creation fails closed. The future channel execution boundary will return `failed` on timeout or retry exhaustion without automatic retry; no provider dispatch is enabled until the provider contract and tests are supplied.
- If queue publication fails after commit, the outbox poller retries from PostgreSQL. If a worker crashes after an upstream call, its idempotency reference plus active query prevents blind re-submission.
- No honest design can promise literal zero latency. Capacity must be established with repeatable load tests against the actual schema, indexes, upstream adapter behavior, payload sizes, regions, and hardware.
- `task` must run with one replica until PostgreSQL advisory locking or a durable leader-election design is verified. A scheduler flag or deployment count by itself is not an anti-duplicate settlement guarantee.

## Security boundaries

- Keep API, admin, agent, merchant, worker, and channel-adapter privileges separate. Enforce authorization on the server for every action; a UI is never trusted.
- Console session tokens are random bearer values stored only as SHA-256 digests. Password verification uses parameterized scrypt, permissions derive from persistent role mappings, and enabled TOTP accounts receive no session without a valid six-digit verifier code. TOTP keyring material is deployment-secret input, not database data; recovery/disable and high-risk recent-verification assertions remain release gates.
- Store API-key and channel secrets as non-reversible hashes or in a secrets manager, rotate them, and redact them from logs.
- Terminate TLS at a controlled ingress. Configure trusted proxy addresses explicitly before trusting forwarded IP headers.
- Apply tenant, credential, route, and channel-aware rate limits; use WAF/DDOS controls at the edge.
- Encrypt sensitive bank/account data at rest, redact PII in logs, and apply the confirmed China deployment policy: orders and runtime logs move from 90-day hot storage to permanent cold storage; identity, recipient ciphertext, financial, settlement, configuration and audit data remain permanently retained.
- Treat callback URLs and upstream endpoints as SSRF-sensitive configuration: allow-list schemes/hosts, resolve safely, and block private/link-local address ranges.

## Delivery gates before enabling payments

1. PostgreSQL migrations, tenant model, order/ledger/outbox schema, indexes, and backup/restore drill.
2. Redis/BullMQ topology, outbox publisher, idempotent workers, dead-letter visibility, and retry policies.
3. Provider adapter contract tests with signature verification, timeout, duplicate callback, malformed callback, and active-query scenarios.
4. Order, ledger, balance, settlement, and reconciliation integration tests against a real PostgreSQL instance.
5. Load, failover, and chaos tests: API replica loss, worker crash after upstream submission, Redis failover, PostgreSQL failover, duplicate callbacks, delayed callbacks, policy-version changes during traffic, and payout-credit reservation contention.
6. Production monitoring and alerts for error rate, queue lag, outbox age, callback verification failures, unknown orders, reconciliation differences, and balance/ledger invariants.
7. Security review and operator runbooks for key rotation, channel suspension, reconciliation exception handling, emergency rollback, audit export, data retention, and cryptographic erasure/archive recovery.
8. Implemented-and-tested China retention staging for payment orders: the same controlled PostgreSQL instance's immutable `cold_data` schema, 90-day UTC cutoff, copy/validation/retry/recovery tests, a super-admin recent-MFA recovery read and no source deletion. Before release, extend the same controlled lifecycle to runtime logs, add authorized cross-tier history search, backup/restore and operational scheduling, then prove the 7-day double-copy and deletion/recovery gates.
