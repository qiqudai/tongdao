# 服务、API 与源码目录设计（评审级）

## 1. 现有实现与目标目录

当前可运行代码位于 `src/`，已实现 NestJS/Fastify 的接入、健康检查、运行角色、访问控制、指标、版本化 PostgreSQL 身份/RBAC/审计/生命周期基线，以及 `PERSISTENCE_NOT_READY` 支付保护边界。数据库已配置时，商户 API Key 按 SHA-256 摘要查询，原始密钥不入库。M2 已实现内部订单注册事务：全局幂等索引、商户产品授权、已发布费率和路由版本选择、分区订单行、不可变事件和 Outbox 一起提交；订单保存完整费率及安全路由快照。`PaymentCallbackSettlementService` 由公网代理回调入口调用：入口只信任已启用代理连接的精确固定源 IP，再解析 v4 映射并以事件号/交易号去重；结算仍在同一 PostgreSQL 事务写入回调证据、来源 IP、订单 `paid` 状态、不可变商户应结算分录和通知 Outbox。商户 `pay/query` 在真实代理下单派发尚未实施前保持失败关闭，不会伪造支付链接或订单成功。已实现的商户通知工作者只消费内部已验证的 `paid` 事实，使用 HTTPS/MD5、租约和 53 次重试计划投递，不把回调 HTTP 成功当作支付成功。当前已存在的目录和目标职责如下：

| 现有目录 | 当前职责 | 目标演进 |
|---|---|---|
| `src/core`、`src/config`、`src/platform` | 模式、配置、过滤器等基础能力 | 保持无业务资金状态；增加契约、时钟、加密、审计、错误码与可观测性抽象 |
| `src/access` | API Key SHA-256 摘要认证、派生商户主体、应用级 API 来源 IP 与回调目标域名+端口白名单、拒绝伪造租户头 | 演进为商户请求 MD5 签名校验、完整 API Scope |
| `src/console-access` | 平台/商户/代理持久会话、密码验证、角色权限读取、TOTP、近期 MFA 断言、登录/登出/会话撤销审计、密码到期/异地来源登录通知、全局会话与提醒策略，以及超管/运维近期 MFA 后的 MFA 重置 | 扩展所有未实现业务查询的数据范围 |
| `src/persistence` | PostgreSQL 池、迁移后的只读/写入基础、凭据查询 | 演进为事务边界、Repository、Outbox 与归档访问实现 |
| `src/gateway`、`src/payments` | 网关、CNY/回调地址输入门禁、安全拒绝端点、产品授权/费率快照、内部优先级/权重路由选择、订单路由快照事务、已验证回调后的原子入账边界 | 收款 API、供应商验签/重放解析、出站调度、回调入口与通知调度 |
| `src/manage-products` | 平台产品、商户产品开通与费率不可变版本；新版本在 `product:configure` + 近期 MFA 后直接发布并审计，历史草稿仅能显式激活 | 扩展为产品停用、路线配置、版本回滚与分页查询 |
| `src/manage-suppliers` | 已实施供应商主体、连接配置版本、`channel:*` 权限、近期 MFA 和事务审计；只接受严格 DSL 与 `vault://` 引用，新版本直接发布，历史草稿只可显式激活 | 扩展为真实供应商契约核验和已发布版本的受控只读详情；不提供 Sandbox。 |
| `src/manage-channels` | 已实施逻辑通道、子账号和固定/区间金额、成本费率配置版本；写入要求近期 MFA，账号版本为 Vault 引用与不可变审计证据，并可作为产品路由来源 | 扩展为风控资格、健康控制、已确认舍入下的成本账务 |
| `src/manage-channel-routes` | 已实施产品路由配置版本；每个版本恰选一个来源（已发布供应商连接或已发布子账号版本），支持平台默认或指定商户作用域、优先级/权重、近期 MFA、直接发布和审计 | 扩展为风控策略、出站调度与回滚 |
| `src/manage-merchants` | 商户目录、开户、商户管理员账号与加密应用凭据；运维/超管可开户，只有超管可在近期 MFA 后显示或轮换 API/MD5 签名密钥 | 扩展为受控 IP/域名策略、商户应用停用与签名请求契约 |
| `src/manage-agents` | 一级代理目录、开户与代理管理员账号；超管/运维在近期 MFA 后创建根代理，服务端自动绑定只读直属商户范围的 `agent.owner` 角色并审计 | 后续在明确分润、结算和银行账户契约后扩展，不提供层级变更 |
| `src/manage`、`src/merchant`、`src/agent`、`src/manage-archive` | 三端均有 subject-bound 登录/当前主体/登出、仅返回自身活跃设备会话和近期 MFA 后注销其他设备；管理端另含商户开户/凭据、一级代理开户、产品/费率、供应商配置和超管冷数据恢复读取，商户端已含自身商户主体、产品/已发布费率、热订单、测试订单和通知记录，代理端只含直属商户及其订单/运营统计只读目录，遗留的下级代理接口固定为空；商户应用目录不再作为商户门户模块暴露，`merchant_app` 仅保留给签名鉴权、回调白名单和运营端凭据流程使用 | 三端 BFF/API：只暴露本角色授权资源 |
| `src/service` | 执行门禁 | 无 HTTP 依赖的领域编排服务 |
| `src/task` | 内部任务边界；已实现同一受控 PostgreSQL `cold_data` schema 的冷数据复制/校验/恢复服务，以及商户通知投递工作者 | 查单、对账、运行日志归档、删除归档、日结任务 |
| `src/runtime`、`src/app.factory.ts` | `APP_MODE` 根模块选择 | all-in-one 本地组合与生产进程隔离 |

