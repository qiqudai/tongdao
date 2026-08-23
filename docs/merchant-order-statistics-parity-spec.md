# 商户订单、资金与统计能力对齐规格

## 0. 文档状态与约束

| 项目 | 内容 |
|---|---|
| 状态 | **开发基线 / 验收依据；P1-A、P1-B、P2 实时账簿写入/查询与 P3 已部分实现并验证** |
| 生效日期 | 2026-07-26 |
| 目标范围 | 商户端参考页面能力，以及管理端、渠道端、代理端对同一事实的服务端授权投影；四端可见性、数据范围、字段脱敏和费率口径见 [portal-role-data-visibility-design.md](./portal-role-data-visibility-design.md)。 |
| 明确不在本期范围 | 登录、账号、密码、MFA 配置、API 密钥展示与管理、个人会话管理 |
| 参考来源 | [merchant-pages-control-inventory.md](./merchant-pages-control-inventory.md) 的第 5–15 节 |
| 页面追踪矩阵 | [merchant-pages-parity-matrix.md](./merchant-pages-parity-matrix.md)；逐页控件、规格、实现、测试和待确认项的强制交叉索引 |
| 当前系统依据 | 本仓库当前订单、回调结算、产品费率、结算与商户门户源码 |
| 权威性 | 后续实现、接口、页面、测试与交付说明均必须引用本规格的需求编号；发生冲突时，以已批准的规格变更为准 |

本规格不是对参考商户端页面的像素级复制。目标是以本项目现有的真实数据模型为基础，交付与参考页面等价的**可审计业务能力**，并且不能以静态数字、前端假统计、mock 响应或余额表直读来替代真实订单与资金链路。

不同端共享订单、事件和账簿事实，不共享未经授权的字段：商户显示运营费率和商户结算额，渠道显示成本费率，代理显示代理费率及代理自身余额；所有投影必须由服务端产生。代理订单号脱敏、代理日报树和渠道/代理资金范围已由 DEC-09 确认并受服务端权限与范围约束。

## 1. 完成目标

### 1.1 最终结果

商户在自己的门户内能够：

1. 按完整条件查询订单、查看订单详情、支付时间、支付耗时、通知状态和历史费率快照；
2. 导出与当前筛选条件完全一致、可追溯且可复核的订单或资金流水；
3. 查看不可篡改、可解释的资金变动记录，任何金额都可追溯到订单、提现、退款或人工调账；
4. 查看仪表板、按通道成功率、按日对账单、通道简报；所有统计均明确时间维度、时区、状态口径和计算公式；
5. 查看商户可用产品、当前费率和限额，并在真实收款执行能力启用后发起受控的手动测试创单；
6. 申请、查询和追踪提现状态，不将“已申请”“已审核”“外部打款已登记”混为同一状态。

### 1.2 不可接受的实现

- 在前端对当前页订单求和后伪造全量统计、总条数或报表；
- 以当前产品费率重算历史订单的手续费、收入或结算金额；
- 用 `merchant_withdrawable_balance` 当前余额反推资金流水；
- 将订单“已支付”、商户通知“已送达”、对账“已匹配”、外部提现“已打款”视为同一状态；
- 为演示手动创单而插入“成功订单”、虚构通道回调或虚构入账；
- 对无法覆盖的历史订单返回空结果、静态数据或将历史数据冒充实时库数据。

## 2. 已有资产与差距边界

### 2.1 必须复用的现有真实资产

| 资产 | 当前事实 | 本规格中的用途 |
|---|---|---|
| `payment_order` | 保存订单金额、状态、产品、商户费率、固定费、手续费、商户应结算额和路由快照 | 订单列表、订单详情、业务统计的主事实表 |
| `order_event` | 不可变订单事件，成功回调写入 `channel_callback_paid` 事件 | 支付时间、支付耗时、状态时间线和审计依据 |
| `channel_callback_event` | 保存已验证的通道成功回调、通道时间与交易标识 | 回调支付事实、支付时间交叉核验 |
| `merchant_position_entry` | 成功入账、退款等商户头寸事实 | 资金流水迁移与资金核对的来源之一 |
| `merchant_withdrawable_balance` | 商户当前可提现余额缓存 | 余额卡片和资金流水余额校验；不是流水唯一来源 |
| `settlement_application`、`external_payout_record` | 提现申请、审核、取消、外部打款登记 | 提现页面及资金流水中的冻结、释放和打款关联 |
| `merchant_manual_adjustment` | 不可变人工调账记录 | 资金流水中的人工调账来源 |
| `selected_channel_account_version_id` 与路由版本 | 每笔订单已有选定路由/通道账户版本标识 | 通道统计的关联基础；展示名称仍需做历史快照 |
| `merchant_product` 与价格版本 | 可用产品、限额、当前发布费率；订单保存费率快照 | 产品费率页与历史订单金额计算 |

### 2.2 当前明确缺失的业务投影

| 编号 | 缺失项 | 影响 |
|---|---|---|
| GAP-01 | 商户仪表板聚合接口 | 首页无法展示真实收入、成功率、余额和 15 日趋势 |
| GAP-02 | 商户资金流水统一账簿与查询接口 | 原子账簿写入、实时商户查询与 31 天内异步导出已完成；历史回放与逐商户差异对账仍未完成 |
| GAP-03 | 商户维度的按通道成功率聚合 | 无法展示通道订单、金额、失败数、成功率和手续费 |
| GAP-04 | 商户每日对账单 | 无法按业务日核对订单、成功金额、手续费和收入 |
| GAP-05 | 商户通道简报 | 无法按通道展示汇总与合计 |
| GAP-06 | 订单分页总数、支付时间/耗时、全量筛选与导出 | 分页、支付投影和 31 天内异步全量导出已完成；补单/失败原因投影与归档导出仍有差距 |
| GAP-07 | 冷数据检索和统一统计范围 | 当前商户订单接口只返回实时库，不能把历史数据计入报表 |
| GAP-08 | 真实收款执行 | 当前支付创建和查询受执行闸门限制；统计只能处理真实产生的订单，不能用模拟成功填补 |

### 2.3 P2 资金变动路径审计（写入内核已实施并验证）

| 事实来源 / 服务路径 | 已确认的余额影响 | 统一账簿应写入的类型 | 当前风险 |
|---|---|---|---|
| 成功回调结算：`PaymentCallbackSettlementService.recordVerifiedPaidCallback` | 商户可提现余额增加；同时已有 `merchant_position_entry` 收款结算事实 | `collection_credit` | 已在同一事务写入账簿、余额前后快照、订单引用、订单事件引用和幂等键；仍没有商户流水读模型 |
| 人工退款：`SettlementService.recordManualRefund` | 商户可提现余额减少；已有退款记录和负头寸事实 | `collection_refund_debit` | 已关联退款、订单事件和负数金额；仍需列表、导出和历史回放 |
| 人工调账：`SettlementService.recordManualAdjustment` | 按有符号金额增加或减少余额；已有不可变调账记录 | `manual_credit` / `manual_debit` | 已按正负金额分别写入，并保留审计原因；仍需商户端展示与按单检索 |
| 提现申请：`SettlementService.requestWithdrawal` | 锁定余额并减少可提现额度 | `withdrawal_reserve_debit` | 已在余额行锁定的同一事务写入；重试不会重复扣减或重复记账 |
| 提现取消：`SettlementService.cancelWithdrawal` | 释放此前冻结金额并增加可提现额度 | `withdrawal_release_credit` | 已与原提现申请共用关联对象，只有合法取消状态才可写入；仍需流水页面可解释展示 |
| 提现驳回：`SettlementService.rejectWithdrawal` | 仅待审批、无外部打款登记时释放此前冻结金额并增加可提现额度 | `withdrawal_release_credit` | 与状态迁移、不可变释放账簿和审计同一事务；`exception` 不自动动账，驳回重放不覆盖首个理由或再次释放 |

`db/migrations/058_merchant_finance_entry_ledger.sql` 已建立不可变账簿、余额前后恒等约束、业务关联/幂等唯一约束和按商户发生时间的索引；`src/persistence/merchant-finance-ledger.ts` 是上述五条写入路径共用的原子写入入口。**这只覆盖迁移后新发生的事实。**它不证明历史余额已经可由现有表无差异重建。因此历史回放必须先使用可验证来源事实，再对每个商户计算差异；未获得财务签字的差异不得自动写成“期初余额”，更不得由 `merchant_withdrawable_balance` 倒推。

## 3. 全局数据口径

### 3.1 金额、比例与时间

| 项目 | 强制规则 |
|---|---|
| 金额存储与接口 | 使用整数分 `*Fen`，不得使用浮点金额；前端仅在展示时格式化为元 |
| 费率 | 使用基点 `*Bps`，`10,000 bps = 100%`；展示可保留两位小数百分比 |
| 时区 | 业务日期和默认日期预设统一为 `Asia/Shanghai`；原始事件时间统一返回 ISO 8601 含偏移量 |
| 时间区间 | 一律使用左闭右开 `[from, to)`；页面可展示到秒，服务端将结束时间转换为下一秒/下一日边界 |
| `asOf` | 每个统计响应必须返回服务端生成的 `asOf`，表示统计截至时间 |
| 空值 | 无支付时间、无回调时间、无外部打款记录时返回 `null`，UI 显示 `-`，不得返回零时间或伪造数据 |

### 3.2 四种不可混淆状态

| 维度 | 主字段 | 含义 |
|---|---|---|
| 支付状态 | `orderStatus` | 订单是否支付成功、失败、超时或关闭 |
| 商户通知状态 | `notificationStatus` | 成功支付结果是否已向商户通知及投递结果 |
| 对账状态 | `reconciliationStatus` | 订单是否完成对账或存在差异 |
| 提现/外部打款状态 | `withdrawalState`、`externalPayoutState` | 提现申请处理状态和系统外打款登记状态 |

任何表格、卡片、导出字段和接口文档必须按照上述维度单独命名。禁止以“成功”这一标签同时覆盖多个维度。

### 3.3 订单日、支付日与统计时间

| 口径 | 时间字段 | 使用页面 |
|---|---|---|
| 订单运营日 | `payment_order.created_at` 转上海业务日 | 订单管理默认范围、仪表板订单数、成功率分析、每日对账单、通道简报 |
| 支付完成时间 | 订单首次进入 `paid` 的不可变事件时间；建议在 `payment_order.paid_at` 保存查询投影 | 订单详情、支付时间、支付耗时、到账类分析 |
| 资金发生时间 | 资金账簿 entry 的 `occurred_at` | 资金变动记录、余额核对、提现冻结/释放 |

