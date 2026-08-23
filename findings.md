# Findings & Decisions

## Requirements

- Build the service-side framework first for a multi-merchant payment aggregation platform.
- The platform must expose one controlled merchant-facing API and later route to upstream payment providers.
- Priorities are high performance, horizontal scale, and durable payment processing.
- The user requested the database and frontend **design** first; executable migrations remain deferred until financial-domain and compliance rules are confirmed.
- The runtime must support an all-in-one development profile and isolated gateway, manage, merchant, agent, and task process roles for production deployment.
- The operations-console design must use the supplied dense management-table references while improving safety for money, channel credentials, and manual order repair.

## Research Findings

- NestJS supports the Fastify HTTP adapter and can later separate HTTP and worker processes without changing core module boundaries.
- BullMQ workers and queues can scale across processes, but queue retries require idempotent handlers and cannot replace a transaction ledger.
- Payment processing cannot offer zero lost orders without durable transactional persistence, unique identifiers, and an outbox/reconciliation design.
- The current disk workspace is empty apart from planning documents. A pre-existing code graph refers to files that no longer exist, so it must not guide implementation.
- The publicly accessible `golangpay/1` repository exposes a README, startup/session files, and dependency metadata. Its startup code references packages not present in the repository; no public schema, migration, payment state machine, or full UI source was available for verification.
- The public golangpay.com sidebar visibly lists system-experience sections 4.2 系统登录, 4.3 支付体验, 4.4 代付体验, 4.5 初始设置, and 4.6 接口插件安装. In this browser session, selecting 4.2 correctly marks that route active but the article body remains the site introduction, so the desired chapter text/screenshots are not yet verified evidence.
- The publicly rendered introduction states that the reference product presents Go, Vue, and Beego as its stack and describes operations, agent, merchant, payment, settlement, and reconciliation systems. This is reference-product positioning only, not an architecture to copy into the Node.js target.
- The reference repository's public README is a rich feature narrative: merchant onboarding/apps/products and routed channels; payment-order real-time statistics and manual repair; supplier parameter mappings for submit/query/callback; channel amount rules and recycle bin; TG bot/group/message operations; merchant dashboard/checkout; and a prepayment-history example. Treat these as functional inspirations, not as verified implementation quality or security behavior.
- Public `main.go` starts a Beego application, initializes session and logs, and imports `merchant/models`, `merchant/routers`, `merchant/sys`, and `merchant/utils`; the imported implementation directories are not publicly retrievable from the repository root material inspected so far. Public `go.mod` declares Beego, MySQL, JWT, Google Authenticator, XLSX, and captcha dependencies. This does not provide a usable database schema, order state machine, or production security design.
- Browser-visible section 4.3 states that payment experience covers upstream payment-channel configuration, agent/merchant rate settings, and merchant-initiated payment; its visible configuration path is “运营平台 > 支付配置 > 支付通道 > 新增支付通道”, illustrated with a WeChat official scan-payment example. Browser-visible section 4.4 only states the parallel scope for payout channels, rates, and merchant-initiated payouts; it exposes no detailed process, contract, or state model.
- Browser-visible section 4.5 requires changing the supplied administrator default password immediately after deployment, then configuring payment channels and using the merchant-side integration/channel-test entry. Browser-visible section 4.6 describes an interface-store model: acquire or customize an interface, import the dynamic interface from “支付配置-接口类型”, then configure and test it. The published text does not explain signing, sandbox isolation, approval, rollback, or runtime safety; those must be designed rather than copied.
- Visual reference inspection confirms a login form with username, password, and Google-authenticator code; a dense channel-pool list with a “配置通道” action; and a dynamic channel-parameter dialog. The reference dialog visibly places channel credentials/parameter JSON in an editable screen, which is unsafe for the target: the replacement design must use secret references, masked values, role-scoped reveal, MFA for sensitive changes, versioned publication, and immutable audit rather than exposing raw credentials.

## Technical Decisions