目标目录在不推翻现有模块的前提下逐步扩展：

```text
src/
  core/                       # 无业务状态：配置、时间、错误、ID、审计、可观测性
  access/                     # 登录、API Key、签名、RBAC、数据范围、MFA、IP 策略
  domains/
    merchant/                 # 商户、应用、产品、费率、凭据、代理关系
    collection/               # 收款订单、尝试、回调、通知、修复、对账
    settlement/               # 应结算计数、日结轧差、审批、外部打款登记、对账
    payout/                   # 垫付策略、收款人、代付订单、冻结、冲正；首期无真实调度
    channel/                  # 供应商、受控 DSL、通道账号、路由、健康与发布
    reporting/                # 可复现的聚合读模型、导出任务
    archive/                  # 归档清单、复制、校验、检索路由、恢复
  service/                    # 领域编排；不依赖 HTTP 控制器
  gateway/ manage/ merchant/ agent/ task/
  infrastructure/
    postgres/ redis/ queue/ vault/ object-storage/ telemetry/
  runtime/                    # 角色模块组合与进程启动
```

每个 `domains/*` 至少分为 `application`（用例）、`domain`（状态/不变量）、`persistence`（Repository/事务）、`transport`（DTO/Mapper）和 `tests`。禁止控制器直接写 SQL、队列任务直接修改余额、或前端把金额/租户作为可信决定。

## 2. 进程与部署职责

| 进程 | 端口 | 可扩展性 | 允许职责 |
|---|---:|---|---|
| `gateway` | 12305 | 水平扩展 | 商户 API、签名、幂等、收款创建/查询、受控回调入口 |
| `merchant` | 12306 | 水平扩展 | 商户后台 API、商户数据范围、开发者中心 |
| `manage` | 12309 | 水平扩展 | 运营/财务/风控/管理员 API、结算审批与审计 |
| `agent` | 12310 | 水平扩展 | 代理树与授权聚合查询 |
| `task` | 12311 内部 | 任务按分区并发；日结/归档需领导者锁 | Outbox、通知、查单、对账、归档、聚合、日结 |
| `all` | 3000 | 仅本地调试 | 组合各模块，绝不等价于生产高可用 |

线上部署在 WAF/TLS/负载均衡后运行。所有公开进程无会话资金状态；PostgreSQL 是金融事实来源；Redis/BullMQ 只用于限流、锁、队列和缓存，不能替代账本或订单提交事务。

## 3. 外部 API 共用规则

所有目标接口均为契约设计，实施前必须生成 OpenAPI、签名测试向量和真实 PostgreSQL 集成测试。