运营类“今日成功订单”定义为：**创建于今日上海业务日、截至 `asOf` 状态为 `paid` 的订单**。因此该类报表属于动态运营报表，必须返回 `asOf`。

资金结算类统计应按支付完成或账簿发生时间单独查询，不能用运营类“今日订单”替代。

### 3.4 统一计算公式

| 编号 | 指标 | 公式 |
|---|---|---|
| CAL-01 | 成功订单数 | `COUNT(orderStatus = paid)` |
| CAL-02 | 成功率 | `成功订单数 / 总订单数`；总订单数为 0 时返回 `null`，UI 显示 `-` |
| CAL-03 | 未支付订单数 | `总订单数 - 成功订单数`；包含等待、路由中、失败、超时和关闭订单，内部可按状态再拆分 |
| CAL-04 | 总金额 | `SUM(订单金额)` |
| CAL-05 | 成功金额 | `SUM(订单金额 WHERE orderStatus = paid)` |
| CAL-06 | 未支付金额 | `总金额 - 成功金额` |
| CAL-07 | 商户手续费 | `SUM(merchant_fee_fen WHERE orderStatus = paid)`，使用订单快照 |
| CAL-08 | 商户收入/应结算额 | `SUM(merchant_settlement_fen WHERE orderStatus = paid)`，不得用当前费率重算 |
| CAL-09 | 支付耗时 | `paidAt - createdAt`；未支付为 `null`；若负值或异常大值，保留原始事实并标记异常，不静默归零 |
| CAL-10 | 资金流水后余额 | `前余额 + 本次带符号调整额`；必须与当前余额或同日核对结果可复算 |

## 4. 数据模型目标

### 4.1 订单查询投影补齐

| 字段 | 来源/实现 | 用途 | 需求编号 |
|---|---|---|---|
| `paidAt` | 成功回调事务中写入订单投影；权威事实为 `order_event` | 支付时间、耗时、支付日统计 | ORD-DATA-01 |
| `paymentDurationSeconds` | 服务端由 `paidAt - createdAt` 计算 | 订单列表展示和导出 | ORD-DATA-02 |
| `channelCode`、`channelName` | 在订单路由确定时写入不可变展示快照 | 历史通道统计和订单列表；不能依赖可修改的当前名称 | ORD-DATA-03 |
| `orderSource` | `api`、`manual_test`、`test`、`adjustment` 等明确枚举 | 订单“类型”筛选与审计 | ORD-DATA-04 |
| `isSupplemented` | 明确布尔字段及补单来源订单/原因 | “是否补单”筛选 | ORD-DATA-05 |
| `notificationDeliveredAt` | 由成功投递尝试投影/查询得到 | 隔日回调判定和通知审计 | ORD-DATA-06 |
| `isCrossDayNotification` | 由支付日与最终成功通知日按上海业务日比较得出 | “是否隔日回调”筛选 | ORD-DATA-07 |
| `failureCode`、`failureReason` | 失败、未出码、测试冲正等原因必须结构化保存 | 准确展示参考状态，禁止把原因压成 `unknown` | ORD-DATA-08 |

`paidAt`、通道展示快照及订单来源属于新增/补齐的订单投影字段。迁移必须可回滚、可重复执行，并以不可变事件或现有路由快照为来源回填；无法可靠回填的历史值必须返回 `null` 或 `unknown`，不得猜测。

### 4.2 商户资金账簿

应建立一个面向商户的不可变账簿投影（建议命名 `merchant_finance_entry`）。`merchant_position_entry` 保留为既有结算头寸事实，但页面和导出必须通过统一账簿查询，不得散落地 `UNION` 多张表且无法保证余额顺序。

| 字段 | 约束 |
|---|---|
| `id` | 不可变主键 |
| `merchant_id` | 强制商户范围；所有查询均由服务端会话范围注入 |
| `entry_type` | 至少覆盖 `collection_credit`、`collection_refund_debit`、`manual_credit`、`manual_debit`、`withdrawal_reserve_debit`、`withdrawal_release_credit` |
| `signed_amount_fen` | 非零带符号金额；正数增加可提现余额，负数减少 |
| `balance_before_fen`、`balance_after_fen` | 在同一数据库事务、锁定余额后写入；满足 CAL-10 |
| `reference_type`、`reference_id`、`reference_no` | 指向订单、退款、提现、人工调账或回调事实 |
| `source_event_id` / `idempotency_key` | 唯一约束，保证回调重放、提现重放不会重复记账 |
| `occurred_at`、`created_at` | 业务发生时间和记录时间均保留 |
| `description` | 由服务端模板生成；人工调账必须包含经校验的原因 |

现有提现申请会直接扣减 `merchant_withdrawable_balance`，取消后再加回余额。目标实现必须在同一事务内增加“提现冻结”和“冻结释放”账簿行，否则资金流水会无法解释余额变化。

当前写入实现已经满足该事务要求：`appendMerchantFinanceEntry` 先对该商户的余额行执行 `FOR UPDATE`，在同一事务写入更新后的余额和不可变账簿行。读取接口、商户范围授权、筛选、分页、关联订单投影和最近 31 天异步导出已实现；历史回放与逐商户余额差异对账仍未实现，不得因为已有当前余额而补造历史。

### 4.3 历史数据与冷热范围

| 要求 | 说明 |
|---|---|
| 数据范围标识 | 统计响应返回 `dataScope: live | live_and_archive`；当前导出任务已固定返回 `dataScope: "live"`，不得隐藏来源。未来归档能力启用前不能返回 `live_and_archive`。 |
| 订单查询 | 近 31 天可同步查询和异步导出；超期请求返回 `MERCHANT_EXPORT_ARCHIVE_RETRIEVAL_REQUIRED`，不返回假空页、不用实时表替代归档。 |
| 统计 | 默认业务页面必须覆盖产品允许查询的历史范围；若暂时仅实时库，页面必须明确显示“仅实时库”且不称为完整对账单 |
| 归档一致性 | 归档前后订单主键、金额快照、通道快照、支付时间与账簿关联不得变化；统计不得重复计数 |

## 5. 目标接口契约

所有接口均以 `/api/v1/merchant` 为前缀，示例只描述业务载荷。鉴权、账号和凭证细节不属于本期范围，但每个端点仍必须经过服务端主体范围和权限校验。

### 5.1 `GET /dashboard`

**需求：DASH-01 至 DASH-06。** 默认返回上海今日运营数据和最近 15 个完整/当前业务日趋势。

```json
{
  "asOf": "2026-07-26T14:35:00+08:00",
  "timezone": "Asia/Shanghai",
  "today": {
    "orderCount": 1071,
    "paidOrderCount": 266,
    "unpaidOrderCount": 805,
    "successRate": 0.248366,
    "requestedAmountFen": 71910400,
    "paidAmountFen": 17878800,
    "merchantFeeFen": 3218184,
    "merchantSettlementFen": 14660616
  },
  "availableBalanceFen": 14660616,
  "incomeTrend": [
    { "businessDate": "2026-07-12", "orderCount": 0, "merchantSettlementFen": 0 }
  ],
  "dataScope": "live_and_archive"
}
```

页面必须提供刷新按钮、四张概览卡、收入概览、余额卡、15 日趋势和订单趋势；零数据日期必须返回，图表不得因缺日期而错位。总预付/剩余预付在本项目没有经确认的数据模型，**本期不得显示为 0 或伪造字段**。

当前 P3 实现的真实范围为 `dataScope: "live"`：只读取 `payment_order_registry.storage_tier = "live"` 的订单；页面会明确提示“仅实时库”，不能称为完整历史对账数据。

### 5.2 `GET /orders`

**需求：ORD-01 至 ORD-16。** 查询参数：

| 参数 | 默认/范围 | 说明 |
|---|---|---|
| `merchantOrderNo`、`platformOrderId` | 可选，二者 OR 查询 | 商户订单号/系统订单号 |
| `productCode`、`channelCode` | 可选 | 产品或实际通道筛选 |
| `orderStatus` | 可多选 | 支付生命周期状态 |
| `notificationStatus` | 可选 | 商户通知状态 |
| `orderSource` | 可选 | 测试、手动、API 等 |
| `isSupplemented`、`isCrossDayNotification` | 可选布尔值 | 补单与隔日回调 |
| `createdFrom`、`createdTo` | 可选，最大同步范围 31 天 | 创建时间范围 |
| `paidFrom`、`paidTo` | 可选，最大同步范围 31 天 | 支付时间范围 |
| `page`、`pageSize` | 默认 `1` / `20`；最大 `200` | 返回总条数和页信息；大范围导出不能同步翻页 |

返回至少包含：商户订单号、系统订单号、产品/通道编码及名称、金额、支付状态、通知状态、费率、手续费、创建时间、支付时间、支付耗时、订单来源、补单与隔日通知标识。历史费用必须直接读取订单快照。支付时间的列表字段、支付时间筛选和分页总数必须共用 `COALESCE(payment_order.paid_at, 首个 paid 事件时间)`，不得出现“列表命中但 `pagination.total` 为零”的不一致。

订单详情必须增加事件时间线、路由/通道快照、对账状态、修复状态和通知尝试摘要；敏感回调报文、密钥或通道凭证不得返回给商户。

### 5.3 订单与资金流水异步导出（EXP-ORD-01 至 EXP-ORD-07、LED-08、AT-09）

**已实现的实时范围**：订单页和资金流水页均有“导出当前筛选”和“导出任务”控件。按钮默认可用；点击后不下载当前页，而是以完整筛选创建一个异步任务并打开任务抽屉。任务抽屉包含刷新状态、状态/行数/创建时间、失败原因、下载和取消控件；下载仅在 `downloadAvailable=true` 时启用，取消仅在 `queued` 或 `processing` 时启用。任务列表只显示当前商户用户自己创建的任务。

