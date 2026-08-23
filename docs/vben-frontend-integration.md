# Vben Admin 5 前端落地规范

## 1. 目标与版本基线

三端前端采用 [Vue Vben Admin](https://github.com/vbenjs/vue-vben-admin) 5.x 的当前主线，不使用与 v5 不兼容的 v2 分支。该项目提供 Vue 3、Vite、TypeScript、动态路由和主题能力；本项目以其**官方仓库的固定提交**作为初始化来源，初始化后锁定 `pnpm-lock.yaml`，不得通过复制旧截图项目或引用未维护模板替代。

前端以独立应用部署，和 API 不共享运行时进程、不持有任何资金状态；运营端首个实现已位于 `frontend/vben-admin/apps/web-antd`，其上游为官方 Vben 仓库固定提交 `28757fb9c8d15fb471e86c647e8a4a568f7a282f`（2026-07-23 核验）。后续升级必须经过单独变更评审、依赖审计和视觉回归。

```text
payment-platform/
  apps/
    manage-web/                 # 运营端：Vben web-antd 或统一 UI 适配器
    merchant-web/               # 商户端：独立构建、独立登录入口
    agent-web/                  # 代理端：独立构建、独立登录入口
  packages/
    ui-finance/                 # 金额/状态/敏感信息/审计时间线组件
    api-contracts/              # Zod/OpenAPI 生成的只读 DTO 与 API 客户端
    access-policy/              # 前端显示策略；绝不代替服务端授权
    design-tokens/              # 色彩、间距、断点、字体、暗色模式令牌
```

三个应用不使用“一个登录页 + 前端切换角色”的模式。不同门户分别调用 `/api/v1/manage`、`/api/v1/merchant`、`/api/v1/agent` 边界；令牌、缓存键、路由白名单和构建产物互相隔离。

## 2. 初始化与部署边界

初始化步骤必须由受控开发环境执行：

1. 使用固定提交克隆官方 Vben Admin 5 代码，不使用未经审计的第三方二次封装。
2. 只保留一个官方 UI 适配器（运营端推荐 `web-antd`；三端必须保持相同适配器），删除不使用的演示应用后再接入本项目的 `apps/*-web`。
3. 通过环境变量设置各门户 API 基地址；生产环境只允许 HTTPS API 域名，构建时不得嵌入 API Key、Vault 引用、测试密码或供应商地址。
4. CDN/WAF 只提供静态文件和 API 反向代理；前端不能直接访问 PostgreSQL、Redis、BullMQ、Vault、冷库或供应商。
5. 发布前分别运行前端 typecheck、lint、unit、Playwright E2E、依赖审计、移动视口视觉回归和构建产物敏感字扫描。

```text
浏览器 → HTTPS 静态前端 → HTTPS API 网关 → NestJS/Fastify → PostgreSQL
                                  └──────────→ Redis（仅服务端）
```

任何页面上的“成功”“打款”“补单”“发布”文字都必须来自已鉴权 API 的真实最终响应或异步状态；前端本地状态、URL 参数、缓存、路由 meta 和隐藏按钮永远不是金融事实。

## 3. 公共前端能力

| 能力 | 实现要求 | 服务端边界 |
|---|---|---|
| 会话 | 内存优先；若使用 Cookie，必须 `Secure`、`HttpOnly`、`SameSite` 且提供 CSRF 方案；若使用 Bearer，禁止持久化到 `localStorage` | 服务端保存 Token 摘要、过期和撤销状态；前端不能自行续期或伪造主体。 |
| 权限路由 | 登录后仅从 `/auth/me` 的服务端权限生成菜单；前端未授权只隐藏/禁用并跳转无权页 | 每个 API 再执行主体、权限、MFA、租户/树范围校验。 |
| 金额 | `FinancialAmount` 只接收整数分或明确 `*_fen` 字段；不得把浮点数用于金额 | 服务端执行所有费率、舍入、计数和账务计算。 |
| 时间 | API 字段保持 ISO-8601 UTC；组件显示为 `Asia/Shanghai`（UTC+8）并明确时区 | 数据库存 UTC；日结边界由服务端配置版本决定。 |
| 敏感字段 | 默认掩码；复制、导出、详情和解密必须有对应权限、二次确认与审计 API | 密钥、账号、Vault 引用不能因前端角色或 DevTools 而泄露。 |
| 写操作 | `SensitiveActionDialog` 展示对象、版本、原因、影响与不可逆提示；对 MFA 操作先调用当前会话 MFA 断言流程 | 服务端核验请求 ID、权限、近期 MFA、版本、幂等和审计。仅结算申请保留财务/超管审批；人工确认无需第二人、凭证或外部流水号，其他配置不使用审批流。 |
| 错误处理 | 统一解析 `requestId`、稳定错误码和可读消息；428 跳 MFA、401 回登录、403 回无权 | 不显示堆栈、SQL、供应商凭据或跨租户存在性。 |

## 4. 路由、菜单与数据范围

### 4.1 `manage-web`

```text
/dashboard
/merchants/list | /merchants/review | /merchants/apps | /merchants/products | /merchants/test-lab
/orders/payments | /orders/repair-requests | /orders/notifications | /orders/history | /orders/statistics
/channels/suppliers | /channels/connections | /channels/accounts | /channels/products | /channels/routes
/settlements/positions | /settlements/review | /settlements/external-records | /settlements/reconciliation
/payouts/orders | /payouts/policies | /payouts/recipients        # 真实执行始终显示关闭
/agents/list
/system/users | /system/roles | /system/audit | /system/archive | /system/settings
```

运营端只展示服务端授予的菜单。成本、平台利润、银行/支付宝完整账号、归档恢复、接口映射发布、生产测试和任何审批按钮都需要额外权限，不能因拥有订单读取权限而显示。

### 4.2 `merchant-web`

```text
/merchant-payin/dashboard/index
/merchant-payin/orders/index
/merchant-payin/finance/flow-records | /merchant-payin/finance/passageway-statistics | /merchant-payin/finance/daily-statement
/merchant-payin/data-board/passageway-daily-stats
/merchant-payin/withdrawal/index
/merchant-payin/channel/rate | /merchant-payin/channel/params
/developer/callbacks | /developer/docs
/security/mfa | /security/login-devices
```

商户端仅保留与已核对的代收门户对应的页面。旧的 `/collection`、`/payout`、`/statistics`、`/finance` 与 `/dashboard` 路由已移除；商户 ID 永远取自会话，任何带 `merchantId` 的前端路由参数只能用于被服务端拒绝的错误检测，不能传给正常业务 API。商户端不渲染供应商成本、平台利润、其他商户、全局路由和账号凭据。

### 4.3 `agent-web`

```text
/dashboard
/downline/agents（固定一级规则） | /downline/merchants | /downline/product-visibility
/business/collection-orders | /business/payout-summary | /business/success-rate | /business/profit
/finance/positions | /finance/settlement-requests | /finance/records | /finance/accounts
/security/mfa | /security/login-settings
```

代理端只显示自身直接归属商户的聚合/明细；代理层级页说明固定一级规则，未授权对象在界面上按“不可访问”处理，不能用错误详情辨别对象是否存在。

## 5. 重点页面契约

### 5.1 运营订单页

桌面端使用查询栏、列设置、虚拟列表、详情抽屉；移动端切换为订单卡片。查询最少包含 UTC 时间范围、订单号、商户、应用、产品、通道、支付/通知/对账/修复状态、金额范围和冷热来源。

订单详情固定分为：概览、路由快照、支付尝试、状态时间线、通知、对账、应结算计数、审计。路由快照只显示被授权的 `product / routeVersion / supplierConnectionVersion / channelAccountVersion / amount-rule` 标识和安全摘要；不显示 Vault 引用、映射原文、密钥或完整上游请求。

`selected_channel_account_version_id` 为空表示历史或直接供应商连接路由，不得显示为“无通道”；应显示“直接连接路由”并附来源说明。成本参数快照不是最终成本、利润或结算金额，直到服务端账务域实现已确认的舍入与对账规则前，界面必须显示“待账务核验”。

### 5.2 通道与路由页

通道页的最小流程是：供应商 → 已发布连接版本 → 逻辑通道 → 子账号 → 子账号版本 → 产品路由。创建产品路由的表单必须使用二选一控件：

- `supplierConnectionVersionId`：直接路由；
- `channelAccountVersionId`：账号路由，显示固定金额/范围、成本参数和发布状态。

不允许同时提交两个字段，也不允许空提交。新配置在服务端验证 `channel:configure`、近期 MFA、来源链路和审计后立即发布；不提供 `publish`/`reject` 审批按钮。仅策略切换前遗留的草稿可通过“激活历史草稿”输入理由处理，服务端重新校验来源链路，这不是审批。前端在收到 `PRODUCT_CHANNEL_ROUTE_SOURCE_REQUIRED`、`PRODUCT_CHANNEL_ROUTE_SOURCE_NOT_PUBLISHED` 或 `CONSOLE_MFA_RECENT_ASSERTION_REQUIRED` 时显示对应可恢复提示，但不改变服务端校验顺序。

### 5.3 移动端最小可用面

断点低于 768px 时，三端仅保留“首页、订单/待办、通知、我的”底部导航。筛选放入全屏抽屉，订单以卡片显示状态、金额、创建时间、订单号和可访问操作；详情仍可查看时间线与审计摘要。高风险编辑、批量导出、动态接口发布、审批和归档恢复不在手机端执行，界面应说明“请使用桌面端”，而不是通过缩小表单绕过二次确认。

## 6. 前端 API SDK 规则

`packages/api-contracts` 的每个请求/响应以服务端 OpenAPI/Zod 契约生成或校验；禁止为“方便展示”手写和服务端不一致的财务 DTO。SDK 必须：

1. 统一附带 `x-request-id`，从响应保留服务端请求 ID；
2. 对分页、UTC 时间、金额分、枚举和 nullable 版本字段做运行时解析；
3. 不在日志、错误上报、缓存键或分析事件中写入令牌、账号、凭据引用、回调完整 URL 或订单证据；
4. 遇到 401/403/428/429/503 使用安全、可恢复的状态页，不进行本地成功兜底；
5. 缓存键至少包含门户、权限版本、查询条件和数据来源；登出、权限变更或切换主体时必须清空；
6. 所有 Mutation API 都传递理由、版本/ETag（存在时）和服务端要求的幂等键；重复点击只重放同一幂等键，不生成新资金动作。

## 7. 前端验收与测试矩阵

| 场景 | 必须证明 |
|---|---|
| 权限 | 三端互换 Token、直接输入受限 URL、篡改菜单缓存和修改请求中的商户 ID 均不能读取或写入越权数据。 |
| 手机/桌面 | 360px、768px、1024px、1440px 下菜单、筛选、订单详情和 MFA 提示均可用；横向表格在手机不截断关键信息。 |
| 金额/时间 | 仅显示整数分转换后的 CNY；UTC 输入/响应正确显示 UTC+8；不把成本参数当成最终利润。 |
| 订单安全 | 历史/当前来源有明确标记；无路由、未知、通知失败、对账异常均有真实空/错误状态；没有演示成功订单。 |
| 高风险动作 | 无权限、无近期 MFA、自审、过期版本、网络重放和重复点击均由前后端测试覆盖；前端不绕过服务端拒绝。 |
| 泄露 | 打包产物、错误监控载荷、浏览器存储、下载文件和截图测试均不含 API Key、密码、Vault 引用、完整账号或上游凭据。 |
| 可访问性 | 键盘操作、焦点陷阱、错误朗读、对比度和状态文字通过基础 WCAG 2.2 AA 检查。 |

## 8. 当前限制与接入顺序

当前 NestJS 已提供运营端实时订单、受权限限制的 UTC+8 成功收款汇总、成本/利润快照汇总、代理日结策略与清单、商户目录/开户/受控应用凭据、平台结算安全清单、人工账务调整目录/录入、超管永久冷数据目录/单笔恢复，以及近期 MFA 门禁的不可变操作审计查询 API；商户端、代理端各有严格数据范围的目录、订单查询和活跃设备会话管理。代理端的产品可见性只读显示直属商户的产品标识、状态、支付方式和金额范围；代理日结仅返回自身收益与日结，不显示供应商成本、平台利润、其他代理、应用或凭据。商户端还可查询可提现额度、已发布收款账户安全摘要、结算申请、外部登记状态和通知投递记录。运营端的结算能力覆盖近期 MFA 后直接生效的受控账户配置、系统外打款人工确认、审批和 12 小时撤销；确认不接收凭证或外部流水号，也不连接银行、代付或转账接口。人工调整只写不可变调整事实及余额，不变更订单或外部付款结论。代付、订单修复、商户跨冷热历史检索、USDT 估值和真实供应商派发仍没有完整生产 API。未实现菜单只能显示明确的“服务端能力未启用”状态，不得填充静态金融数据或模拟资金结果。

当前可验收切片为：运营登录/MFA 状态与 TOTP 绑定 → 商户/代理自身活跃设备查询与近期 MFA 注销其他会话 → 商户目录/开户/应用/受控凭据显示与轮换 → 已发布产品费率 → 实时支付订单/时间线与商户通知投递记录 → 产品与商户产品 → 供应商连接版本 → 通道/子账号版本 → 产品路由版本的查询、直接发布、历史草稿激活与审计 → 平台结算安全清单、直接账户配置、审批/撤销/人工确认、人工账务调整 → 超管永久冷数据读取 → 平台 MFA 后按稳定序号查询的脱敏操作审计日志。对账、代付、跨冷热历史查询和真实供应商派发仍须在对应服务端能力完成后接入。

## 9. 已实现的运营端首个切片（2026-07-23）

### 9.1 实际目录与部署配置

```text
frontend/vben-admin/                         # 官方 Vben 5.7 源码的固定提交工作区
  apps/web-antd/
    .env                                     # 聚合支付运营平台名称与独立缓存命名空间
    .env.development                         # /api → 127.0.0.1:12309 的开发代理；Mock 关闭
    .env.production                          # /api 同源反向代理；Mock 关闭
    vite.config.ts                           # 开发期代理至 /api/v1/{manage|merchant|agent}；隔离 E2E 可覆写本地目标，生产不覆写
    src/api/
      request.ts                             # Bearer、真实响应/错误契约、401 重新登录
      core/auth.ts | core/user.ts            # 登录、会话主体、MFA 状态/绑定与运行时 DTO 校验
      payment-platform.ts                    # 订单、商户、产品/供应商/通道/账号/路由的 Zod 响应校验
    src/router/routes/modules/operations.ts  # 仅加载运营端真实路由
    src/views/operations/                    # 首页、商户、订单、支付产品、通道账号、产品路由、结算安全清单
```

生产反向代理必须把同源的 `/api/*` 映射为运营服务的 `/api/v1/manage/*`；浏览器不能直连 `12309`，更不能获取数据库、Redis、Vault 或任何供应商地址。生产环境与开发环境都显式关闭 `VITE_NITRO_MOCK`。

### 9.2 已接入的真实 API 与页面行为

| 页面/模块 | 真实 API | 服务端最终控制 | 前端行为 |
|---|---|---|---|
| 运营登录 | `POST /auth/login`、`GET /auth/me`、`POST /auth/logout` | 固定 `platform` 主体、密码、会话撤销和 MFA 登录校验 | 不提供模板演示账号；只提交账号、密码、可选 MFA 码。 |
| MFA 安全中心 | `GET /auth/me`、`POST /auth/mfa/enroll`、`POST /auth/mfa/confirm` | 当前主体、账户密码确认、一次性 TOTP 密钥、服务端加密存储 | 二维码和密钥仅存在绑定页内存，离页即清除；不写入浏览器存储、日志、构建物或文档。 |
| 操作审计日志 | `POST /auth/mfa/verify`、`GET /audit-events` | 仅平台 `audit:read` 和近期 MFA；请求参数及响应摘要均由服务端校验/脱敏 | 按动作、资源类型、商户号精确筛选，以 `auditSequence` 游标倒序加载；“查看”只展示已脱敏的前后摘要。每次读取会产生可追溯的 `audit.events_listed` 记录。 |
| 运营概览 | 无金融统计 API | 无 | 只显示已实现能力与明确限制，绝不显示模拟成交额、成功率或利润。 |
| 商户、应用与产品 | `GET /merchants`、`GET /merchants/:id`、`GET /merchants/:id/apps`、`GET /merchants/:id/products`、`POST /merchants` | `merchant:read`/`merchant:write`、固定 `platform` 主体、近期 MFA | 商户主体、应用、已发布费率均来自 PostgreSQL。开户只提交名称、用户名和密码；服务端生成商户号/App ID/API Key/MD5 签名密钥并加密保存，响应不含原始凭据。 |
| 超管应用凭据 | `POST /merchants/:merchantId/apps/:applicationId/credentials/reveal|rotate` | `merchant:credential:read`/`merchant:credential:rotate`、超管主体、近期 MFA | 显示接口设置 `Cache-Control: no-store`，密钥只在弹窗内存暂存并于关闭时清除；轮换响应只返回版本元数据，旧 API Key 立即失效。 |
| 一级代理开户 | `GET/POST /agents` | `agent:read`/`agent:write`、平台主体、开户写入需近期 MFA | 服务端生成代理号、创建必须 MFA 绑定的代理管理员并只授予树内只读角色；页面没有父级输入、层级迁移或跨树权限控件。 |
| 支付订单 | `GET /orders`、`GET /orders/:id` | `order:read`、固定 `platform` 主体 | 最长 90 天实时库查询，支付/通知/对账/修复状态独立；详情只含安全状态时间线，不传回调地址、成本或利润。 |
| 商户资金中心 | `GET /withdrawals/available-balance`、`GET /withdrawals/payout-destinations`、`GET /withdrawals`、`POST /withdrawals` | 当前商户会话、`merchant:payout:read/withdraw`、申请写入需近期 MFA | 申请、外部登记和人工确认状态均取自账务表；不显示收款账户原文、Vault 引用或外部流水号，且页面明确不调用银行/代付接口。 |
| 平台结算与资金 | `GET /settlements`、`GET /payout-destinations`、`GET /merchant-adjustments`、`POST /merchants/:id/payout-destinations`、`POST /settlements/:id/approve|cancel|confirm-transfer`、`POST /merchants/:id/adjustments` | `settlement:read` 与账户配置、结算审批/撤销、人工确认、人工调整权限；所有写入均需近期 MFA。审批、撤销、人工确认和人工调整仅超管/财务 | 账户配置直接产生不可变已发布事实，无发布/四眼接口；历史草稿不自动启用。列表只展示账户摘要/指纹、申请状态和调整理由/金额；不返回完整银行信息、Vault 引用或外部流水号。人工调整以幂等键写入不可变事实并更新余额，不修改订单或付款状态。商户申请先冻结并待审批；审批后 12 小时内且无外部记录可撤销。人工确认无需凭证或外部流水号输入，且不调用银行。 |
| 支付产品 | `GET/POST /products`、`POST /auth/mfa/verify` | `product:read/configure`、近期 MFA、审计 | 列表显示 UTC+8；创建前 MFA 断言，失败由服务端错误码决定。 |
| 通道与子账号 | `GET /suppliers`、`/channels`、`/channels/:id/accounts`、`/channels/accounts/:id/versions` | `channel:read`、凭据脱敏 | 仅展示安全摘要、固定/区间金额规则和成本输入参数；不显示 Vault 引用或最终利润。 |
| 产品通道路由 | `GET/POST /products/:id/channel-routes`、历史草稿 `activate`、`POST /auth/mfa/verify` | `channel:read/configure`、近期 MFA、来源互斥 | 二选一选择直接供应商连接或已发布账号版本；新配置直接发布，遗留草稿激活需理由与当前 MFA。 |
| 永久冷数据 | `GET /cold-orders/:orderId` | 超管 `archive:cold:read`、近期 MFA、不可变审计 | 仅按订单 ID 展示同库 `cold_data` 安全快照；不把冷数据伪装成实时订单或开放商户跨冷热历史查询。 |
| 商户/代理登录设备 | `GET /auth/sessions`、`POST /auth/sessions/:id/revoke`、`POST /auth/mfa/verify` | 当前用户、自身会话、近期 MFA | 页面只显示来源 IP、UA、签发/过期和 MFA 状态；注销其他设备不回显 Token，当前设备只能走登出。 |

所有上表响应在浏览器端先经 Zod 解析。无法解析的响应会被拒绝，而不会被前端当作配置、金额或成功结果渲染。菜单权限只是显示策略；每次读取和写入仍由 NestJS 从持久化会话、权限和近期 MFA 中重新判定。

### 9.3 当前未实现且不能伪装的范围

- 已有基于完整订单快照的成功收款、商户运营扣费、供应商成本、代理运营费、通道总成本和平台利润汇总；历史或直接路由没有完整快照时必须显式标记为未纳入财务口径。订单修复受控补录、结算对账异常、商户跨冷热历史订单检索、供应商实际派发或任何真实资金动作页面仍未实现。商户通知投递清单、超管按订单读取永久冷数据、平台近期 MFA 后的脱敏操作审计、代理日结、商户/代理登录设备管理已经接入真实 API。
- 没有前端主动刷新令牌；后端尚未提供 refresh-token 契约，401 必须清会话并重新登录。
- 浏览器 E2E 使用运行时隔离 PostgreSQL 的受控运营测试账号，不写入源码、文档或构建产物。已验证登录、平台结算待审批/审批/撤销/人工确认状态、权限驱动操作呈现和敏感外部流水号不回显；它不能替代尚无 API 的对账异常、代付、同库归档和真实供应商契约验收。
- 商户端和代理端已采用独立 Vben 应用；未落地页面仍须依赖相应的真实后端契约，不能通过运营端切换主体代替。

### 9.4 已运行验证与已知开发工具链边界

在 `frontend/vben-admin` 中已实际运行并通过：

```bash
pnpm -r run --if-present stub
pnpm lint
pnpm audit --prod --registry=https://registry.npmjs.org
pnpm test:unit
pnpm --filter @vben/web-antd typecheck
pnpm --filter @vben/web-antd build
```

官方审计初次发现 `glob@10.4.5` 的高危命令注入公告 `GHSA-5j98-mcp5-4vw2`；已通过 Vben 工作区 `pnpm.overrides` 最小覆盖升级到 `glob@10.5.0`，复跑官方审计结果为 `No known vulnerabilities found`。初始安装跳过生命周期脚本导致 `@vben/vite-config` 无入口；随后执行官方 postinstall 等价的 `pnpm -r run --if-present stub` 并复跑构建成功。

官方 `pnpm test:unit` 在 Vben 自己的 `happy-dom`/Vue 配置下通过 42 个测试文件、370 项测试。它出现一条上游 `sortablejs` mock 未来兼容性警告，但退出码为 0；本项目没有修改、隐藏或跳过该上游测试。

本仓库根目录 `pnpm dev` 已从不生成 Nest 装饰器元数据的 `tsx watch` 改为 `node --watch --require ts-node/register src/main.ts`。已以 `APP_MODE=manage PORT=12309 pnpm dev` 实际启动，并由 `GET /api/v1/manage/auth/me` 的预期 `401 CONSOLE_ACCESS_TOKEN_REQUIRED` 验证运营边界；Vite `GET /api/auth/me` 同样返回该真实 401，证明开发代理没有把未认证响应伪装为成功。

2026-07-24 本次增量已实际运行：仓库根目录 `pnpm test`（23 文件、107 用例）、`pnpm build && pnpm lint`；`frontend/vben-admin` 中 `pnpm --filter @vben/web-antd typecheck && pnpm --filter @vben/web-antd build`。新增审计 API 集成用例真实验证无 `audit:read` 为 403、无效游标为 400、近期 MFA 的超管可精确筛选、敏感摘要递归脱敏、读取本身写入 `audit.events_listed`；控制台认证集成用例还验证已登录会话的错误 MFA 返回 400 且不失效。隔离浏览器 E2E 已实际执行首次登录强制 TOTP 绑定、错误 MFA 保留审计页并显示可恢复提示、正确 MFA 查询与查询自身留痕、无 API Key/密码泄露和无页面控制台错误。服务端集成用例验证了无权限读取为 403、商户主体访问运营接口为 403、客户端注入 `merchantId` 查询参数为 400，且响应没有 API Key 哈希、回调地址、Vault 引用或外部流水号。