| 规则 | 要求 |
|---|---|
| 版本 | `/api/v1` 路径版本；不兼容修改创建新版本 |
| 身份 | 当前商户网关按轮换 API Key 摘要认证，后台使用短时会话/Token + MFA 断言；MD5 签名密钥的生成、加密保存和受控轮换已实现，但缺少用户确认的签名串规范前，不得将未定义的 MD5 验签假装为已启用；租户始终从凭据解析。 |
| 幂等 | 商户创建类接口要求 `merchantOrderNo` 或 `Idempotency-Key`，并由数据库唯一约束兜底 |
| 时间 | 请求含 UTC 时间戳和重放窗口；响应 ISO-8601 UTC；前端转换 UTC+8 展示 |
| 金额 | 整数 `*_fen`，固定 `currency=CNY`；拒绝浮点金额 |
| 响应 | `requestId`、稳定 `code`、安全可读 `message`；默认绝不返回密钥、账号明文或其他商户数据。唯一例外是超管近期 MFA 后调用的受控凭据显示端点：响应设置 `Cache-Control: no-store`、写审计，前端只在弹窗内存短暂显示。 |
| 异步 | 只在本地事务及 Outbox 提交后返回已受理；通知、通道请求与对账异步可追踪 |
| 共享限流 | 生产 gateway/all 进程必须有 Redis；通用 API 按来源 IP 使用共享窗口，`POST /api/v1/payments` 使用独立的 `COLLECTION_IP_RATE_LIMIT_*` 共享窗口，Redis 故障不跳过，返回可审计的 `RATE_LIMIT_EXCEEDED`。来源默认是直连对端；仅 `TRUSTED_PROXY_CIDRS` 中的受控入口才可提供转发链，禁止信任全部代理。 |

## 4. 商户统一收款 API（计划契约）