| 端点 | 主体与权限 | 请求/默认值 | 成功效果 | 拒绝效果 |
|---|---|---|---|---|
| `POST /api/v1/merchant/exports` | 商户主体，`merchant:export:manage`，且订单/资金类型分别还需要 `merchant:order:read` / `merchant:finance:read` | `{ type: "orders" | "finance_entries", filters }`；严格 schema，未知字段拒绝 | 在同一可重复读事务固化筛选、`asOf`、行快照、列版本和 SHA-256，返回 `201` 及 `queued` 任务 | 已有任一类型活动任务返回 `409 MERCHANT_EXPORT_ACTIVE_TASK_EXISTS`；超 31 天返回 `400 MERCHANT_EXPORT_ARCHIVE_RETRIEVAL_REQUIRED` |
| `GET /api/v1/merchant/exports?limit=30` | 同上 | `limit` 默认 30，范围 1–100 | 只返回当前用户创建的任务及快照摘要 | 不接受客户端商户 ID |
| `POST /api/v1/merchant/exports/:exportId/cancel` | 创建者本人 | 无 body | `queued`/`processing` 转为 `cancelled`；工作器不生成部分文件 | 非创建者返回 404；终态返回 `409 MERCHANT_EXPORT_CANCELLATION_STATE_INVALID` |
| `POST /api/v1/merchant/exports/:exportId/download-token` | 创建者本人 | 无 body | 生成 5 分钟内的一次性令牌；同一会话的新令牌撤销旧未使用令牌 | 文件未完成、已删除、过期或撤销时拒绝 |
| `GET /api/v1/merchant/exports/:exportId/download` | 创建者本人 | Bearer 会话 + `x-merchant-export-download-token`；响应 `text/csv; charset=utf-8`、`Cache-Control: no-store` | 原子消费一次性令牌并返回 CSV | 会话、用户、商户、权限、令牌、任务状态、文件留存任一不符即拒绝；不能用 URL 参数绕过认证 |
| `GET /api/v1/manage/merchant-exports`、下载令牌/下载/撤销子路径 | 平台主体，`audit:read`，近期 MFA | `merchantId` 可选、`limit` 默认 50；撤销理由 trim 后 5–500 字符 | 授权审计人员可查看/下载任意商户任务；撤销将任务标记 `revoked` 并软删除文件 | 非审计角色、过期 MFA、无效理由均拒绝 |

#### 5.3.1 筛选、时间和数据范围

| 类型 | 允许筛选 | 默认值 | 时间边界与归档处理 |
|---|---|---|---|
| `orders` | `appId`、`channelCode`、创建/支付起止、订单/通知状态、订单号、订单来源、产品、隔日通知 | 未指定创建/支付范围时为创建时间最近 24 小时；订单号 UUID 自动同时作为系统订单号 | 创建和支付范围分别必须成对、左闭右开、结束不晚于创建快照、最长 31 天；起点早于 31 天窗口不创建任务，明确要求归档检索 |
| `finance_entries` | 流水类型、订单/关联单号、资金发生起止 | 未指定时间时为资金发生最近 31 天；UUID 订单号自动作为系统订单号 | 起止必须成对、左闭右开、结束不晚于快照、最长 31 天；历史账簿未完成逐商户对账，禁止用当前余额或实时账簿补造归档导出 |

导出请求不携带分页参数，且数据库快照行按订单 `createdAt DESC, id DESC`、账簿 `occurredAt DESC, entryId DESC` 固定。订单快照只读取现有实时订单投影；资金快照只读取不可变 `merchant_finance_entry`。两者都强制从会话注入 `merchant_id`，客户端输入不能改变租户。

#### 5.3.2 状态机、留存和并发

```text
capturing -> queued -> processing -> completed
              |           |             -> revoked
              |           -> failed
              -> cancelled
```

`capturing` 仅在创建事务内存在，API 不会返回半成品；`queued`/`processing` 同时计入每商户一个活动任务的数据库唯一索引。任务筛选、`asOf`、列版本、快照行数、快照哈希和行数据均不可修改；失败保留固定的安全原因且允许新建任务。`completed` 的文件保留 24 小时；到期后工作器仅写 `deleted_at` 的可恢复性删除，不覆写字节、哈希、筛选或审计。`revoked` 同样软删除文件、撤销未使用令牌并永久拒绝下载。

一次性下载令牌只保存 SHA-256 哈希，绑定 `user_id + session_id + task_id`，5 分钟后失效；下载事务再次校验会话、当前权限、商户/创建者或平台审计角色、文件状态和令牌未使用，再原子标记 `used_at`。令牌从不写入审计摘要、响应日志或 URL。

#### 5.3.3 CSV 列、元数据和数据最小化

CSV 一律 UTF-8 BOM、逗号分隔、双引号转义；以 `= + - @` 开头的单元格加前导单引号，防止表格公式注入。数据表格前有元数据行：导出类型、`dataScope`、`asOf`、`Asia/Shanghai`、规范化筛选、快照哈希、生成时间；这些是复核元数据，不是额外业务数据列。

| `orders` 数据列（全部来自当前商户订单列表可见列） | `finance_entries` 数据列（全部来自当前商户资金流水列表可见列） |
|---|---|
| 创建时间（UTC+8）、支付时间（UTC+8）、支付耗时、平台订单号、商户订单号、产品、通道、来源、金额、订单状态、通知/对账、费率、手续费 | 流水类型、商户/平台订单号、变动前余额、调整金额、更新后余额、资金发生时间（UTC+8）、备注、关联对象 |

不得写入或下发原始收款账户、通知 URL/回调报文、供应商成本、内部路由、通道凭证、内部备注、令牌明文或任何未在上述商户列表出现的列。任务创建、开始、完成/失败、令牌签发、下载、取消、撤销、留存删除均写入不可变 `audit_event`，其中创建审计固定筛选/哈希/行数，完成审计固定文件哈希和长度。

#### 5.3.4 持久化与运行边界

`merchant_export_task`、不可变 `merchant_export_task_row`、`merchant_export_file` 和 `merchant_export_download_token` 由 `061–063` 迁移建立。当前没有已配置、可验证的外部对象存储；因此临时 CSV 使用受约束的 PostgreSQL `BYTEA` 对象，文件内容不可修改、仅允许一次软删除，不伪造 S3/OSS URL。任务工作器仅在 `task`/`all` 运行模式轮询并使用 `FOR UPDATE SKIP LOCKED` 认领任务；测试环境不启动后台轮询，而显式调用同一处理服务。

**未完成边界**：冷订单归档和历史资金账簿尚未具备逐商户对账完成标识、统一查询和下载验证。因此超 31 天不是“已支持的归档导出”，而是明确拒绝的 `MERCHANT_EXPORT_ARCHIVE_RETRIEVAL_REQUIRED`；在归档清单、订单快照和财务签字对账可共同验证前，不得改为返回部分历史文件。

### 5.4 `GET /finance/entries` 与实时范围关系

**需求：LED-01 至 LED-10。** 查询参数为 `entryType`、订单号/系统订单号、开始/结束资金发生时间、页码和页大小。每行必须返回：流水类型、商户订单号、系统订单号、原始金额、调整金额、更新后金额、变动时间、备注、关联对象类型和编号。负数必须保留符号；账户不存在关联订单时返回 `null`，UI 显示 `-`。

#### 5.4.1 P2 当前可调用查询契约

`GET /api/v1/merchant/finance/entries` 已实现，权限为 `merchant:finance:read`，且商户 ID 只能从服务端会话取得；请求携带 `merchantId` 等未声明字段会被严格 schema 拒绝。当前参数与默认值如下：

| 参数 | 默认值 / 校验 | 效果 |
|---|---|---|
| `entryType` | 空（全部）；仅允许六种账簿类型 | 按收款入账、退款扣减、人工正/负调账、提现冻结/释放筛选 |
| `orderNo` | 空；1–160 个字符 | 按关联订单的商户订单号、平台订单 UUID 或同商户关联单号精确筛选 |
| `occurredFrom`、`occurredTo` | 均为空；必须成对提供，ISO 8601 含偏移量，左闭右开 `[from,to)` | 按 `merchant_finance_entry.occurred_at` 筛选；结束时间必须晚于开始时间且不得晚于本次服务端 `asOf` |
| `page` | `1`，最小 `1` | 服务端偏移分页 |
| `pageSize` | `20`，范围 `1–200` | 返回真实 `pagination.total`，不是前端当前页计数 |

响应固定返回 `asOf`、`dataScope: "live"`、实际 `timeRange`、分页与条目。每个条目有 `entryId`、类型、商户/平台订单号（无订单时为 `null`）、`balanceBeforeFen`（原始金额）、`signedAmountFen`（调整金额）、`balanceAfterFen`（更新后金额）、发生/创建时间、备注及关联对象；所有金额均为带符号或可为负的整数分。`balanceAfterFen = balanceBeforeFen + signedAmountFen` 已由数据库约束保证。

当前限制：查询只覆盖 `merchant_finance_entry` 中迁移后新写入的实时事实，不含历史回放；对应导出已通过 `POST /merchant/exports` 的 `finance_entries` 类型实现，且只允许最近 31 天实时范围。

### 5.5 `GET /statistics/channel-success`

**需求：STAT-CH-01 至 STAT-CH-08。** 默认上海今日 `00:00:00` 至当前时刻，支持参考页面的快捷时间范围及手动起止时间。

```json
{
  "asOf": "2026-07-26T14:35:00+08:00",
  "timezone": "Asia/Shanghai",
  "summary": {
    "channelCount": 4,
    "orderCount": 1079,
    "requestedAmountFen": 72300000,
    "paidOrderCount": 265,
    "paidAmountFen": 17850000,
    "successRate": 0.245598
  },
  "items": [
    {
      "channelCode": "777",
      "channelName": "支付宝抗投",
      "orderCount": 635,
      "failedOrderCount": 527,
      "paidOrderCount": 108,
      "requestedAmountFen": 42000000,
      "paidAmountFen": 7632000,
      "merchantFeeFen": 1373760,
      "successRate": 0.170079
    }
  ]
}
```

风险标签不是前端猜测：后端必须返回 `successRateLevel: normal | low | critical | no_data` 和阈值版本。阈值数值在未获业务确认前不得硬编码为参考站点的未知阈值。

### 5.6 `GET /statements/daily`

**需求：STMT-01 至 STMT-09。** 按上海订单运营日聚合并返回连续日期序列。每行包含：日期、总订单数、成功订单数、未支付订单数、总金额、成功金额、未支付金额、成功订单手续费、成功订单商户应结算额、成功率、`asOf` 和账期状态。

`未支付 = 总计 - 成功` 的显示关系必须始终成立；失败、超时和关闭订单在内部状态拆分中保留，但在本表的“未支付”汇总内计入非成功订单。账期若未来需要冻结，必须额外返回 `statementState: preliminary | final | corrected`；在冻结规则得到业务确认前只能返回 `preliminary`，不得声称已完成财务关账。

### 5.7 `GET /statistics/channel-daily`