| Decision | Rationale |
|----------|-----------|
| Stateless Fastify API process | Allows horizontal API scaling through a load balancer. |
| Vben 5.7 `web-antd` in an isolated frontend working tree | Provides the responsive operations-console shell while preserving independent browser bundles, login boundaries and deployment for manage, merchant and agent portals. |
| Runtime-validated frontend DTOs | Browser responses are untrusted input too; the first operations API client parses every implemented response with Zod before rendering it. |
| Disable Vben Mock and use a same-origin `/api` proxy | Prevents template success envelopes or static financial data from masking the real NestJS error contract. |
| `ts-node` rather than `tsx` for Nest local watch startup | Nest constructor injection depends on decorator metadata; `tsx` does not emit it, whereas TypeScript via `ts-node` does. |
| Request-scoped tenant context from validated API credentials | Stops client-controlled tenant headers from becoming authorization decisions. |
| Explicit `PERSISTENCE_NOT_READY` response for payment routes | Makes the current limitation observable instead of returning a fake accepted order. |
| PostgreSQL, outbox, idempotency, and reconciliation deferred | Required before any real payment or balance state is enabled. |
| Reject client-supplied tenant selection headers | Tenant identity is derived exclusively from the authenticated API key. |
| Disable proxy-trust by default | Prevent a client from selecting a rate-limit IP via forwarded headers; an ingress deployment must opt in only when it overwrites those headers. |
| Zod owns request contract validation in this foundation | Avoid Nest's `ValidationPipe` and the unused `class-validator` dependency until class-based DTOs are deliberately introduced. |
| Protected Prometheus registry | Emit process and low-cardinality HTTP metrics without tenant, order, API-key, or raw-URL labels. |
| Role-composed modular monolith | Preserve one source tree and service-layer boundary while selecting process-visible modules by `APP_MODE`. |
| System-external merchant settlement | Upstream settles to the platform and the platform pays merchants outside this system; the application only creates immutable settlement-count entries, approves settlement statements, records external payment evidence, and reconciles it. This restriction applies to merchant settlement only. |
| Player payout is separate | `代付` means a merchant-requested actual payout to a player/recipient through an upstream payout channel, not merchant settlement. |
| Player payout funding | The platform advances funds to the player/recipient first, then settles the resulting merchant debt. Platform defaults plus merchant-specific credit-limit overrides, daily netting, Bank Card/Alipay recipients and immutable reversals are confirmed. No upstream payout provider is integrated in the first phase, so real execution remains disabled. |
| Player-payout configuration | Platform defaults and merchant-specific overrides control advance limits. Merchant payout is disabled by default, and all risk/limit controls are configurable and take effect for newly created requests after publication. |
| Player-payout scope | Recipient types are bank card and Alipay. The first phase does not integrate an upstream payout provider, so real payouts remain disabled until a compliant provider is onboarded. |
| Settlement and time | Collection settlement and merchant debt are netted daily by default and the schedule is configurable. Database timestamps use UTC; all consoles default to UTC+8 display and business-day calculation. |
| Dynamic interface control | Dynamic interface import is restricted to platform administrators by default; no other roles receive the permission. |
| Deployment and retention | Production data is deployed in China. Orders and runtime logs remain hot for 90 days, then move to permanent cold storage; identity, recipient ciphertext, financial, settlement, configuration and audit data remain permanently retained. UTC is the database storage standard and consoles use UTC+8. |
| M0/M1 environment discovery | Initial inspection found Docker CLI installed but the Colima socket stopped, no local PostgreSQL listener/client, and no PostgreSQL driver/migration tooling. The existing Colima runtime was then started safely; the project now uses `pg`, a versioned SQL runner and isolated local PostgreSQL test databases. Real persistence is never replaced by an in-memory financial store. |
| Local development PostgreSQL | Started the existing Colima Docker runtime and created the isolated local-only `sifangtongdao-postgres-dev` PostgreSQL 17.5 container bound to `127.0.0.1:5432`, with its own named volume and an empty `payment_dev` database. `pg_isready` and `SELECT server_version, TimeZone` succeeded; the database reports `17.5|UTC`. |
| Persistence implementation boundary | The TypeScript project uses the minimal `pg` driver plus a versioned SQL migration runner rather than an ORM or an in-memory data layer. M0/M1 migrations cover durable identity/RBAC/audit/lifecycle policy; M2 adds a registry + partitioned payment order + immutable event + Outbox local transaction. Every migration is exercised against local PostgreSQL 17.5. |
| Product pricing invariant | A caller supplies only a product code and amount; the server resolves merchant entitlement and the latest effective published pricing version inside the registration transaction. Published pricing is append-only, fee arithmetic uses integer basis points with an explicit rounding mode, and every accepted order stores the selected fee/settlement snapshot. |
| Distributed rate-limit invariant | When Redis is configured, two API replicas use one external rate-limit namespace; Redis failures are not skipped. Production gateway/all startup rejects a missing `REDIS_URL`; local process memory is only an isolated development/test fallback. |
| Console authentication invariant | Console sessions are random bearer tokens stored only as SHA-256 digests with expiry/revocation. Password verification uses fixed scrypt parameters; login subject type is matched server-side; persistent permissions are derived from roles; MFA-bound accounts receive no session until MFA verification is real. |
| Product pricing approval invariant | A platform user may create a merchant-price draft only with `product:configure`; publication/rejection requires `product:approve`, a platform subject, a mandatory reason and a different user. Product, entitlement, draft and review audit records are written within the same PostgreSQL transaction; release applies immediately to new orders only. |

## Issues Encountered

| Issue | Resolution |
|-------|------------|
| Current directory has no package manifest or Git repository | Treat it as a new scaffold; do not overwrite unrelated application code. |
| User requested zero lost orders while deferring persistence | Restrict scope to non-financial framework paths and document the hard blocker. |
| pnpm ignored `esbuild` build scripts | Use pnpm's package-level build-script allow-list, then reinstall and verify the executable is available. |
| `package.json#pnpm.onlyBuiltDependencies` was ignored by pnpm 11 | Move the precise allow-list to `pnpm-workspace.yaml` as `allowBuilds.esbuild: true`. |
| A Fastify route pattern can be unavailable in response hooks | Record `unmatched` instead of a raw request URL, keeping metric label cardinality bounded. |

## Resources

- NestJS Fastify: https://docs.nestjs.com/techniques/performance
- NestJS queues: https://docs.nestjs.com/techniques/queues
- BullMQ idempotency: https://docs.bullmq.io/patterns/idempotent-jobs