| 接口 | 行为 | 关键校验 |
|---|---|---|
| `POST /api/v1/payments` | 创建或返回幂等收款订单 | 应用、产品、金额、签名、回调域名、商户订单号、生产测试策略 |
| `POST /api/v1/manage/auth/login` | 运营控制台登录 | 固定响应避免枚举用户；主体类型匹配；密码哈希校验；MFA 已绑定则不发会话 |
| `GET /api/v1/manage/auth/me` | 返回当前运营主体和服务端派生权限 | Bearer Token 摘要查找、会话未撤销/未过期、用户启用 |
| `POST /api/v1/manage/auth/logout` | 撤销当前会话 | 事务化撤销并写审计；旧令牌立即失效 |
| `GET /api/v1/manage/audit-events` | 按稳定审计序号查询不可变操作日志 | 仅平台主体 `audit:read` 加近期 MFA；可按动作、资源类型、商户号和游标精确筛选。服务端递归脱敏前后摘要，不返回密码、密钥、Token、Vault 引用、回调地址或供应商端点；每次读取自身也写入 `audit.events_listed` 事实。 |
| `GET/PUT /api/v1/manage/security/policy` | 查询/更新全局登录安全策略 | `security:policy:read` 可读取；只有超管 `security:policy:write` 加近期 MFA 可设置密码提醒天数和单账号最大并发数（0 为不限）。变更立即生效并写审计。 |
| `POST /api/v1/manage/security/users/{userId}/mfa/reset` | 强制指定活跃账号重新绑定 MFA | 仅超管/运维 `security:mfa:reset` 加近期 MFA；需要原因，立即清除现有 MFA 密文、撤销其余会话、保留强制绑定标志并写审计；没有审批工作流或密钥回显。 |
| `POST /api/v1/{manage|merchant|agent}/auth/mfa/enroll` | 开始 TOTP 绑定 | 仅当前门户已登录主体；必须再次验证密码；只在响应中一次性返回 Base32 秘钥和 `otpauth://` URI；数据库只保存 AES-GCM 密文材料与密钥 ID，并写审计。 |
| `POST /api/v1/{manage|merchant|agent}/auth/mfa/confirm` | 确认 TOTP 绑定 | 校验当前 30 秒时间窗及前后一个窗口的六位码；成功后启用 MFA 并写审计。 |
| `POST /api/v1/{manage|merchant|agent}/auth/mfa/verify` | 生成当前会话的近期 MFA 断言 | 仅已启用 MFA 的当前门户主体；校验六位码后写入该会话的 `mfa_verified_at` 并审计。当前产品/商户产品/费率写与审查接口强制校验最大断言年龄（默认 600 秒）；后续所有敏感写接口必须设定同一门禁。 |
| `POST/GET /api/v1/merchant/auth/login|me`、`POST /api/v1/merchant/auth/logout` | 商户端会话 | 登录强制匹配 `merchant` 主体，`me` 返回服务端关联的 `merchantId`；非商户令牌被拒绝。 |
| `GET /api/v1/{merchant|agent}/auth/sessions` | 查询当前主体的活跃登录设备 | 只返回当前用户、未撤销且未过期会话的 ID、签发/过期时间、来源 IP、UA 与 MFA 断言时间；绝不返回 Bearer Token 或摘要。 |
| `POST /api/v1/{merchant|agent}/auth/sessions/{sessionId}/revoke` | 注销当前用户的其他设备会话 | 需要近期 MFA；只能撤销同一用户的非当前活跃会话，当前会话必须走登出；事务撤销并写不可变审计。 |
| `GET /api/v1/merchant/products` | 查询当前商户的产品开通、金额范围和最新已发布费率 | 需 `merchant:product:read`；查询只使用会话派生的 `merchantId`，`merchantId` 查询参数被拒绝；按产品编码游标分页。 |
| `GET /api/v1/merchant/orders` | 查询当前商户热库订单 | 需 `merchant:order:read`；会话派生租户过滤，最多 31 天 UTC 时间范围，支持订单状态、通知状态、补单状态、产品、通道、来源、商户订单号和 `(createdAt, orderId)` 游标；仅返回 `live`。冷库复制/恢复基础已实现，但带租户授权、跨冷热合并/分页和审计的公开历史查询尚未开放。 |
| `GET /api/v1/merchant/orders/{orderId}` | 查询当前商户的一笔热库订单及其状态事件 | 需 `merchant:order:read`；以会话商户和订单 UUID 同时过滤，越权与不存在统一返回 `MERCHANT_ORDER_NOT_FOUND`；只返回不可变业务状态事件，不允许修改订单。 |
| `POST /api/v1/merchant/orders/test` | 创建当前商户的受控手动测试订单 | 需 `merchant:order:test`；服务端按当前商户选择最早创建的活动底层应用凭证，复用产品授权、费率和已发布路由注册事务，订单来源固定为 `manual_test`，仅进入 `created` 状态，不执行扣款。 |
| `GET /api/v1/merchant/withdrawals/available-balance` | 查询当前商户可提现额度 | 需 `merchant:payout:read`；商户范围只从会话派生，余额来自受控读模型，可为负。 |
| `GET /api/v1/merchant/withdrawals/payout-destinations` | 查询当前商户已发布的收款账户摘要 | 需 `merchant:payout:read`；只从会话商户过滤，仅返回 ID、显示名、指纹和状态，不返回 Vault 引用。 |
| `POST /api/v1/merchant/withdrawals` | 创建待审批结算申请 | 需 `merchant:payout:withdraw` 和近期 MFA；必须提供唯一 `withdrawalNo`、已发布收款账户 ID、金额和理由；同一事务锁定并冻结可用额度，申请进入 `pending_approval`，重复同参数请求返回原申请。财务或超管中与申请人不同的主体才能审批。 |
| `POST/GET /api/v1/agent/auth/login|me`、`POST /api/v1/agent/auth/logout` | 代理端会话 | 登录强制匹配 `agent` 主体；`agentId` 从持久化账号解析，非代理令牌被拒绝。 |
| `GET /api/v1/agent/subagents` | 一级策略兼容端点 | 需 `agent:subagent:read`；响应固定为空列表，不能暴露迁移前遗留层级或创建下级代理。客户端 `agentId` 被严格拒绝。 |
| `GET /api/v1/agent/merchants` | 查询当前一级代理直接归属商户 | 需 `agent:merchant:read`；只匹配会话 `agentId`，不递归下级，不返回应用密钥、产品费率、通道或财务数据；按商户号游标分页。 |
| `GET /api/v1/agent/products` | 查询当前一级代理直属商户的产品可见性 | 需 `agent:product:read`；只匹配会话 `agentId`，可按商户号/产品编码筛选及复合游标分页；仅返回商户与产品标识、两个状态、支付方式和金额范围，不返回费率、成本、利润、应用、凭据或写入能力。 |
| `GET /api/v1/agent/orders` | 查询当前一级代理直接归属商户的热订单 | 需 `agent:order:read`；只匹配会话 `agentId`，最多 31 天 UTC 时间范围，支持支付状态/商户号/商户订单号及 `(createdAt, orderId)` 游标；仅返回 `live`，且不返回商户费率、平台成本、通道或任何写入能力。 |
| `GET /api/v1/agent/orders/{orderId}` | 查询当前一级代理直接归属商户的一笔热订单及事件 | 需 `agent:order:read`；非直属与不存在统一返回 `AGENT_ORDER_NOT_FOUND`；只返回状态事件和安全订单字段，不返回回调地址、费率、成本、利润、通道或事件原始载荷。 |
| `GET /api/v1/agent/collection-statistics` | 查询当前一级代理直接归属商户的热订单运营统计 | 需 `agent:statistics:read`；最多 31 天 UTC 时间范围，按商户聚合请求/已支付订单数和金额，只匹配会话 `agentId` 并按商户号游标分页；响应固定标识为 `operational_live_orders_only`，不是结算、分润或财务报表。 |
| `GET /api/v1/manage/products` | 查询产品 | 仅平台主体且需 `product:read`；结果来自服务端数据库。 |
| `POST /api/v1/manage/products` | 创建对外产品 | 仅平台主体、`product:configure` 和未过期的近期 MFA 断言；产品编码唯一，创建与审计同事务。 |
| `POST /api/v1/manage/merchant-products` | 为活动商户启用活动产品与金额范围 | 仅平台主体、`product:configure` 和未过期的近期 MFA 断言；同一商户/产品只能有一条开通记录。 |
| `POST /api/v1/manage/merchant-products/{id}/pricing-versions` | 创建并直接发布商户费率版本 | 仅平台主体、`product:configure` 和未过期的近期 MFA 断言；使用整数基点/分和显式舍入方式，版本与审计同事务完成并只影响未来订单。 |
| `POST /api/v1/manage/merchant-products/{id}/pricing-versions/{version}/activate` | 显式激活历史遗留费率草稿 | 仅平台主体、`product:configure` 和近期 MFA；需理由，历史草稿绝不自动启用；这是兼容操作，不是审批。 |
| `GET /api/v1/manage/merchants`、`GET /api/v1/manage/merchants/{merchantId}`、`GET /api/v1/manage/merchants/{merchantId}/apps` | 查询商户、安全应用元数据 | 仅平台主体、`merchant:read`；不返回密码、API Key、签名密钥、密钥哈希或加密材料。 |
| `POST /api/v1/manage/merchants` | 商户开户 | 仅平台主体、`merchant:write` 和近期 MFA；请求仅含名称、登录用户名、密码。服务端生成商户号、App ID、API Key 和 MD5 签名密钥，使用独立 AES-GCM 凭据密钥加密保存，创建必须 MFA 绑定的商户管理员角色并审计；响应不含原始凭据。 |
| `POST /api/v1/manage/merchants/{merchantId}/apps/{applicationId}/credentials/reveal` | 一次性显示当前应用凭据 | 仅平台超管 `merchant:credential:read` 和近期 MFA；校验嵌套商户/应用归属，解密后以 `Cache-Control: no-store` 返回 API Key 与 MD5 签名密钥，且审计不记录原文。 |
| `POST /api/v1/manage/merchants/{merchantId}/apps/{applicationId}/credentials/rotate` | 原子轮换应用凭据 | 仅平台超管 `merchant:credential:rotate` 和近期 MFA；原子替换 API Key 摘要与两个加密信封，增加版本并立即使旧 API Key 鉴权失败；响应只有安全元数据。 |
| `GET /api/v1/manage/agents` | 查询一级代理及其安全管理员账号摘要 | 仅平台 `agent:read`；按代理号稳定分页/筛选，不返回密码、会话、MFA 种子或树外数据。 |
| `POST /api/v1/manage/agents` | 创建一级代理及代理管理员 | 仅超管/运维 `agent:write` 和近期 MFA；请求只含名称、登录用户名、密码，服务端生成代理号、固定 `parent_agent_id=NULL`、自动绑定 `agent.owner` 直属商户只读权限并写审计。后续不提供层级变更接口。 |
| `GET /api/v1/manage/orders/financial-overview` | 运营首页成功收款汇总 | 仅超管、财务、股东的 `order:financial:read`；默认 UTC+8 当日，可传最多 31 天范围；只统计热库 `paid` 订单并返回精确分金额字符串及笔数。运维、客服没有该权限；不返回或推导成本、利润、银行到账或 USDT。 |
| `POST /api/v1/manage/merchants/{merchantId}/payout-destinations` | 配置商户收款账户受控引用 | 仅平台主体、`settlement:destination:configure` 和近期 MFA；仅接受 Vault 引用与指纹，配置立即以不可变 `published` 事实生效并审计，不存在账户发布/四眼审批 API。历史草稿保留为审计证据，绝不自动启用。 |
| `POST /api/v1/manage/settlements/{applicationId}/confirm-transfer` | 确认人工完成的系统外划转 | 仅平台主体、`settlement:transfer:confirm` 和近期 MFA；确认不接收凭证或外部流水号，不要求第二人复核，审计保留商户、金额、时间和处理人，不会调用银行。 |
| `GET /api/v1/manage/merchant-adjustments` | 查询人工账务调整事实 | 需 `settlement:read`；按商户号筛选，返回商户、安全金额、理由和 UTC 时间，不返回订单、银行资料或任何外部付款信息。 |
| `POST /api/v1/manage/merchants/{merchantId}/adjustments` | 记录人工账务调整 | 仅超管/财务 `settlement:adjustment:write` 和近期 MFA；要求全局幂等键、非零分金额和理由。调整、可提现余额更新与不可变审计同一事务提交；不修改任何订单、支付状态、结算申请或银行记录。 |
| `GET /api/v1/manage/cold-orders` | 检索永久冷数据订单安全目录 | 仅平台超管 `archive:cold:read` 和近期 MFA；同库 `cold_data` 中只连接已验证归档批次，支持商户、商户订单号、状态、来源日和复合游标，返回安全摘要且每次检索写审计。 |
| `GET /api/v1/manage/cold-orders/{orderId}` | 读取永久冷数据订单安全快照 | 仅平台超管 `archive:cold:read` 和近期 MFA；只从同库 `cold_data` 读取不可变快照，不返回回调地址、密钥或完整外部载荷，每次读取写审计。 |
| `POST /api/v1/manage/orders/{orderId}/refunds` | 后台人工记录退款负额度 | 仅平台主体、`settlement:refund:write` 和近期 MFA；写入退款参考号、原退款额、商户扣减额和理由，两个累计上限与负分录/余额更新在同一事务。 |
| `GET /api/v1/manage/suppliers` | 列出供应商元数据 | 仅平台主体且需 `channel:read`；不包含任何凭据或映射内容。 |
| `POST /api/v1/manage/suppliers` | 创建关闭的代理主体 | 仅平台主体、`channel:configure` 和未过期的近期 MFA 断言；新主体固定为 `suspended`，创建与审计在同一事务。 |
| `GET /api/v1/manage/suppliers/{id}/connection-versions` | 查看连接版本安全元数据 | 仅平台主体且需 `channel:read`；仅返回状态、版本、端点、校验和与安全元数据，不返回 Vault 引用或映射配置。 |
| `POST /api/v1/manage/suppliers/{id}/connection-versions` | 创建关闭的代理连接草稿 | 仅平台主体、`channel:configure` 和近期 MFA；仅 HTTPS、拒绝显式本地/私网/链路本地地址、禁止 URL 用户名/密码/查询串/片段；必须提交 1–32 个精确回调 IP，禁止 CIDR/泛 IP；`integrationProfile` v4 是严格非脚本 JSON，所有凭据仅可给出 `vault://` 引用。不会发起上游请求。 |
| `POST /api/v1/manage/suppliers/{id}/connection-versions/{version}/activate` | 手动启用代理连接 | 仅超管/运维的 `channel:activate` 和近期 MFA；需理由，重新检查草稿、精确 IP 与代理状态，并审计启用人。 |
| `POST /api/v1/manage/suppliers/{id}/suspend` | 关闭代理主体 | 仅超管/运维的 `channel:activate` 和近期 MFA；需理由，关闭后该代理的回调立即拒绝。 |
| `GET/POST /api/v1/manage/channels` | 查询/创建逻辑收款通道 | 平台主体需 `channel:read`/`channel:configure`；创建只允许活动供应商，写入需近期 MFA 和审计，不产生网络动作。 |
| `GET/POST /api/v1/manage/channels/{channelId}/accounts` | 查询/创建通道子账号 | 平台主体需 `channel:read`/`channel:configure`；仅活动通道和供应商可创建，写入需近期 MFA。 |
| `GET/POST /api/v1/manage/channels/accounts/{accountId}/versions` | 查询/创建并直接发布子账号配置版本 | 平台主体需 `channel:read`/`channel:configure`；版本必须绑定同一供应商的已发布连接，凭据仅接受 `vault://` 引用，固定/区间金额与供应商成本/固定成本由服务端校验、直接发布并快照。商户运营扣费由商户产品费率版本配置，利润率派生为运营费率减成本费率。 |
| `POST /api/v1/manage/channels/accounts/{accountId}/versions/{version}/activate` | 显式激活历史子账号草稿 | 平台主体需 `channel:configure` 和近期 MFA；需理由，重新校验账户、供应商与来源连接后写审计；不构成审批。 |
| `GET /api/v1/manage/products/{productId}/channel-routes` | 查询产品的通道路由版本 | 仅平台主体且需 `channel:read`；可选 `merchantId` 仅精确筛选对应作用域；不返回凭据或映射内容。 |
| `POST /api/v1/manage/products/{productId}/channel-routes` | 创建并直接发布产品路由 | 仅平台主体、`channel:configure` 和近期 MFA；请求必须恰有 `supplierConnectionVersionId` 或 `channelAccountVersionId` 之一。产品、供应商、来源连接及账号链路必须活动/已发布；保存优先级/权重和平台默认或指定商户作用域，立即影响未来内部登记选择器。子账号来源会先应用固定/区间金额规则，再参与优先级和权重选择，并被固化进订单快照；当前不派发任何订单。 |
| `POST /api/v1/manage/products/{productId}/channel-routes/{routeVersionId}/activate` | 显式激活历史路由草稿 | 仅平台主体、`channel:configure` 和近期 MFA；需理由，重新校验来源链路后写审计；不构成审批。 |
| `GET /api/v1/payments/{platformOrderNo}` | 查询自己订单 | 只允许凭证所属商户；读取当前/归档路由 |
| `POST /api/v1/payments/{platformOrderNo}/query` | 请求一次受控主动查单 | 权限、频率、订单状态、通道能力；不直接覆盖事实 |
| `POST /api/v1/channel-callbacks/{supplierConnectionVersionId}` | 代理收款成功回调 | 只信任已启用连接登记的精确源 IP；随后检查字段映射、订单路由快照、金额、CNY、事件号和交易号幂等。无回调签名信任规则。 |
| `POST /api/v1/notifications/test` | 受控生产通知探测（未来） | 仅具备独立权限、白名单、额度、MFA 与审计的生产联调；不提供 Sandbox，且禁止泄露签名材料 |