**需求：STAT-DAY-01 至 STAT-DAY-08。** 按订单运营日和通道聚合，支持通道筛选。每行返回：通道名称、通道编码、总订单数、成功订单数、成功率、订单总金额、成功总金额、商户手续费、商户总收入/应结算额。响应另行返回合计对象，合计成功率必须由合计数重新计算，不能平均各通道成功率。

### 5.8 P3 当前可调用契约（受本规格追踪）

下表记录已写入代码并有集成测试的统计契约；这是对上述**目标**契约的当前实现状态，不表示尚未列出的目标已完成。

| 端点 | 权限与强制范围 | 参数、默认值与校验 | 当前返回与口径 | 明确限制 |
|---|---|---|---|---|
| `GET /dashboard` | `merchant:statistics:read`；商户 ID 仅取服务端会话 | 无参数；上海今天 `00:00:00` 至服务端 `asOf` | `today`、`availableBalanceFen`、连续 15 个上海业务日 `incomeTrend`、`timezone`、`asOf`、`timeRange`、`dataScope: live`；金额来自订单快照，余额来自余额缓存 | 不含归档数据 |
| `GET /statistics/channel-success` | 同上 | `createdFrom` 和 `createdTo` 必须成对出现；缺省为今天起点至 `asOf`；左闭右开；最长 31 天；结束不得晚于 `asOf` | 通道与汇总均返回总/成功/未支付订单和金额、成功手续费、应结算额、成功率；空通道归为 `unknown/未知通道` | `successRateThresholdVersion: null` 且所有行 `successRateLevel: no_data`，表示阈值尚未获配置，禁止把它显示成风险结论 |
| `GET /statements/daily` | 同上 | `createdFrom`、`createdTo` 必须成对；都省略时为上海今天 `00:00:00` 至服务端 `asOf`，最长 31 天；`page` 默认 1、`pageSize` 默认 10、最大 200 | `generate_series` 补齐范围内零订单业务日；每行返回 `statementState: preliminary`、逐行 `asOf`、服务端 `pagination.total`，并满足 CAL-01 至 CAL-08 | 同步范围被限制为 31 天；归档/冻结账期未实现 |
| `GET /statistics/channel-daily` | 同上 | 同通用时间参数；可选 `channelCode`，空值表示全部（含 `unknown`） | 按当前统计区间对通道快照聚合，`summary.successRate` 由汇总原始计数重算 | 当前是区间通道简报；页面合计使用描述区，不是目标中的单独“编码为 -”表格行 |

所有四个端点使用同一会话商户范围、只读可重复读事务（dashboard、通道聚合）或单一实时聚合查询（日报），并拒绝客户端附加 `merchantId` 参数。

### 5.9 已有接口的目标补齐

| 接口/页面 | 目标补齐 |
|---|---|
| `GET /merchant/products` | 已返回当前商户的产品编码、名称、支付方式、限额、当前已发布费率和状态；支持产品编码、产品名称筛选和页码模式，历史订单继续使用订单快照。该接口不返回内部通道路由、供应商成本或凭证 |
| `GET/POST /merchant/withdrawals` | 已接入提现单号、状态、创建时间范围和页码筛选；列表返回审核时间、取消时间/取消原因、驳回时间/商户可见驳回原因和外部打款登记时间，且不返回收款账户敏感原文或平台内部备注。`exception` 没有原因字段来源，不能将取消原因或客户端文本冒充为异常原因 |
| 手动创单 | 仅在真实受控收款适配器、路由、限额、回调验证完成后开放。创建结果必须来自真实订单注册/调度链路；能力未就绪时明确失败关闭 |

### 5.9.1 提现列表当前契约（WDR-01 / WDR-02，已实现部分）

`GET /api/v1/merchant/withdrawals` 要求 `merchant:payout:read`，商户范围只从服务端会话主体取得；携带 `merchantId` 等未声明参数会被严格 schema 拒绝。它同时保留旧游标模式，新增页面使用的页码模式，二者不能混用。

| 参数 / 字段 | 默认值、校验与数据来源 | 效果 |
|---|---|---|
| `withdrawalNo` | 空；仅允许 1–96 位字母、数字、`.`、`_`、`-` | 精确筛选当前商户的提现单号 |
| `state` | 空（全部）；仅允许 `pending_approval`、`approved`、`manual_transfer_confirmed`、`cancelled`、`rejected`、`exception` | 严格按提现状态机筛选，不能用前端标签代替状态值 |
| `createdFrom`、`createdTo` | 均为空；必须成对提供 ISO 8601 含偏移量时间；范围为 `[from,to)` 且 `to > from` | 按 `settlement_application.created_at` 筛选；成对性错误返回 `INVALID_MERCHANT_WITHDRAWAL_LIST_REQUEST`，倒置/相等范围返回 `INVALID_MERCHANT_WITHDRAWAL_TIME_RANGE` |
| `page` | 缺省时不启用页码模式；提供时最小 1、最大 1,000,000 | 启用服务端偏移分页；不可与游标参数并用 |
| `pageSize` | 页码模式下默认 `20`，范围 `1–200`；不提供 `page` 时禁止单独传入 | 控制当前页条数；响应 `pagination.total` 为过滤后的真实总数 |
| `afterCreatedAt`、`afterWithdrawalId`、`limit` | 兼容旧调用；前两者必须成对，`limit` 默认 `50`、最大 `100` | 旧调用继续按 `createdAt DESC, id DESC` 游标翻页，不返回 `pagination` |
| `items[].approvedAt`、`manualTransferConfirmedAt` | 来自提现审核和外部人工打款登记事实；未发生为 `null` | 审核通过与人工确认打款分别可见，禁止把“已审核”显示成“已打款” |
| `items[].cancelledAt`、`cancellationReason` | 来自取消事实；未取消均为 `null` | 仅在取消时展示取消时间/原因；页面空值显示 `-` |
| `items[].rejectedAt`、`rejectionReason` | 来自正式驳回事实；未驳回均为 `null` | 仅在 `rejected` 时展示商户可见驳回时间/原因；不返回 `rejectionInternalNote` |
| `items[].externalPayoutState`、`externalPayoutRecordedAt` | 来自 `external_payout_record`；无外部登记为 `null` | 展示系统外打款登记状态/记录时间，不泄露外部付款参考号或收款账户原文 |
| `exception` 原因 | `exception` 没有原因字段或自动余额语义 | 页面必须显示 `-`；不得复用 `cancellationReason`、`rejectionReason` 或虚构文本 |

`POST /api/v1/merchant/withdrawals` 保持既有真实申请路径：`withdrawalNo`、已发布的 `payoutDestinationId`、整数分 `amountFen` 和 5–500 字符 `reason` 必填；需要近期 MFA 的 `merchant:payout:withdraw` 权限。申请会在余额行锁定的同一事务中写入提现申请、可提现余额变更和 `withdrawal_reserve_debit` 账簿行。

### 5.9.2 正式驳回当前契约（WDR-05，已实现并验证）

`POST /api/v1/manage/settlements/:applicationId/reject` 只允许平台主体且要求 `settlement:application:reject` 与近期 MFA；默认角色只授予 `platform.finance`、`platform.super_admin`。请求严格为 `{ reason, internalNote? }`：`reason` 经 `trim` 后为 5–500 字符、商户可见；`internalNote` 经 `trim` 后为 1–1000 字符、仅平台读取。未声明字段或不合法长度返回 `INVALID_SETTLEMENT_REJECTION_REQUEST`，不存在申请返回 `SETTLEMENT_APPLICATION_NOT_FOUND`。

```text
pending_approval -- reject --> rejected (terminal, reserve release once)
pending_approval -- approve --> approved --> manual_transfer_confirmed (terminal)
pending_approval/approved -- cancel (within existing rules) --> cancelled (terminal)
exception -- manual investigation only; no automatic ledger entry
```

`rejected` 仅能从 `pending_approval` 进入，且服务在锁定申请行后再次确认不存在 `external_payout_record`；任何其他前序状态返回 `SETTLEMENT_APPLICATION_REJECTION_STATE_INVALID`，有外部记录返回 `SETTLEMENT_APPLICATION_REJECTION_EXTERNAL_RECORD_EXISTS`。首次成功时，单一数据库事务写入 `rejectedAt/rejectedByUserId/rejectionReason/rejectionInternalNote`、使用 `withdrawal-release:<applicationId>` 作为幂等键追加一条不可变 `withdrawal_release_credit`、更新余额，并写入 `settlement.withdrawal_rejected` 审计事件。审计的 `afterSummary.releaseLedgerEntryId` 关联该账簿行并保留请求来源；理由和内部备注不得被后续重放覆盖。迁移 `060_settlement_application_rejection.sql` 以状态检查、事实完整性检查、长度检查和终态不可变触发器阻止重新打开或改写已驳回申请。

商户列表只下发 `rejectedAt`、`rejectionReason`；平台列表另可下发 `rejectionInternalNote` 给具备 `settlement:read` 的平台角色。商户端没有驳回写入口，平台端仅在待审批申请显示“驳回”按钮和商户可见理由/平台内部备注弹窗。余额释放后商户必须以新提现单号创建新申请，不能重开原申请。

### 5.9.3 产品与费率当前契约（RATE-01，已实现部分）

`GET /api/v1/merchant/products` 要求 `merchant:product:read`，商户范围只从服务端会话主体取得，且严格拒绝 `merchantId` 等未声明参数。接口返回的是**商户产品及其当前已发布费率**，不是内部通道路由目录；不得由该接口推断、公开或展示供应商成本、账户、路由优先级或凭证。

| 参数 / 字段 | 默认值、校验与数据来源 | 效果 |
|---|---|---|
| `productCode` | 空；1–64 位小写字母、数字、`.`、`_`、`-` | 精确筛选当前商户的产品编码 |
| `displayName` | 空；去除首尾空白后 1–96 字符 | 按产品名称不区分大小写包含查询；`%`、`_`、`\\` 作为普通字符转义，不可借通配符扩大含义 |
| `status` | 空（全部）；仅 `active`、`suspended`、`archived` | 按当前商户产品状态筛选；页面暂不暴露该高级筛选，但接口枚举受严格校验 |
| `page` | 缺省时不启用页码模式；提供时最小 1、最大 1,000,000 | 启用服务端偏移分页；不可与游标参数混用 |
| `pageSize` | 页码模式下默认 `10`，范围 `1–200`；单独提供时失败 | 返回真实 `pagination.total`；页面可选 10/20/30/50/100/200 |
| `afterProductCode`、`limit` | 兼容旧游标调用；`limit` 默认 50、最大 100 | 旧调用按产品编码升序翻页，不返回 `pagination` |
| `items[].pricing` | 仅选择当前产品最新的 `published` 费率版本；无发布版本时字段缺失 | 返回版本、商户费率基点、固定费、舍入规则、生效时间；页面将基点按固定两位百分比展示（如 `250 → 2.50%`），固定费仍按金额展示；历史订单仍使用订单快照，不用本字段重算 |
| `items[].minAmountFen`、`maxAmountFen` | 来自当前商户产品；上限缺失时 `maxAmountFen` 缺失 | 展示当前金额区间，金额存储为整数分 |

## 6. 页面与控件验收

### 6.1 仪表板（DASH）

| 需求 | 控件/数据 | 默认值与效果 | 验收 |
|---|---|---|---|
| DASH-01 | 刷新按钮 | 可用；重新请求完整 dashboard 响应 | 网络请求后 `asOf` 更新，不复用伪造时间 |
| DASH-02 | 今日收入、今日订单、成功率、余额卡 | 今日上海业务日；金额两位小数 | 数值与同范围统计接口可复算 |
| DASH-03 | 收入概览 | 成功金额、订单数、成功订单数 | 成功率分母明确为订单数 |
| DASH-04 | 近 15 日趋势 | 15 个连续业务日，含 0 值日期 | Tooltip 显示日期、收入、订单数 |
| DASH-05 | 订单趋势 | 总订单、成功订单、未支付订单、成功率 | `未支付 = 总计 - 成功` |
| DASH-06 | 余额 | 当前可提现余额及事实更新时间；无余额事实时更新时间为 `null`、页面显示 `-` | 仅来自余额读模型，显示其 `updatedAt`；不得使用订单时间、当前页面时间或静态文案伪造 |

### 6.2 订单管理（ORD）

| 需求 | 控件/列 | 默认值/约束 | 验收 |
|---|---|---|---|
| ORD-01 | 商户/系统订单号 | 空；可单独或联合查询 | 仅返回当前商户数据 |
| ORD-02 | 产品、通道、状态、通知状态 | 默认“全部” | 每个选项与后端枚举一一对应 |
| ORD-03 | 类型、补单、隔日通知 | 默认“全部” | 数据缺失时不展示为已支持 |
| ORD-04 | 创建/支付时间范围及快捷预设 | 初始为“创建时间 / 今天”；预设含今天、昨天、近三天、近七天、本周（周一开始）、本月、上月和自定义，可先选择作用于创建或支付时间 | 四个日期时间选择器按 `YYYY-MM-DD HH:mm:ss` 显示，提交带偏移量的 ISO 8601；快捷值按 `Asia/Shanghai` 只填充当前选中的创建或支付维度，并清空另一维度的预设范围；自定义时可手动同时填写两组时间；请求使用左闭右开区间，服务端拒绝超过 31 天或未成对的范围 |
| ORD-05 | 查询、重置、展开/收起 | 默认展开；收起时仅隐藏产品、通道、状态、通知状态、隔日通知和订单来源，保留快捷时间、四个时间、订单号、查询、重置和展开按钮 | 展开/收起不能改写任何筛选值；查询使用收起前已设置的隐藏条件；重置恢复文档默认值和展开状态 |
| ORD-06 | 导出当前筛选、导出任务、刷新状态、下载、取消 | 查询按钮旁默认可用；任务面板初始按创建时间倒序；下载仅完成且留存内启用 | `POST /merchant/exports` 固化所有订单筛选而非当前页；每商户仅 1 个活动任务；超 31 天明确拒绝归档未就绪；创建者只能下载自己任务，取消不生成部分文件 |
| ORD-07 | 表格列 | 本节 5.2 指定的全部字段 | 费率、手续费、支付时间均来自服务端 |
| ORD-08 | 订单详情 | 点击行操作打开抽屉/页面 | 展示事件线、通道快照、商户通知/对账/修复状态及通知尝试摘要，而非仅当前状态 |
| ORD-09 | 分页 | 默认 20；10/20/30/50/100/200 可选 | 返回真实总条数，页码不越界 |

### 6.3 资金变动记录（LED）

| 需求 | 控件/列 | 默认值/约束 | 验收 |
|---|---|---|---|
| LED-01 | 流水类型筛选 | 默认全部 | 覆盖入账、退款、调账、提现冻结和释放 |
| LED-02 | 订单号筛选 | 空 | 支持商户订单号和系统订单号 |
| LED-03 | 时间范围 | 默认空；两个日期时间选择器按本地 `YYYY-MM-DD HH:mm:ss` 显示、提交带偏移量 ISO 8601 | 按 `occurredAt` 左闭右开查询；开始/结束必须成对，页面不保留原始 ISO 文本输入 |
| LED-04 | 查询、重置 | 查询保持当前筛选；重置恢复类型、订单号、时间均为空并回到第 1 页 | 不残留隐藏筛选条件；开始/结束时间未成对或无效时服务端返回明确参数错误 |
| LED-05 | 列表列 | 类型、两类订单号、变动前余额、调整金额、更新后余额、时间、备注、关联对象 | 每行满足 CAL-10；订单不存在时显示 `-`，正向调整明确显示 `+`，负数保留符号 |
| LED-06 | 分页 | 默认 20；10/20/30/50/100/200 可选，最大 200 | `pagination.total` 来自同一条账簿查询，不由当前页推断 |
| LED-07 | 权限与数据范围提示 | 必须有 `merchant:finance:read`；页面明确“不可变资金账簿（实时范围）” | 不允许前端指定商户；无历史回放时不声称覆盖全部资金历史 |
| LED-08 | 导出当前筛选、导出任务、刷新状态、下载、取消 | 默认可用；未填时间时导出最近 31 天实时账簿 | `finance_entries` 异步任务固化当前筛选和不可变账簿行；每行可通过 `entryId`/关联对象回查；禁止前端只导出当前页和用余额倒推历史 |

### 6.4 通道成功率分析（STAT-CH）

| 需求 | 控件/数据 | 默认值/约束 | 验收 |
|---|---|---|---|
| STAT-CH-01 | 快捷时间范围 | 默认今天 | 切换后同步填充起止时间 |
| STAT-CH-02 | 手动起止时间 | 当日 00:00:00 至当前；共享范围控件按本地 `YYYY-MM-DD HH:mm:ss` 显示 | 请求以 ISO 8601（`Z` 或带偏移量）提交；不允许结束早于开始，且必须不晚于服务端 `asOf` |
| STAT-CH-03 | 总览卡 | 通道数、总订单、总金额、成功订单、成功金额、整体成功率 | 可由明细合计复算 |
| STAT-CH-04 | 通道卡/行 | 通道名、失败数、手续费、总订单、成功订单、成功率、总金额、成功金额、风险标签 | 通道名称来自历史快照 |

### 6.5 商户对账单（STMT）

| 需求 | 控件/列 | 默认值/约束 | 验收 |
|---|---|---|---|
| STMT-01 | 起止时间、查询、重置 | 本地实现默认上海今天 `00:00:00` 至当前 `asOf`；共享范围控件按本地 `YYYY-MM-DD HH:mm:ss` 显示；重置恢复同一默认值；这是与参考页“空”默认值的显式差异 | 起止时间按业务日解析，必须成对；仅返回范围内连续业务日 |
| STMT-02 | 表格列 | 日期、订单数、成功数、未支付数、总/成功/未支付金额、手续费、成功率、账期状态 | CAL-01 至 CAL-08 全部成立 |
| STMT-03 | 分页 | 默认 10 | 分页总数真实，空日期可保留为零行 |

### 6.6 通道简报（STAT-DAY）

| 需求 | 控件/列 | 默认值/约束 | 验收 |
|---|---|---|---|
| STAT-DAY-01 | 时间、通道筛选、查询、重置 | 默认今天、全部通道；共享范围控件按本地 `YYYY-MM-DD HH:mm:ss` 显示 | 与通道成功率分析使用相同运营日口径 |
| STAT-DAY-02 | 汇总行 | 通道名、编码、订单数、成功数、成功率、总/成功金额、手续费、收入 | 合计由原始总数重算，不平均百分比 |
| STAT-DAY-03 | 合计 | 仅一行，通道编码为 `-` | 合计与页面所有行、接口 `summary` 一致 |

### 6.7 提现与费率（WDR / RATE）

| 需求 | 控件/数据 | 默认值/约束 | 验收 |
|---|---|---|---|
| WDR-01（部分） | 提现单号文本框、状态下拉、创建开始/结束日期时间选择器、查询、重置、页码和每页条数 | 单号/时间默认空，状态默认全部，页码默认 1、每页 20；可选每页 10/20/30/50/100/200 | 页面以本地日期时间选择器采集、以含时区 ISO 8601 值请求服务端；查询回到第 1 页并回传所有可见筛选；重置清空四个筛选后回到第 1 页；时间必须成对且结束晚于开始 |
| WDR-02（部分） | 提现列表 | 单号、金额、状态、收款账户显示名、申请时间、审核/取消/驳回信息、外部打款登记状态/时间 | 审核时间与人工打款确认时间来自不同事实，不能互相替代；取消原因只在 `cancelled` 时显示；商户可见驳回原因只在 `rejected` 时显示；`exception` 尚无原因数据且页面显示 `-` |
| WDR-03 | 申请提现 | 金额、已发布收款账户、说明、幂等单号 | 余额扣减与资金账簿行同事务写入；需要近期 MFA 和提现权限 |
| WDR-04 | 平台撤销提现原因（商户只读数据来源） | 平台撤销弹窗的理由默认空，必填；输入经 `trim` 后为 5–500 字符；商户列表仅在 `cancelled` 状态展示 | `POST /manage/settlements/:applicationId/cancel` 只接受严格对象 `{ reason }`；要求 `settlement:application:cancel` 和近期 MFA。仅待审批，或审批后 12 小时内且尚无外部打款记录的申请可撤销。首次成功撤销在同一事务写入 `state/cancelledAt/cancelledBy/cancellationReason`、释放账簿余额并写入审计；重放只返回已取消事实，不能覆盖首次原因。无效请求返回 `INVALID_SETTLEMENT_CANCELLATION_REQUEST`；不允许的状态、超时窗口或外部打款记录分别返回对应 409 错误 |
| WDR-05 | 平台驳回提现（商户只读数据来源） | 平台弹窗的商户可见理由默认空、必填，`trim` 后 5–500 字符；内部备注默认空、可选，`trim` 后 1–1000 字符且绝不下发商户 | `POST /manage/settlements/:applicationId/reject` 要求 `settlement:application:reject` 和近期 MFA。仅无外部打款记录的待审批申请可驳回；首次成功同事务写 `rejected` 事实、一次释放账簿行和含账簿 ID/来源 IP 的审计。重放返回原事实，不能覆盖首个理由/内部备注或二次释放；原申请不能重开，商户须新建申请 |
| RATE-01（部分） | 产品编码/产品名称文本框、查询、重置、刷新、页码、每页条数、产品与费率列表 | 筛选默认空；页码默认 1、每页 10；可选每页 10/20/30/50/100/200 | 服务端仅返回当前会话商户的产品、限额、当前已发布商户费率与状态；页面将基点按固定两位百分比展示、固定费以金额展示；产品编码精确匹配、名称包含匹配并转义通配符；不公开内部通道路由、供应商成本或凭证 |
| RATE-02 | 手动创单 | 默认金额 10 元仅为 UI 默认值 | 能力未就绪时失败关闭，绝不写模拟成功订单 |