收款创建返回的 `paymentStatus` 只可为 `created/routing/awaiting_payment/unknown/paid/failed/expired/closed` 等定义状态；通知、对账、修复另以独立字段返回。HTTP 200 仅表示平台接收请求，不表示付款成功。

## 5. 玩家代付 API（未来契约，当前执行关闭）

计划中的 `POST /api/v1/payouts`、查询、收款人和通知接口遵循与收款相同的租户、签名、幂等和金额规则。当前系统未集成上游代付适配器，因而不得暴露可执行的生产代付入口；如果未来临时暴露用于联调，也必须明确返回 `PAYOUT_EXECUTION_DISABLED`，不能生成模拟成功/扣款/通知。

未来启用路径为：`merchant.payout_enabled` 已开启 → 调用方拥有 `payout:create` → 收款人属于商户且类型受支持 → 有效额度/风控规则通过 → 已发布合规通道存在 → 单事务创建订单与额度冻结 → Outbox 调度。上游成功生成商户欠款分录；失败释放冻结；未知保留冻结；退回写冲正分录。

## 6. 运营、商户、代理 API 边界

| 资源域 | 管理端 | 商户端 | 代理端 |
|---|---|---|---|
| 商户/应用/产品 | 平台全量管理 | 自己的应用与可见产品 | 授权下级的只读/受限配置 |
| 收款订单/通知/修复 | 全量且按角色字段脱敏 | 自己订单/通知 | 授权树聚合或明细 |
| 供应商/通道/DSL | 管理员/运营按权限 | 不可见凭据与路由 | 不可见 |
| 商户结算 | 审核、外部打款登记、对账 | 申请和查看自己记录 | 授权范围记录 |
| 玩家代付 | 政策、额度、异常草稿、审计 | 权限开启后管理自身收款人与请求 | 仅授权聚合查询 |
| 系统/审计 | 平台管理员 | 仅自身安全事件 | 仅自身安全事件 |