### 6.8 列表页通用工具栏（TBL）

这些控件来自参考清单第 4 节，适用于订单、资金流水、对账单、通道简报、提现和产品/费率等表格页面。它们只改变查询刷新或视觉呈现，不能改变服务端商户范围、筛选、统计口径、金额或导出范围。

| 需求 | 控件 | 默认值/约束 | 验收 |
|---|---|---|---|
| TBL-01 | 列表刷新 | 可用；保留当前完整筛选、页码和页大小 | 重新请求当前列表/统计；不能清空筛选、改写 `asOf` 后冒充同一结果，失败时保留原结果并显示可恢复错误提示 |
| TBL-02 | 表格密度 | 默认密度；紧凑、精简、默认、宽松仅调整行高 | 不触发业务写入或改变服务端请求；当前实现仅作用于当前页面展示层 |
| TBL-03 | 表格全屏 | 默认非全屏；进入/退出不改变数据 | 通过浏览器 Fullscreen API 切换；当前筛选、分页和列表数据保持不变，浏览器 `Esc` 或按钮可恢复正常视图；被浏览器拒绝时显示原因 |
| TBL-04 | 表格样式选项 | 斑马纹、边框、表头背景默认关闭；有操作列时“固定操作列”默认开启；表格默认限制为 60vh 高度 | 选项只改变展示；无操作列时不显示“固定操作列”；“不限制高度”只移除表格外层高度限制，不改变分页、筛选、数据权限或服务端请求；参考页中用途未知的空浮层不实现 |

## 7. 统计实现与性能要求

### 7.1 查询实现规则

1. 所有商户统计 SQL 必须先按商户 ID 限定，再做时间、通道和状态过滤；前端参数不得指定其他商户 ID。
2. 手续费与收入必须聚合订单快照 `merchant_fee_fen`、`merchant_settlement_fen`，不连接当前价格配置重算。
3. 通道统计按订单的通道快照分组；若旧订单无法确认通道，则归入 `unknown` 并在响应提供数量，不得静默丢弃。
4. 日报必须使用 `generate_series` 或等价实现补齐空业务日，避免图表和分页日期错位。
5. 分母为零的成功率返回 `null`，服务端同时返回原始计数；前端不得显示 `0%` 冒充真实成功率。
6. 每个统计响应都返回 `timezone`、`asOf`、`dataScope` 和实际使用的时间边界。

### 7.2 索引、缓存与容量

| 要求 | 目标 |
|---|---|
| 订单检索索引 | `(merchant_id, created_at DESC, id DESC)` 已有基础；新增支付时间、订单号、通道快照及常用筛选组合索引前必须以 `EXPLAIN ANALYZE` 证明 |
| 资金账簿索引 | 至少覆盖 `(merchant_id, occurred_at DESC, id DESC)` 和关联对象检索 |
| 聚合策略 | 近 31 天允许实时 SQL；长时间范围、导出或高频看板必须使用预聚合/缓存，并保留 `asOf` 与失效策略 |
| 缓存一致性 | 缓存不是财务事实来源；支付成功、退款、调账、提现冻结/释放后必须失效或增量更新相关商户/日期/通道聚合 |
| 导出 | 实时 31 天已采用持久化任务、`SKIP LOCKED` 工作器、一次性会话绑定下载令牌和 24 小时软删除文件；不能在 HTTP 请求线程中同步生成 CSV。归档导出仍阻断于对账未完成。 |

## 8. 实施顺序与依赖

| 阶段 | 交付 | 前置条件 | 完成门槛 |
|---|---|---|---|
| P1 | 订单投影补齐、订单筛选/分页/详情 | 订单迁移设计、历史回填策略 | ORD-DATA、ORD 全部通过 |
| P2 | 统一商户资金账簿和资金流水 | 余额变更点梳理完成；原子账簿写入、实时查询与商户页面已实现并验证 | LED 全部通过，历史回放后的逐商户余额对账为零差异 |
| P3 | 商户统计查询层 | P1 的支付时间、通道快照可用 | DASH、STAT-CH、STMT、STAT-DAY 全部通过 |
| P4 | 导出、冷热检索、异步任务 | 查询范围与归档索引可用 | 导出与页面筛选结果可复算 |
| P5 | 商户页面绑定与端到端验收 | 所有目标接口稳定 | 页面、接口、测试、文档矩阵无遗漏 |
| P6 | 真实手动创单 | 通道执行、回调验证、限额、告警已完成 | 真实受控订单闭环，不使用模拟成功 |

## 9. 验收与追踪矩阵

### 9.1 交付纪律

每次实现一个需求编号，必须在对应 PR/交付记录中填写：

| 字段 | 必填内容 |
|---|---|
| `Requirement ID` | 例如 `LED-04` |
| 实现位置 | 实际文件路径、类/函数/路由 |
| 数据来源 | 表、事件或聚合视图；说明是否实时/归档 |
| 测试位置 | 单元、集成、E2E、迁移或性能测试文件 |
| 执行证据 | 实际命令、工作目录、退出码、关键输出 |
| 页面证据 | 可复现操作路径、请求与响应样例；金额样例不得含真实敏感数据 |
| 文档状态 | `已实现并验证` / `未实现` / `阻断` |

没有测试证据的需求不得标为完成；接口字段、统计公式、默认值或状态枚举变更必须同步修改本文件和 [merchant-pages-control-inventory.md](./merchant-pages-control-inventory.md) 中相关说明。

### 9.2 当前实现追踪（P1-A / P1-B / P2 实时账簿 / P3）

本表只记录已经有真实代码和验证证据的细项；未列出的需求仍是**未实现**，不能因同属 P1、P2 或 P3 而视为完成。