所有列表接口采用服务端分页、时间范围、稳定排序与导出任务。导出不通过浏览器一次性下载全量敏感数据：后台生成受权限、加密、过期和审计保护的文件。

## 7. 关键可靠性与安全设计

1. 写订单、不可变事件、额度冻结/分录和 Outbox 必须在同一个 PostgreSQL 本地事务；跨库使用幂等 Outbox，禁止两阶段提交依赖。
2. 回调按供应商事件 ID、供应商交易号、订单号和金额校验；重复回调只返回既有结果。
3. API、回调、通道请求、通知、任务、审计都传播 `requestId/correlationId`。
4. 动态接口的 DSL 只能解释白名单字段和受控策略；当前配置入口已拒绝显式私网/本机/链路本地 HTTPS 端点、用户名/密码、查询串和片段，并仅允许 Vault 引用。共享运行时守卫会解析所有 DNS 答案，任一答案不是有效公网 IPv4/IPv6 即失败关闭，并返回全部已核验地址供未来适配器固定连接；适配器仍须禁用重定向并只使用该结果，未完成前不得把已发布配置用于出站网络请求。
5. 代付域当前关闭；未来额度、风控、路由、费率、结算和生产测试策略必须版本化，变更只影响新请求，历史订单使用快照复现。收款域不启用额外风控规则，唯一业务风控为 `POST /api/v1/payments` 独立、共享 Redis 的来源 IP 拉起次数限制（`COLLECTION_IP_RATE_LIMIT_*`）；来源 IP默认取直连对端，只有 `TRUSTED_PROXY_CIDRS` 指定的受控入口可传递转发链，认证、签名、金额/币种、状态和幂等验证不可关闭。当前商户费率新版本已在 `product:configure` 与近期 MFA 门禁后直接发布，且版本/审计在同一事务中完成；结算之外不设审批。
6. 任务采用 at-least-once 执行；每个处理器必须可重试、可幂等、可观测，死信队列只能辅助人工恢复。
7. 审计事件由数据库生成稳定序号，并由触发器阻止更新/删除；时间线按审计序号稳定呈现。
8. 归档复制必须由清单租约、数量/订单内容哈希/状态哈希/事件哈希/金额校验、双份窗口、备份和恢复演练构成，不能直接删除分区。当前真实实现仅完成复制、校验与内部恢复读取，删除与索引路由仍关闭。

## 8. 实现前的契约验收

- 自动生成并审查 OpenAPI 与签名样例；对每个错误码建立稳定的契约测试。
- 对收款与未来代付执行重复请求、并发抢占、重放、回调乱序/重复、上游超时、任务崩溃、归档中回调等集成测试。
- 对每个角色、数据范围、脱敏字段、MFA 操作和导出任务建立 E2E 授权测试。
- 对 UTC 存储、UTC+8 业务日、日结轧差和历史快照建立可重复的边界时间测试。
- 真实代付契约和上线测试必须等上游通道接入与生产环境凭证具备后才开始；中国部署、90 天热库到永久冷库以及永久数据保留策略必须由真实迁移/恢复测试覆盖。