| Requirement ID | 状态 | 实现位置 | 数据来源 / 行为 | 验证证据 |
|---|---|---|---|---|
| ORD-DATA-01 | 已实现并验证 | `db/migrations/054_merchant_order_paid_time_projection.sql`、`078_cold_payment_order_portal_projection_snapshot.sql`；`src/payments/payment-callback-settlement.service.ts`、`cold-archive.service.ts` | 成功回调事务写入 `payment_order.paid_at`；迁移按首个 `paid` 事件回填历史投影；归档时原样复制该展示事实，缺失历史值保持 `null` | `test/payment-order.integration.spec.ts`；`test/cold-archive.integration.spec.ts`：真实冷热库快照断言 |
| ORD-DATA-02 | 已实现并验证 | `src/merchant/merchant-order-catalog.repository.ts` | 服务端以 `COALESCE(paid_at, 首个 paid 事件)` 取得有效支付时间，再计算 `paymentDurationSeconds`；列表、支付时间筛选和总数查询共用该事实；两者皆无时为 `null` | `test/console-portal-auth.integration.spec.ts`：订单列表/详情，以及“投影为空、事件存在”的支付时间筛选与真实总数断言通过 |
| ORD-DATA-03 | 已实现并验证 | `db/migrations/055_payment_order_channel_source_snapshot.sql`、`078_cold_payment_order_portal_projection_snapshot.sql`；`src/payments/payment-route-selection.repository.ts`、`cold-archive.service.ts` | 通道账户路由在订单注册时写入不可变 `channelCode`、`channelName`；归档只复制订单冻结值，直连供应商路由和无法可靠回填的历史订单保持 `null`/未知 | `test/payment-order.integration.spec.ts`；`test/cold-archive.integration.spec.ts`：真实冷热库通道快照断言 |
| ORD-DATA-04（部分） | 部分实现并验证 | 同上；`src/payments/payment-order.repository.ts`、`cold-archive.service.ts` | 当前真实注册路径固定写入 `api`；字段仅允许 `api`、`manual_test`、`test`。归档保持原始来源，不根据当前配置推断；手动测试/测试订单创建路径尚未开放 | 订单快照、商户筛选和冷热库归档集成验证通过 |
| ORD-DATA-06 | 已实现并验证 | `db/migrations/056_payment_order_notification_delivery_projection.sql`、`078_cold_payment_order_portal_projection_snapshot.sql`；`src/merchant-notifications/merchant-notification.service.ts`、`cold-archive.service.ts` | 首次送达时间由不可变尝试结果回填；真实送达成功事务同步写入 `notificationDeliveredAt` 投影，归档保留原始值 | `test/merchant-notification.integration.spec.ts`；`test/cold-archive.integration.spec.ts`：真实冷热库通知时间断言 |
| ORD-DATA-07 | 已实现并验证 | `src/merchant/merchant-order-catalog.repository.ts` | 服务端按 `Asia/Shanghai` 比较支付日与首次送达日，返回并筛选 `isCrossDayNotification` | `test/console-portal-auth.integration.spec.ts`：同日与跨日订单正反向筛选通过 |
| ORD-01 | 已实现并验证 | `src/merchant/merchant-order-catalog.controller.ts`、`merchant-order-catalog.repository.ts` | `merchantOrderNo`、`platformOrderId` 与通用 `orderNo`（自动识别 UUID）均限定当前会话商户 | 订单列表的跨商户 404 / 参数篡改 400 集成验证通过 |
| ORD-02（部分） | 部分实现并验证 | `merchant-order-catalog.controller.ts`、商户订单页 | 产品、通道、支付状态（页面可多选）、商户通知状态、订单来源和隔日通知均使用服务端枚举；**补单尚未实现** | `test/console-portal-auth.integration.spec.ts`：重复 `orderStatus` 参数查询已支付与待支付订单的 2 条结果通过；商户前端类型检查通过 |
| ORD-04 | 已实现并验证 | `merchant-order-catalog.controller.ts`、商户订单页 | 支持创建/支付时间区间，左闭右开、最大 31 天；快捷预设含今天、昨天、近三天、近七天、本周（周一至今）、本月、上月和自定义，可选择作用于创建时间或支付时间；页面使用四个日期时间选择器并提交含偏移量的 ISO 8601 | 不完整支付区间返回 400；30 天支付区间查询、商户前端类型检查与生产构建通过 |
| ORD-05 | 已实现并验证 | `views/merchant/orders/index.vue` | 默认展开；收起仅隐藏高级筛选，不清空条件；切换“作用时间”后快捷范围只作用于当前维度并清空另一维度预设范围 | `views/merchant/orders/index.spec.ts` 覆盖收起/展开与创建/支付范围互斥；商户前端测试、类型检查、生产构建和根 lint 通过 |
| ORD-06、LED-08、EXP-ORD-01 至 EXP-ORD-07、AT-09（实时范围） | 已实现并验证 | `061–063_merchant_export_*.sql`、`merchant-export.service.ts`、`merchant-export.worker.ts`、商户/平台导出控制器、订单/资金页与 `portal-catalog.ts` | 完整筛选在可重复读事务固化为不可变行快照；每商户仅 1 个活动任务；工作器使用 `SKIP LOCKED` 异步生成 UTF-8 BOM CSV；会话绑定一次性令牌、平台审计 MFA、24 小时软删除、撤销、取消和永久审计全部受服务端约束。当前 `dataScope` 仅为 `live`，超 31 天归档请求明确拒绝。 | `pnpm exec vitest run test/console-portal-auth.integration.spec.ts`：6/6，覆盖订单/资金快照、活动任务上限、跨商户隔离、一次性下载、平台审计下载、撤销、取消、软删除和审计；订单/资金商户前端单测覆盖导出控件 |
| ORD-07（部分） | 部分实现并验证 | `merchant-order-catalog.repository.ts`、商户订单页 | 已展示订单号、产品、通道快照、来源、金额、支付/通知状态、费率、手续费、创建/支付时间、支付耗时和隔日标识；**补单待投影** | 后端集成测试与商户页类型检查通过 |
| ORD-08 | 已实现并验证 | `MerchantOrderCatalogRepository.findForMerchant`、`portal-catalog.ts`、商户订单页详情抽屉 | 详情基于当前商户订单快照和不可变事件，展示事件线、支付时间/耗时、通道快照、商户通知状态、对账状态、修复状态、通知送达时间和通知尝试摘要；不返回敏感回调报文、密钥或通道凭证 | `test/console-portal-auth.integration.spec.ts` 断言商户范围详情的通知、对账、修复状态和通知摘要；商户前端类型检查与生产构建通过 |
| ORD-09（部分） | 部分实现并验证 | `merchant-order-catalog.controller.ts`、`merchant-order-catalog.repository.ts`、商户订单页 | 页码默认 1、页大小默认 20、最大 200，后端精确 `total`；支付时间筛选的列表与总数共用订单投影/首个成功事件的回退口径；UI 已提供 10/20/30/50/100/200 | `test/console-portal-auth.integration.spec.ts`：页码和“投影为空、事件存在”时 `total=1` 的集成断言通过 |
| RATE-01 | 已实现并验证 | `merchant-product-catalog.*`、`partner-portal.service.ts`、`portal-catalog.ts`、`partner-portal.ts`、`views/merchant/products/index.vue`、`views/partner/rates/index.vue`、`views/portal/format.ts` | 商户可按产品编码、产品名称查询产品、限额和状态，并从 `GET /merchant/products/channel-rates` 读取当前可达业务通道的编码、名称、运营费率与固定费；渠道端只读名下业务通道成本费率，代理端只读归属商户可达通道的代理费率。渠道/代理响应以 `current_config` 优先、无配置时才使用 `historical_snapshot`，任何端均不返回内部路由 ID、供应商连接、凭证或其他端费率。产品列表默认第 1 页/10 条且返回真实总数，名称筛选转义 SQL 通配符。 | `pnpm exec vitest run test/console-portal-auth.integration.spec.ts` 6/6：商户可达通道运营费率、渠道成本费率、代理费率、历史快照冻结与会话范围均通过；商户、代理、渠道前端类型检查与生产构建均通过 |
| WDR-01、WDR-02（部分） | 部分实现并验证 | `merchant-settlement.controller.ts`、`settlement.service.ts`、`portal-catalog.ts`、`views/merchant/finance/index.vue` | 当前会话商户可按提现单号、六种真实状态和创建时间范围查询；页面使用页码模式，默认第 1 页/20 条并显示真实总数；返回审核、取消、正式驳回和外部打款登记事实，不返回收款账户原文、外部参考号或内部备注；已取消项回显真实撤销原因，已驳回项回显真实商户可见原因；仅 `exception` 保持 `-` | 隔离测试库已迁移至 `060`；`pnpm vitest run test/settlement.integration.spec.ts` 8/8 通过页码、组合筛选、真实总数、取消/驳回原因回显、内部备注隔离和非法时间范围；根与商户前端类型检查、商户生产构建通过 |
| WDR-04 | 已实现并验证 | `manage-settlement.controller.ts`、`SettlementService.cancelWithdrawal`、`payment-platform.ts`、`views/operations/settlements/index.vue` | 平台撤销对理由执行服务端严格 schema（`trim` 后 5–500 字符），页面默认空且必填；首次撤销将原文写入取消事实和审计，账簿释放仍在同一交易内；已取消请求幂等返回而不覆盖历史原因，商户只读列表据此展示 | 空库迁移后 `pnpm vitest run test/settlement.integration.spec.ts` 8/8 覆盖理由 400、有效撤销、商户回显、审计原文、余额释放和幂等不可覆盖；根与商户前端类型检查、商户生产构建通过 |
| WDR-05 | 已实现并验证 | `060_settlement_application_rejection.sql`、`manage-settlement.controller.ts`、`SettlementService.rejectWithdrawal`、`payment-platform.ts`、`views/operations/settlements/index.vue` | `rejected` 是独立终态；仅待审批、无外部打款登记可迁移。平台独立驳回权限和近期 MFA 受控，商户可见理由与平台内部备注隔离；首个终态冻结理由和账簿释放，`exception` 不自动动账 | `pnpm vitest run test/settlement.integration.spec.ts` 8/8：并发驳回仅一条释放账簿行、余额 `8500→6500→8500`、终态不可修改、审批/取消拒绝、审计关联账簿 ID/来源、商户不返回内部备注、路由 400/403/201 通过；根与商户前端类型检查通过 |
| LED-01 至 LED-08（实时范围，部分） | 部分实现并验证 | `db/migrations/058_merchant_finance_entry_ledger.sql`、`059_merchant_finance_read_access.sql`、`061–063_merchant_export_*.sql`；`merchant-finance-catalog.*`、`merchant-export.service.ts`、`views/merchant/finance/entries.vue` | 账本写入不可变类型、带符号调整额、余额前后快照、关联对象、事件/幂等键、发生时间和备注；实时查询、服务端分页和 31 天异步全量导出均强制会话商户范围；导出快照不从当前余额倒推。 | `pnpm exec vitest run test/console-portal-auth.integration.spec.ts` 6/6 覆盖资金导出、商户隔离、取消与软删除；账簿写入回归仍由支付/结算集成测试覆盖 |
| AT-01（账本部分） | 部分实现并验证 | `PaymentCallbackSettlementService.recordVerifiedPaidCallback` | 同一回调重试只创建一条 `collection_credit` 账簿行；金额冲突的回调不创建账簿事实 | `test/payment-order.integration.spec.ts`：回调并发/重试、冲突回滚及账本条数断言通过 |
| AT-06（账本部分） | 部分实现并验证 | `SettlementService.requestWithdrawal`、`SettlementService.cancelWithdrawal`、`SettlementService.rejectWithdrawal` | 提现冻结、取消释放和正式驳回释放都在交易内写账簿行，余额前后快照可复算；取消和驳回理由分别写入相应事实和审计，幂等重放不可覆盖 | `test/settlement.integration.spec.ts`：冻结 `8500→2500`、取消 `8500→6500→8500`、并发驳回 `8500→6500→8500`、理由/内部备注隔离、审计账簿关联及重放不可覆盖断言通过 |
| AT-07（账本部分） | 部分实现并验证 | `SettlementService.recordManualRefund`、`SettlementService.recordManualAdjustment` | 退款和人工调账分别写负数账簿行；调账理由留存；账簿禁止更新/删除 | `test/settlement.integration.spec.ts`：退款 `2500→-6000`、调账 `8500→7250`、不可变触发器断言通过 |
| AT-09（实时范围） | 已实现并验证 | `MerchantExportService.createForMerchant`、`processNextQueuedTask`、下载令牌路径 | 同一事务中创建规范化筛选、`asOf`、列版本、哈希和不可变行快照；CSV 元数据与任务详情可回查，且不只导出当前页 | `test/console-portal-auth.integration.spec.ts`：快照行数、哈希、CSV 元数据、敏感列排除、下载/审计与租户隔离断言通过 |
| DASH-01、DASH-02、DASH-03、DASH-05、DASH-06（部分） | 部分实现并验证 | `merchant-statistics.*`；`views/merchant/dashboard/index.vue` | 当前会话商户的今日运营聚合、余额与余额事实更新时间、收入/订单/未支付数、成功率与刷新按钮均来自服务端；`asOf`、上海时区和实时数据范围均展示；无余额行的更新时间返回 `null` | `test/console-portal-auth.integration.spec.ts`：dashboard 订单、金额、费率快照、余额及更新时间、15 日零值趋势断言通过；根与商户前端类型检查、商户生产构建通过 |
| DASH-04 | 已实现并验证 | `views/merchant/dashboard/index.vue` | 后端保证连续 15 个业务日和零值日期；ECharts 双轴趋势图与 Tooltip 展示业务日、应结算额、订单/成功/未支付数，同时保留可核对明细表 | 商户生产构建与类型检查通过；接口零值趋势由集成测试验证 |
| STAT-CH-01 至 STAT-CH-03 | 已实现并验证 | `merchant-statistics.controller.ts`、`merchant-statistics.repository.ts`、`views/merchant/statistics/index.vue` | 默认今天；提供今天、昨天、前天、近三天、近七天、本周（周一起）、本月、上个月、手动时间、查询/重置/刷新与六张真实汇总卡；共享时间范围按本地秒级格式显示 | `views/merchant/statistics/index.spec.ts` 覆盖日期时间范围控件；商户前端类型检查与生产构建通过；接口统计口径由集成测试验证 |
| STAT-CH-04（部分） | 部分实现并验证 | 同上 | 通道按订单快照聚合并展示总/成功/未支付订单、金额、手续费、应结算额与成功率；旧订单无快照归为 `unknown` | DEC-02 已确认默认无风险阈值；接口返回 `no_data` 与空阈值版本，页面不显示风险标签 |
| STMT-01、STMT-02（部分） | 部分实现并验证 | `MerchantStatisticsRepository.dailyStatements`、统计页“商户日报” Tab | 上海业务日连续序列、零值日、CAL-01 至 CAL-08、动态 `preliminary`、`asOf` 均由后端返回；前端表格展示金额与成功率 | DEC-01 已确认不提供 `final` 冻结账期；仅实时库，最长同步 31 天，归档日报须先完成 DEC-04/DEC-06 闭环 |
| STMT-03 | 已实现并验证 | `merchant-statistics.controller.ts`、`MerchantStatisticsRepository.dailyStatements`、统计页 | API 默认第 1 页/10 条、最大 200，返回由连续业务日序列计算的真实 `total`；页面将翻页与每页条数回传服务端 | `test/console-portal-auth.integration.spec.ts`：默认页与第 2 页（每页 2 条、连续 4 日）均验证通过 |
| STAT-DAY-01、STAT-DAY-02 | 已实现并验证 | `MerchantStatisticsRepository.channelDaily`、统计页“通道简报” Tab | 时间、当前统计范围内真实通道目录、查询、重置、真实汇总和通道明细均已接入；总成功率由汇总计数重算 | 当时间范围内无订单时，通道目录为空且按“全部通道”查询，不显示伪造选项 |
| STAT-DAY-03 | 已实现并验证 | `views/merchant/statistics/index.vue` | 响应独立 `summary` 由原始汇总计数计算；页面在通道简报表末尾渲染唯一“合计 / -”行，成功率不平均通道百分比 | 商户前端类型检查与生产构建通过；汇总口径由接口集成测试验证 |
| DOC-01 | 已实现并验证 | `docs/merchant-pages-parity-matrix.md` 第 0.1 节；`scripts/verify-merchant-parity-docs.mjs`；`package.json` | 参考清单第 2–17 节的 47 个控件分组均有规格需求、明确范围排除或未知/决策边界；脚本拒绝缺失的来源标题、矩阵行或关键门禁编号 | `pnpm verify:merchant-parity-docs`：47 个分组通过；`pnpm lint`、根与商户前端类型检查、商户生产构建均通过 |
| TBL-01 至 TBL-04 | 已实现并验证 | `views/merchant/components/merchant-table-toolbar.vue`；订单、资金流水、日报、通道简报、提现、产品费率页面 | 共享组件保留当前刷新条件，提供四级密度、浏览器全屏、斑马纹/边框/表头背景、条件化固定操作列和解除 60vh 高度限制；失败保留既有列表并显示错误 | `merchant-table-toolbar.spec.ts` 覆盖刷新、密度、失败保留、固定操作列条件、解除高度限制；商户前端测试 6 个文件、15/15，类型检查、生产构建和根 lint 通过 |
| 其余 ORD / LED 历史回放与归档导出 / WDR（仅 `exception` 人工处置）/ RATE（仅手动创单），以及未列出的 DASH / STAT / STMT 历史细项 | 外部门禁或缺少真实来源 | — | 历史资金账簿回放、逐商户余额差异对账、冷热归档导出需要 DEC-06 的可验证历史原始事实和财务签字；真实手动创单需要 DEC-05 的供应商适配、回调契约和演练授权。`exception` 当前只读、无自动动账，须有真实外部打款异常来源及人工处置流程后才开放写操作；内部通道路由不属于门户可见能力，已由服务端禁止下发。不得用当前实时范围替代。 | — |

每次进入新开发阶段，必须先更新本表，再同步修改第 5–8 节的契约/控件说明、代码与测试。若实现状态从“部分”改为“已实现并验证”，必须补齐所有明确列出的待实现字段和对应验收证据。

### 9.3 最小验收案例

| 编号 | 场景 | 必须证明的事实 |
|---|---|---|
| AT-01 | 支付成功回调重复投递 | 订单、账簿、余额、通知任务均只产生一次有效变更 |
| AT-02 | 订单手续费与收入 | 订单快照、订单列表、通道简报、日报的手续费与收入一致 |
| AT-03 | 跨日支付/跨日通知 | `paidAt`、支付耗时和隔日通知标记正确，不改变创建日统计归属 |
| AT-04 | 失败/超时/关闭订单 | 计入总订单和未支付，不计入成功金额、手续费和收入 |
| AT-05 | 零订单通道和零订单日期 | 成功率为 `null`，趋势日期不缺失，UI 不误显示 0% 成功率 |
| AT-06 | 提现申请、取消与正式驳回 | 冻结/释放金额产生对应账簿行，余额前后可复算；首次有效取消或驳回理由同时写入各自事实和审计，驳回审计关联释放账簿 ID，重放不得覆盖 |
| AT-07 | 人工调账 | 正负调账不可变、有原因、有审计记录并反映在流水 |
| AT-08 | 两个商户并发查询 | 任意参数篡改均不能读取或聚合另一个商户订单/资金 |
| AT-09 | 导出一致性 | 同一 `asOf`、同一筛选下导出总数、金额、手续费与列表/统计一致 |
| AT-10 | 冷热边界 | 归档订单在指定范围内只计一次；无法覆盖时明确 `dataScope` |
| AT-11 | 31 天边界与翻页 | 时间范围、页码、页大小和空页均按接口契约失败或返回正确结果 |
| AT-12 | 实际收款未启用 | 手动创单与支付 API 失败关闭，未创建虚假成功订单或虚假资金流水 |

### 9.4 七视角上线复核

| 检查点 | 状态 | 要求 |
|---|---|---|
| 架构边界 | 已处理（P3） | 统计读模型仅查询订单快照和余额缓存，不反向修改订单或余额事实 |
| 租户隔离 | 已处理（P2/P3） | 服务端从会话注入商户 ID；统计和账簿严格 schema 均拒绝 `merchantId`，集成测试已覆盖参数篡改与跨商户订单查询 |
| 金额正确性 | 已处理（P2/P3） | 全程整数分；账簿以数据库约束强制余额恒等，订单费率/手续费/应结算额仍按快照聚合；集成测试对账本余额和成功率均有复算 |
| 幂等与并发 | 已处理（P2 写入内核） | 回调、提现重试使用关联事实与幂等键约束，余额行锁与账簿行同事务；导出任务仍待 P4 |
| 审计与追溯 | 部分实现并验证 | 新发生的回调、退款、调账、提现冻结/释放可定位关联事实且账簿不可变；商户查询和历史回放仍待 P2 后续 |
| 历史与归档 | 后续优化 | P3 显式返回 `dataScope: live`，未伪装为完整历史；冷热合并仍待 P4 |
| 性能容量 | 部分实现并验证 | [10 万订单四端 API 基准](./merchant-api-performance-report-20260727.md) 在 4 并发、每场景 20 次请求下覆盖 68 个读 API，所有 API P95 小于 1,000ms；代理日报 P95 790.01ms，代理费率 P95 952.63ms。报告保留全部慢查询证据；大范围预聚合、缓存、归档和异步策略仍待实施。 |
| 安全 | 已处理（P2/P3） | 客户端永远不可信：独立账簿读取权限、会话主体范围、严格参数校验和无敏感通道凭证返回均已处理 |
| 运维 | 待实施 | 聚合失败、导出失败、余额对账差异均有日志、指标和告警 |
| 用户体验 | 待实施 | 无数据、统计延迟、范围超限、失败原因均可理解且可恢复 |
| 管理员操作 | 部分实现并验证 | 调账、提现申请/取消写入既有审计与账簿事实；审核、外部打款与商户流水可视化的完整闭环仍待验收 |
| 交付可信度 | 部分实现并验证 | 后端类型检查、lint、生产编译，前端类型检查、6 个测试文件/15 个控件测试和三端生产构建，以及 10 万订单性能报告均已有证据；冷归档展示快照与 schema 契约测试通过，跨库归档集成测试 5/5 和非供应商 PostgreSQL 回归 27 个文件/126 项测试已实际通过。外部门禁（DEC-04 至 DEC-06）仍不能被当作已验收功能。 |

## 10. 已确认的业务决策与外部门禁

以下规则已于 2026-07-28 接受推荐默认；其中标为“外部门禁”的项目并非待确认，而是在没有真实可审计前提时必须保持关闭：

| 编号 | 已确认规则 | 当前约束 | 对实施的影响 |
|---|---|---|---|
| DEC-01 | 仅动态 `preliminary`，返回 `asOf`，不提供 `final` 冻结账期 | 已实现 | 未来结账必须另立规格、迁移与回放测试 |
| DEC-02 | 后端配置化；默认不显示主观风险标签 | 已实现：无阈值时 `no_data` | 后台配置功能不能推断默认数值 |
| DEC-03 | 不开放补单、测试冲正、未出码筛选或映射 | 已实现为明确关闭 | 不得以参考页面名称杜撰业务状态 |
| DEC-04 | 近 31 天同步；超期仅异步、可验证归档检索 | 外部门禁：当前超期请求明确拒绝 | 需要已验证归档范围、异步任务与 DEC-06 对账闭环 |
| DEC-05 | 完成真实执行与安全演练后才开启 | 外部门禁：执行闸门关闭 | 没有真实适配器/回调/演练授权时不得手动创单 |
| DEC-06 | 仅回放可验证原始事实；差异阻断；期初余额需财务签字 | 外部门禁：没有已授权历史来源 | 禁止由当前余额反推并开放历史账簿/归档导出 |

## 11. 变更控制

1. 修改任何统计公式、状态含义、默认时间范围、字段名称或导出列时，必须创建规格变更记录并说明旧口径为何不再正确。
2. 先修改本规格和相关验收案例，再修改代码、接口、页面和测试；不能通过改测试隐藏与规格不一致的问题。
3. 新增页面控件必须增加需求编号、默认值、数据来源、权限、异常效果和验收案例。
4. 任何未实现能力必须在页面显示明确的不可用原因或不展示入口；不得使用演示数据冒充已完成能力。
5. 当第 9 节全部需求均有真实验证证据后，才可将本规格标记为“已完成并通过验收”。
