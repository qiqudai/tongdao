# 聚合支付平台数据库设计（评审稿）

## 1. 结论与边界

不建议在第一阶段按商户分库或一开始拆成 `order_00` 至 `order_15` 等水平分片。这样会让跨商户运营、结算、对账和事故排查复杂化，却没有已验证的容量收益。

上线实现是在同一受控 PostgreSQL 环境内按 schema、表空间或受控分区隔离数据职责与生命周期；不以独立冷库数据库作为正式边界。`038_same_database_cold_data.sql` 已建立不可变 `cold_data` schema，归档服务默认使用它；跨数据库归档只保留为迁移兼容原型。

| 数据库 | 责任 | 保留策略 | 是否可横向分片 |
|---|---|---|---|
| `pay_control` | 租户、用户、角色、应用、产品、供应商、通道、费率、风控、结算配置、审计目录 | 永久保留 | 初期否 |
| `pay_tx_live` | 近 90 天收款/玩家代付订单、所有未终态订单的活动工作记录、回调、通知、Outbox、对账处理中数据、全局订单索引、代付额度冻结 | 热存 90 天；非终态订单保留最小工作上下文 | 初期否；后续可按虚拟分片扩展 |
| `pay_finance` | 商户收款应结算、玩家代付垫付款应收、结算申请、审批、外部打款登记和对账状态 | 永久保留 | 初期否 |
| `pay_tx_cold`（同一受控 PostgreSQL） | 超过 90 天的订单、运行日志及关联记录的冷数据快照 | 永久保留；仅超管可查询/恢复，全部审计 | 初期否 |

`pay_control` 与 `pay_tx_live` 是支付主链路；`pay_finance` 是独立的商户往来**计数**与外部商户结算打款登记域；同一受控 PostgreSQL 中的 `pay_tx_cold` 仅承担历史查询与恢复，访问和恢复只允许超管并必须审计。上游结算到平台、平台向商户的实际结算打款都发生在系统外；但玩家代付是平台垫付并调用上游代付通道的独立执行链路。收款成功只能产生可审计的“平台应付商户”计数，玩家代付成功只能产生可审计的“商户应还平台”计数，任何一方都不能被界面或任务伪装成“钱已到账”。

`pay_finance` 的商户结算计数与玩家代付必须分开：前者是平台应付商户，后者是平台垫付后商户应还平台。平台默认额度与商户额度覆盖、按日轧差、银行卡/支付宝收款人、配置化风控和不可变冲正规则均已确认；首期不接入上游代付通道，因此可以完成代付数据模型与权限设计，但不得发布真实出款接口或任务。完整边界见 [business-scope.md](business-scope.md)。

## 2. 已确认业务决策

| 决策 | 已确认规则 | 设计影响 |
|---|---|---|
| 币种 | 仅人民币（CNY/RMB） | 所有交易金额用 `amount_fen BIGINT`；`currency` 固定为 `CNY`，不实现汇率与多币种账本。 |
| 商户资金 | 实时计数、系统外结算 | 上游先结算至平台；平台实际向商户打款不由本系统调用或执行。支付成功后以 Outbox 创建不可变的商户应结算计数分录；外部打款仅能经审批后人工确认，必要事实为商户、金额、时间和处理人，不要求凭证或外部流水号。 |
| 热订单 | 90 天 | 所有超过 90 天的订单完整快照写入同一受控 PostgreSQL 的永久 `cold_data` 域；仅超管在近期 MFA 后可查询/恢复，且每次读取审计。热库删除未启用。 |
| 时间 | UTC 存储、UTC+8 展示 | 所有业务和审计时间使用 `TIMESTAMPTZ` 写入 UTC；前端与默认日结按 UTC+8 展示/计算，并记录日界线版本。 |
| 审批 | 仅结算审批 | 商户申请先冻结并待财务/超管在近期 MFA 后审批；人工确认不要求额外的第二人、凭证或外部流水号，但必须审计。 |
| 玩家代付 | 默认关闭、平台额度+商户覆盖、按日轧差 | 受理时原子冻结有效额度；成功转商户欠款，失败释放，退回以冲正分录恢复；首期无上游通道，真实出款保持关闭。 |
| 部署与保留 | 中国部署、UTC 存储 | 订单/运行日志热存 90 天后移入永久冷库；身份、收款人密文、财务、结算凭证、配置和审计永久保存。 |
| 容量 | 单商户峰值不超过 500 TPS | 首期不按商户水平分库，但将订单路由/归档做成可扩展边界。 |
| 预付与核销 | 第二版 | V1 不创建预付、核销业务表和菜单。 |

## 3. 多租户与金额规则

- 所有业务表必须带 `merchant_id`；代理相关表还带 `agent_id`。服务端从登录主体或 API 凭据解析租户，前端传递的商户 ID 只能作为筛选条件，不能作为授权依据。
- 主键使用应用生成的 UUIDv7；不要使用可预测递增订单号作为唯一安全标识。
- 金额使用 `BIGINT amount_fen`（分），`currency` 固定为 `CNY`。禁止使用浮点数保存金额或费率计算结果。
- 费率配置保留 `rate_bps`、`fixed_fee_fen` 和舍入规则；订单保存下单瞬间的费率、成本、利润快照，之后修改费率不得改写历史订单。
- 所有时间字段均为 `TIMESTAMPTZ`，服务端以 UTC 写入。UTC+8 只是前端及默认业务日显示/计算策略，绝不能把带时区时间先格式化再回写数据库。
- API 密钥、登录密码、补单二次验证凭据只保存不可逆哈希；供应商密钥、TG Token、银行敏感字段只保存密钥管理服务引用或密文，不保存明文 JSON。

## 4. 核心实体关系

```mermaid
erDiagram
  MERCHANT ||--o{ MERCHANT_APP : owns
  AGENT ||--o{ MERCHANT : refers
  PRODUCT ||--o{ MERCHANT_PRODUCT : enabled_for
  PRODUCT ||--o{ ROUTING_RULE : routes
  SUPPLIER ||--o{ INTEGRATION_VERSION : supplies
  INTEGRATION_VERSION ||--o{ CHANNEL_ACCOUNT : configures
  CHANNEL_ACCOUNT ||--o{ ROUTING_RULE : receives
  MERCHANT_APP ||--o{ PAYMENT_ORDER : creates
  PAYMENT_ORDER ||--o{ PAYMENT_ATTEMPT : retries
  PAYMENT_ORDER ||--o{ ORDER_EVENT : changes
  PAYMENT_ORDER ||--o{ NOTIFICATION_DELIVERY : notifies
  PAYMENT_ORDER ||--o{ REPAIR_REQUEST : may_require
  PAYMENT_ORDER ||--o{ RECONCILIATION_ITEM : reconciles
  PAYMENT_ORDER ||--o{ MERCHANT_POSITION_ENTRY : accrues
  MERCHANT_APP ||--o{ PAYOUT_ORDER : requests
  PAYOUT_ORDER ||--o{ PAYOUT_ATTEMPT : retries
  PAYOUT_ORDER ||--|| MERCHANT_ADVANCE_RESERVATION : freezes
  MERCHANT ||--o{ MERCHANT_POSITION_ENTRY : owns
  SETTLEMENT_APPLICATION ||--o{ EXTERNAL_PAYOUT_RECORD : records
```

## 5. 表结构目录

### 5.1 `pay_control`：配置、身份与权限

| 表 | 核心字段与约束 | 说明 |
|---|---|---|
| `merchant` | `id`, `merchant_no UNIQUE`, `status`, `agent_id`, `settlement_profile_id`, `payout_enabled` | 商户开户主体；代付默认 `false`，禁止物理删除。 |
| `merchant_app` | `id`, `merchant_id`, `app_id UNIQUE`, `status`, `api_key_hash`, `signing_key_version` | 外部 API 应用；密钥可轮换。 |
| `agent` | `id`, `agent_no UNIQUE`, `parent_agent_id`, `status` | 一级代理；`041_agent_single_level_only.sql` 拦截新建/父级变更，`042_validate_agent_single_level_only.sql` 验证全表均为 `parent_agent_id IS NULL`。如历史库仍有下级行，迁移会停止，必须先按明确的数据整改方案处理，不能静默改写归属。 |
| `console_user` | `id`, `login_name UNIQUE`, `password_hash`, `mfa_status`, `mfa_secret_ciphertext/iv/tag`, `mfa_encryption_key_id`, `status` | 运营/商户/代理后台用户；`010_console_totp_mfa.sql` 只保存 AES-GCM TOTP 密文材料，`011_validate_console_totp_mfa.sql` 验证材料完整性，原始种子只在绑定响应中返回一次。 |
| `console_session` | `id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`, `mfa_verified_at` | SHA-256 会话摘要；`012_console_mfa_assertion.sql` 为当前会话保存最近一次 TOTP 断言时间，供高风险动作设定最大有效年龄。 |
| `role`, `permission`, `user_role`, `role_permission` | 资源、动作、数据范围 | RBAC 加数据范围，不能仅靠前端菜单隐藏。 |
| `product` | `id`, `product_code UNIQUE`, `name`, `payment_method`, `status` | 对商户可见的大通道。 |
| `merchant_product` | `id`, `merchant_id`, `product_id`, `min_amount_fen`, `max_amount_fen`, `status` | 商户是否可使用产品及金额范围；`UNIQUE(merchant_id, product_id)`。 |
| `merchant_product_pricing_version` | `merchant_product_id`, `version`, `merchant_rate_bps`, `merchant_fixed_fee_fen`, `rounding_mode`, `effective_from`, `status`, `created_by_user_id`, `published_by_user_id`, `rejected_by_user_id`, `rejection_reason` | 商户运营扣费率的追加发布版本。`merchant_rate_bps` 与固定费决定商户扣费和 `merchant_settlement_fen`；具备配置权限且完成近期 MFA 的平台主体直接写入已发布版本，`created_by_user_id` 与 `published_by_user_id` 可相同；已发布版本不可修改或删除。 |
| `merchant_advance_policy` | `merchant_id UNIQUE`, `advance_limit_fen_override NULL`, `effective_from`, `version`, `status` | 商户垫付额度覆盖；为空时使用平台默认版本，额度为零即不可创建代付。 |
| `payout_policy_version` | `id`, `scope_type`, `scope_id`, `rule_set`, `effective_from`, `version`, `approved_by` | 平台/商户的额度、限额、收款人、IP/设备、黑白名单、冷静期、人工审核与 MFA 规则；只允许追加发布。 |
| `payout_recipient` | `id`, `merchant_id`, `recipient_type`, `name`, `account_ciphertext`, `account_fingerprint`, `metadata_ciphertext`, `status` | `recipient_type` 仅允许 `BANK_CARD`、`ALIPAY`；账号不得明文返回、导出或写日志。 |
| `supplier` | `id`, `supplier_code UNIQUE`, `display_name`, `status`, `created_at`, `updated_at` | 上游供应商主体；当前 `015_supplier_configuration_versions.sql` 已实施。 |
| `supplier_connection_version` | `supplier_id`, `version`, `credential_ref`, `order_endpoint`, `query_endpoint`, `callback_source_ips`, `integration_profile`, `profile_checksum`, `status`, `created_by_user_id`, `published/rejected_by_user_id` | 已实施的代理连接配置版本。新版本固定为草稿，代理主体默认关闭；配置只可新增版本，触发器拒绝删除、已发布版本修改或草稿内容重写。`callback_source_ips` 仅允许 1–32 个精确 IPv4/IPv6 主机地址，禁止 CIDR/泛 IP；只有超管/运维在近期 MFA 下可启用。`integration_profile` v4 只描述字段映射与成功应答，不含回调签名信任规则、脚本、任意 URL 参数或明文凭据。详见 [供应商连接配置](supplier-integration-profile.md)。 |
| `payment_channel` | `id`, `supplier_id`, `channel_code UNIQUE`, `external_channel_code`, `status` | `018_channel_account_versions.sql` 已实施的逻辑收款通道身份；通过已发布子账号版本间接被产品路由引用。 |
| `payment_channel_account` | `id`, `channel_id`, `account_code`, `display_name`, `status`, `UNIQUE(channel_id, account_code)` | 一个通道下的子账号身份；凭据不在该表保存。 |
| `payment_channel_account_version` | `channel_account_id`, `supplier_connection_version_id`, `credential_ref`, `amount_rule_type`, `fixed_amounts_fen` 或 `min/max_amount_fen`, `cost_rate_bps`, `cost_fixed_fee_fen`, `agent_operating_rate_bps`, `agent_operating_fixed_fee_fen`, `status` | 已实施的追加账号配置版本。凭据仅为 Vault 引用；固定金额必须全为正数、区间必须合法；供应商成本费率/固定成本与一级代理运营费率/固定费均按版本配置，具备配置权限且完成近期 MFA 的平台主体直接发布，触发器拒绝删除或内容修改。商户运营扣费率在 `merchant_product_pricing_version` 独立配置；订单平台利润为商户运营扣费减供应商成本和代理运营费。 |
| `product_channel_route_version` | `product_id`, `merchant_id NULL`, `supplier_connection_version_id NULL`, `channel_account_version_id NULL`, `version`, `priority`, `weight`, `status`, `created/published/rejected_by_user_id` | `019_channel_account_route_binding.sql` 规定两个来源恰有一个非空：可保留已发布供应商连接的直接路由，或绑定已发布子账号版本；`020_validate_channel_account_route_binding.sql` 已完成历史行校验。一个产品可有多条路由，`merchant_id=NULL` 是平台默认作用域；每条路由只追加版本，具备配置权限且完成近期 MFA 的平台主体直接发布，数据库触发器拒绝删除与内容篡改。内部登记先选择商户作用域，再剔除不满足子账号金额规则的路由，最后在最低优先级内以订单 UUID 的 SHA-256 桶进行确定性权重选择；存在可用商户作用域时不回退到平台默认。 |
| `bank_account` | `id`, `owner_type`, `owner_id`, `account_ciphertext`, `fingerprint`, `status` | 结算银行卡；密文与脱敏展示分离。 |
| `audit_event` | `id`, `audit_sequence UNIQUE`, `actor_user_id`, `action`, `resource_type`, `resource_id`, `before_summary`, `after_summary`, `request_id` | 不可修改的管理审计；时间相同时按数据库生成的 `audit_sequence` 稳定排序，不能依赖同一毫秒内 UUID 的随机尾部。 |
| `archive_manifest` | `id`, `date_partition`, `source_count`, `archive_count`, `checksum`, `state` | 归档批次的可恢复、可核验目录。 |

### 5.2 `pay_tx_live`：实时交易与可靠投递

| 表 | 核心字段与约束 | 说明 |
|---|---|---|
| `payment_order_registry` | `order_id PK`, `merchant_id`, `app_id`, `merchant_order_no`, `storage_tier`, `created_at`, `UNIQUE(merchant_id, app_id, merchant_order_no)` | 很窄的全局定位/幂等索引；订单迁移后仍保留。 |
| `payment_order` | `id`, `merchant_id`, `agent_id`, `app_id`, `product_id`, `selected_route_version_id`, `selected_supplier_connection_version_id`, `selected_channel_account_version_id NULL`, `routing_snapshot`, `amount_fen`, `currency`, 商户费率/固定费/舍入方式/手续费/应结算额、供应商成本、代理运营费、通道总成本、平台利润快照、状态、时间戳 | 按日分区的主订单表。`017`/`019`/`022`/`027`/`048`/`049` 已为新的内部登记写入安全路由和财务快照：子账号路由固化所选账号版本、金额规则、供应商成本、代理费、冻结的一级代理归属及平台利润；旧直接路由的成本/利润保持未知，财务汇总明确排除，绝不以当前配置倒推。已验证成功回调仍在同一事务生成商户应结算分录，并在存在代理运营费时生成唯一、不可变的代理收益分录。 |
| `agent_settlement_policy` | `singleton`, `minimum_settlement_fen`, `updated_by_user_id`, `updated_at` | 平台唯一代理日结阈值，初始为 100 分（1 元）；超管/运维近期 MFA 后可直接更新，变更立即影响尚未生成的日结。 |
| `agent_earning_entry` | `agent_id`, `source_order_id UNIQUE`, `source_event_id UNIQUE`, `amount_fen`, `occurred_at` | 已验证成功收款回调为存在代理运营费的订单原子写入的不可变收益事实；订单和回调事件唯一约束防止重放重复计提。 |
| `agent_daily_settlement` / `agent_daily_settlement_entry` | `agent_id`, `business_date`, `period_started/ended_at`, `amount_fen`, `minimum_settlement_fen`, `state`, `confirmed_by_user_id` | UTC+8 00:00 归集上一业务日及更早的未结收益；低于阈值自动累计。日结与收益关联不可变，超管/财务近期 MFA 人工确认，不保存银行账户或外部流水号，也不执行打款。 |
| `payment_attempt` | `id`, `order_id`, `attempt_no`, `channel_id`, `provider_reference`, `request_snapshot_ref`, `result`, `started_at` | 每次路由、重试或切换通道都新增记录，禁止覆盖。 |
| `channel_callback_event` | `supplier_connection_version_id`, `provider_event_id`, `provider_transaction_id`, `order_id`, `amount_fen`, `currency`, `payload_sha256`, `source_ip`, `outcome` | `021`/`052` 已实施的代理收款成功回调证据。公网入口先精确匹配已启用连接的固定源 IP，再检查映射、订单、金额和币种；连接内事件号与交易号均唯一，记录不可更新/删除，并保留实际来源 IP。 |
| `order_event` | `id`, `order_id`, `event_type`, `from_status`, `to_status`, `source`, `payload_ref`, `occurred_at` | 订单状态变化的不可变事件流。 |
| `notification_delivery` | `id`, `order_id`, `event_id`, `target_url`, `attempt_no`, `state`, `response_code` | 商户回调投递记录。 |
| `outbox_event` | `id`, `aggregate_type`, `aggregate_id`, `event_type`, `payload`, `state`, `available_at` | 与订单状态同事务写入，供队列/通知/对账工作者读取。 |
| `active_order_work` | `order_id PK`, `archive_order_id`, `order_status`, `provider_reference`, `next_query_at`, `notification_state`, `reconciliation_state` | 仅为超过 90 天仍未终态订单保留的最小操作上下文。 |
| `repair_request` | `id`, `order_id`, `reason`, `provider_evidence_ref`, `requested_by`, `approved_by`, `state` | 人工补单申请，不直接改订单。 |
| `reconciliation_item` | `id`, `order_id`, `channel_id`, `statement_ref`, `state`, `difference_fen` | 对账差异与处置。 |
| `merchant_position_outbox` | `id`, `source_order_type`, `source_order_id`, `event_type`, `state`, `available_at` | 收款成功、代付成功/冲正或经审批调整与各自订单事务一起写入；由工作者幂等投递到 `pay_finance`。 |
| `payout_order_registry`、`payout_order`、`payout_attempt`、`payout_provider_event_registry`、`payout_notification_delivery` | 与收款订单分表、分状态机、分回调去重键；`payout_order` 保存有效额度、风控与收款人快照。 | 玩家实际出款预留模型；无已发布通道时拒绝调度。 |
| `merchant_advance_reservation` | `merchant_id`, `payout_order_id UNIQUE`, `reserved_fen`, `policy_version`, `state`, `expires_at` | 与 `payout_order` 同库、同分片、同事务的额度冻结记录；未知态不得自动释放。 |

### 5.3 `pay_finance`：结算计数与系统外打款登记

此库不是商户结算的钱包、银行转账系统或商户结算执行网关。它只保存“平台按订单应结算给商户多少”的不可变计数、平台垫付玩家代付后商户应还平台的不可变计数，以及系统外完成商户结算打款后的凭证登记和对账结论。它不保存商户结算付款密钥，不发起商户结算的银行/代付 HTTP 请求，也不自动重试商户结算资金划转。玩家代付的实际调用和额度冻结在 `pay_tx_live` 的独立代付域执行。

| 表 | 核心字段与约束 | 说明 |
|---|---|---|
| `merchant_position_entry` | `id`, `merchant_id`, `source_order_type`, `source_order_id`, `position_side`, `entry_type`, `signed_amount_fen`, `source_event_id UNIQUE`, `occurred_at` | `021`/`025` 已实施的不可变收款往来分录；`collection_settlement` 为正、`collection_refund` 为负，均为 `platform_owes_merchant`，不能改写。 |
| `merchant_withdrawable_balance` | `merchant_id PK`, `available_amount_fen`, `updated_at` | `025` 已实施的受控可提现读模型；回调正分录、后台退款负分录和提现申请冻结均在同一事务更新；可为负且不能人工编辑。 |
| `merchant_payout_destination` | `merchant_id`, `destination_ref`, `destination_fingerprint`, `display_name`, `published` 审计字段 | `025`/`026`/`047` 已实施的商户收款账户受控引用；仅保存 Vault 引用与指纹，具备配置权限且完成近期 MFA 的平台人员直接写入不可变 `published` 事实。历史 `draft/rejected` 仅作审计保留，绝不自动启用。 |
| `settlement_application` | `merchant_id`, `withdrawal_no UNIQUE`, `payout_destination_id`, `requested_amount_fen`, `pending_approval` / `approved` / `manual_transfer_confirmed` 状态、申请人、审批人和确认人 | `037` 已实施：商户创建申请时冻结读模型并进入待审批；财务/超管近期 MFA 审批，已审批申请仅在 12 小时内且无外部记录时可撤销并释放冻结额。 |
| `external_payout_record` | `application_id UNIQUE`, `manual/telegram`, `source_event_id`, 内部关联参考、`recorded/human_confirmed` | 已实施的系统外打款事实记录；人工确认不要求浏览器提交凭证或外部流水号，服务端从既有申请快照记录商户、金额、时间和处理人。Telegram 只能先写 `recorded`，财务/超管人工确认后才更新申请状态。 |
| `collection_refund_record` | `order_id`, `refund_reference UNIQUE`, `refund_amount_fen`, `merchant_debit_fen`, `order_event_id UNIQUE` | 已实施的后台人工退款证据；原退款金额和商户额度扣减分别受原订单金额与原商户应结算额累计上限保护。 |

支付订单必须在定价完成时固定 `merchant_settlement_fen`（按该订单的结算规则计算的商户应结算净额），后续只以此快照生成收款应结算分录，不能在结算时重新按当前费率推算。`021`/`025`/`052` 使通过精确源 IP、重放、订单、通道、金额和币种核验的成功代理回调，在同一事务写入 `channel_callback_event`、`order_event`、`merchant_position_entry`、`merchant_withdrawable_balance` 和商户通知 Outbox；退款只由具备权限和近期 MFA 的后台操作追加负分录。禁止提供直接修改商户余额/待结算余额的页面。确需人工调整时，只能以全局幂等键、非零金额、理由、商户、时间和处理人新建不可变调整事实，绝不能改写原订单或原分录；用户已确认除结算申请外不需要审批或凭证字段。

### 5.4 `pay_tx_cold`：同库历史订单域

同一 PostgreSQL 的 `cold_data` schema 保留 `payment_order`、`order_event` 及后续扩展所需的历史副本，以及归档时的产品、通道、费率显示快照。`038` 使用只允许插入的事实表和触发器拒绝更新/删除；受权的超管最近 MFA 后可按订单 ID 恢复安全只读快照，读取写入审计。已终态订单在校验后成为只读历史数据。

业务要求是所有超过 90 天订单和运行日志都移入永久同库冷数据域；但**未终态订单不得从实时操作链路中彻底删除**。它们会同步完整快照至 `cold_data`，同时在 `pay_tx_live.active_order_work` 保留最小的状态、供应商引用、下次查单、通知/对账任务和 Outbox 上下文，直到订单终态并完成善后。这样能接收晚到回调，不能将“归档”做成掉单来源。`pay_finance` 的商户往来计数分录、结算单和外部打款登记永久保留，不跟随订单 90 天迁移。

## 6. 关键订单 DDL 轮廓

以下结构中，`payment_order_registry`、分区 `payment_order`、`order_event`、`outbox_event` 和 `archive_manifest` 的最小可执行版本已在 `db/migrations/003_payment_order_registration_outbox.sql` 落地；`product`、`merchant_product`、`merchant_product_pricing_version` 以及订单费率快照在 `004_product_pricing_snapshot.sql` 落地。历史 `006_pricing_change_approval.sql` 引入了发布主体字段，后续 `031_direct_configuration_activation.sql` 与 `032_remove_non_settlement_approval_permissions.sql` 已将费率、供应商、通道和路由改为近期 MFA 后的直接发布，只有结算申请保留审批。`007_audit_event_sequence.sql` 和 `008_audit_event_immutability.sql` 增加数据库生成的稳定审计序号，并用触发器拒绝审计记录的更新或删除。`009_agent_scope_hierarchy.sql` 增加代理树、商户归属和后台账号归属；新建代理账号必须关联一个代理，循环父子关系由触发器拒绝。`013_archive_manifest_execution.sql` 把归档清单扩展为带租约、源/冷库校验哈希和失败码的可重试批次；`015_supplier_configuration_versions.sql` 与 `016_product_channel_route_versions.sql` 形成供应商连接、产品多路由的不可变版本基础，`017_payment_order_route_snapshot.sql` 为内部订单登记增加路由快照。`038_same_database_cold_data.sql` 在主库创建不可变 `cold_data` schema；`039` 仅向超管授予最近 MFA 后的冷数据读取/恢复权限，并将每次读取写入审计。真实 PostgreSQL 已覆盖订单并发、回滚、产品授权、不可变费率/路由版本、商户作用域路由覆盖、无可用路由回滚、直接发布、审计不可变性、代理层级不变量，以及跨库和同库订单/事件复制、校验、重试和恢复读取。当前归档仍不删除热库、不切换注册索引、不自动调度、不归档运行日志；对象存储生命周期、运行日志、完整恢复演练与按条件的历史列表尚未实现，不能宣称完整生命周期已启用。

### 6.1 已落地的商户定价规则

下单事务先根据凭据解析的 `merchant_id` 查询启用的 `merchant_product`，而不是相信调用方传来的产品归属；再选取 `effective_from <= 订单创建时间` 的最新已发布费率版本。费率按基点整数计算：`amount_fen * rate_bps / 10000`，并且每个版本必须显式声明 `floor`、`half_up` 或 `ceiling`，不能依赖 JavaScript 浮点数。固定手续费与百分比手续费相加后若超过订单金额，订单事务回滚。

运营端在具备配置权限并完成近期 MFA 后，直接创建 `published` 费率版本并记录 `created_by_user_id` 与 `published_by_user_id`；不存在费率审批接口。已发布的费率版本不允许修改或删除；发布瞬间立即被新订单选中，历史订单保留 `merchant_pricing_version_id`、费率、固定费、舍入方式、手续费及 `merchant_settlement_fen` 快照。这样“立即生效”只影响新请求，且结算时不必按当前费率重算旧订单。

```sql
CREATE TABLE payment_order_registry (
  order_id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL,
  app_id UUID NOT NULL,
  merchant_order_no VARCHAR(96) NOT NULL,
  storage_tier VARCHAR(16) NOT NULL CHECK (storage_tier IN ('live', 'archive')),
  created_at TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ,
  UNIQUE (merchant_id, app_id, merchant_order_no)
);

CREATE TABLE payment_order (
  id UUID NOT NULL,
  merchant_id UUID NOT NULL,
  app_id UUID NOT NULL,
  product_id UUID NOT NULL,
  selected_channel_id UUID,
  merchant_order_no VARCHAR(96) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  currency CHAR(3) NOT NULL DEFAULT 'CNY' CHECK (currency = 'CNY'),
  merchant_rate_bps INTEGER NOT NULL,
  merchant_fixed_fee_fen BIGINT NOT NULL DEFAULT 0,
  merchant_fee_fen BIGINT NOT NULL,
  merchant_settlement_fen BIGINT NOT NULL CHECK (merchant_settlement_fen >= 0),
  channel_rate_bps INTEGER,
  channel_fixed_fee_fen BIGINT,
  channel_cost_fen BIGINT,
  platform_profit_fen BIGINT,
  order_status VARCHAR(24) NOT NULL,
  notification_status VARCHAR(24) NOT NULL,
  reconciliation_status VARCHAR(24) NOT NULL,
  repair_status VARCHAR(24) NOT NULL DEFAULT 'none',
  expires_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

-- M2 当前先使用默认分区保证尚未启用归档时不因缺少未来日期分区拒单。
CREATE TABLE payment_order_default
  PARTITION OF payment_order DEFAULT;

-- M6 的分区维护任务在写入某个 UTC 日期前建立日分区；不能直接删除默认分区内的订单。
CREATE TABLE payment_order_YYYY_MM_DD
  PARTITION OF payment_order
  FOR VALUES FROM ('YYYY-MM-DD 00:00:00+00') TO ('YYYY-MM-DD 00:00:00+00' + interval '1 day');

CREATE INDEX payment_order_merchant_created_idx
  ON payment_order (merchant_id, created_at DESC);
CREATE INDEX payment_order_status_created_idx
  ON payment_order (order_status, created_at DESC);
CREATE INDEX payment_order_channel_created_idx
  ON payment_order (selected_channel_id, created_at DESC);

-- pay_finance；与 pay_tx_live 是不同数据库，因此不建立跨库外键。
CREATE TABLE merchant_position_entry (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL,
  source_order_type VARCHAR(24) NOT NULL
    CHECK (source_order_type IN ('payment', 'payout', 'adjustment')),
  source_order_id UUID NOT NULL,
  position_side VARCHAR(32) NOT NULL
    CHECK (position_side IN ('platform_owes_merchant', 'merchant_owes_platform')),
  entry_type VARCHAR(24) NOT NULL
    CHECK (entry_type IN ('collection_settlement', 'payout_advance', 'reversal', 'approved_adjustment')),
  signed_amount_fen BIGINT NOT NULL CHECK (signed_amount_fen <> 0),
  source_event_id UUID NOT NULL UNIQUE,
  adjustment_request_id UUID,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (
    (entry_type = 'collection_settlement'
      AND position_side = 'platform_owes_merchant' AND signed_amount_fen > 0)
    OR (entry_type = 'payout_advance'
      AND position_side = 'merchant_owes_platform' AND signed_amount_fen > 0)
    OR (entry_type = 'reversal' AND signed_amount_fen < 0)
    OR entry_type = 'approved_adjustment'
  )
);
CREATE INDEX merchant_position_entry_merchant_created_idx
  ON merchant_position_entry (merchant_id, created_at DESC);

CREATE TABLE settlement_application (
  id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  requested_amount_fen BIGINT NOT NULL CHECK (requested_amount_fen > 0),
  state VARCHAR(32) NOT NULL CHECK (state IN (
    'requested', 'approved', 'rejected', 'externally_paid_recorded',
    'reconciled', 'exception', 'cancelled'
  )),
  requested_by UUID NOT NULL,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (period_end > period_start),
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
);

CREATE TABLE settlement_application_item (
  application_id UUID NOT NULL REFERENCES settlement_application(id),
  merchant_position_entry_id UUID NOT NULL UNIQUE
    REFERENCES merchant_position_entry(id),
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  PRIMARY KEY (application_id, merchant_position_entry_id)
);

CREATE TABLE external_payout_record (
  id UUID PRIMARY KEY,
  application_id UUID NOT NULL REFERENCES settlement_application(id),
  source_bank_account_id UUID NOT NULL,
  bank_account_snapshot_ref VARCHAR(256) NOT NULL,
  external_reference VARCHAR(160) NOT NULL,
  amount_fen BIGINT NOT NULL CHECK (amount_fen > 0),
  evidence_ref VARCHAR(256) NOT NULL,
  recorded_by UUID NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  state VARCHAR(24) NOT NULL CHECK (state IN ('recorded', 'reconciled', 'exception')),
  UNIQUE (source_bank_account_id, external_reference)
);
```

分区表不能仅靠 `UNIQUE(merchant_id, app_id, merchant_order_no)` 实现全局幂等，因为 PostgreSQL 的分区唯一约束必须包含分区键。因此全局唯一性由同库的 `payment_order_registry` 承担，并与订单创建在一个本地事务中完成。`pay_tx_live` 到 `pay_finance` 不使用跨库两阶段提交：收款成功或代付成功/冲正与 `merchant_position_outbox` 在各自订单的本地事务原子写入；工作者再按 `source_event_id` 幂等落账。结算单金额、冻结、分次登记金额汇总和状态转换必须由服务端在单个 `pay_finance` 事务内锁定和校验。

## 7. 订单状态、补单与归档规则

### 订单状态

收款订单的支付状态、商户通知状态、对账状态、人工修复状态必须是四个独立字段。`已支付` 不等于 `已通知`，也不等于 `已对账`。商户往来计数与外部打款登记在 `pay_finance` 独立建模，不能把“已支付”或“已登记打款”误显示为“商户已实际到账”。玩家代付另有独立状态机，不能复用收款状态。

- 支付：`created → routing → awaiting_payment → paid | expired | failed | closed | unknown`
- 通知：`pending → delivering → delivered | retry_exhausted`
- 对账：`not_due → pending → matched | exception`
- 修复：`none → requested → evidence_verified → approved → applied | rejected`
- 商户结算计数：`not_eligible → counted → frozen_in_application → externally_paid_recorded → reconciled`，也可进入 `reversed | adjustment_pending | exception`。`externally_paid_recorded` 仅表示人工/外部结果已登记，必须以流水或可信凭证对账后才是 `reconciled`。
- 玩家代付：`created → credit_reserved → submitting → accepted | unknown | failed | succeeded → return_pending | returned`；`unknown` 持续占用商户垫付额度，必须经主动查单/对账变为 `failed` 或 `succeeded`，不能由重试任务直接重新提交。`returned` 只由新增冲正分录产生，不能覆盖原 `succeeded` 事实。

### 结算计数与系统外打款

1. 收款订单支付成功的同一数据库事务写入 `channel_callback_event`、`order_event`、`merchant_position_entry` 和 `outbox_event`；这只记录平台对商户的应结算计数，不在支付回调请求内对商户打款。
2. 玩家代付接受请求的同一数据库事务写入 `payout_order`、`merchant_advance_reservation` 和 Outbox；只有商户代付权限已开启、有效额度和风险规则满足、且存在已发布上游通道时才能进入调度。首期没有上游通道，真实出款请求必须拒绝。未来上游确认成功才写入“商户应还平台”的 `merchant_position_outbox`；未知时只能保持冻结并查单。
3. 商户往来计数工作者以 `source_event_id` 幂等写入 `pay_finance.merchant_position_entry`。仪表盘可显示投递延迟，但不得把尚未写入的计数当作已结算。
4. 日结任务按 UTC+8 默认业务日将未冻结的“平台应付商户”分录与“商户应还平台”分录轧差；净额大于零才能生成商户系统外结算单。商户申请由财务或超管中与申请人不同的主体审批。
5. 财务或超管在系统外完成商户结算打款后，以近期 MFA 直接人工确认，最小事实只有商户、金额、时间和处理人；不录入凭证、外部流水号或打款账户快照。该动作不触发对外付款，也没有“自动重试打款”或额外审批。
6. 对账任务如后续接入平台银行流水或同等级可信数据，可核验金额和收款账户；差异进入 `exception`，不能凭页面操作把结算单改为已完成。

### 人工补单（订单修复）

不能提供“输入一个补单密码后把订单改已支付”的功能。正确流程为：

1. 操作员在近期 MFA 后创建不可变补录事实，填写必要的订单信息与原因；不以页面输入伪造上游成功。
2. 在供应商查单契约可用时，服务端必须核验金额、币种、商户和通道；不一致只能进入异常。
3. 不存在订单修复的第二人审批路径；只有商户结算申请保留审批。
4. 只有经服务端验证的修复才能事务化写入订单事件、账务分录（如适用）、`outbox_event` 和审计记录。
5. 商户回调由 Outbox 工作者幂等投递，不由页面直接发 HTTP 请求。

订单金额永远不可由补单修改；任何“供应商成功但金额不符”必须进入对账异常，不允许直接修复为成功。

### 90 天归档任务

所有 `created_at < now() - interval '90 days'` 的收款订单与玩家代付订单都进入归档流程；但按状态分为两类：

- **终态且善后完成**：支付终态、通知完成/按策略结束、无未处理对账/修复、无待发布 Outbox，且对应结算计数已投递至 `pay_finance`。完整快照必须归档；即使满足条件，当前也不删除 `pay_tx_live` 行，除非后续取得独立的删除授权、双份宽限期和恢复演练证据。
- **非终态或仍有善后任务**：完整订单快照同样归档，但 `pay_tx_live` 保留 `active_order_work` 工作记录以及必要事件/Outbox，直到变为终态。不能删除这部分实时工作状态。

归档目标流程：

1. 每日从 `pay_tx_live` 的整日分区选出候选订单，写入 `archive_manifest`，状态为 `preparing`。
2. 以订单 ID 为幂等键复制到 `pay_tx_archive`；复制订单、尝试、事件和通知记录。
3. 比对行数、主键集合哈希、金额汇总和状态分布；失败则保留源数据并标记批次失败。
4. 当前实现停在 `validated`，不更新注册表路由，不删除热库。未来若删除策略获批，未终态订单仍需同时标记 `active_work_required=true`，并使用已确认的双份宽限期。
5. 未来删除任务必须在第二次校验、备份和恢复演练通过后，才可删除 live 分区中满足终态/善后条件的完整订单行；未终态订单保留 `active_order_work`。在删除授权与宽限期未确认前，此步骤禁止实现或调度。

当前已实现的安全子集：`ColdArchiveService.archivePaymentOrderDay()` 只接受完整且超过 90 天的 UTC 日；它在热库对同一日获取租约，分页扫描源订单/事件，在独立 `cold_archive` PostgreSQL Schema 中以原订单/事件 ID 幂等插入，随后重新扫描并同时比较订单数、金额、订单内容 SHA-256、状态 SHA-256 与事件 SHA-256。通过后清单停留在 `validated`，热库订单、注册表和事件仍完整保留；重跑直接返回已验证批次，`readArchivedPaymentOrder()` 只按热库中已验证的 `archive_attempt_id` 读取冷库，因此失败尝试永不作为恢复源。失败或过期租约重试会生成新的不可变归档尝试，不覆盖旧证据。`source_day_utc` 在 SQL 中必须显式作为文本日期读取，禁止让数据库驱动按应用服务器时区把 UTC 日偏移。当前没有任务 HTTP 路由或自动调度器。完整流程第 4–5 步、运行日志冷库、历史查询的权限过滤、备份/恢复演练仍是发布门禁。

运营端历史订单检索必须强制选择时间范围。范围在 90 天内只查 live；完全在归档范围内只查 archive；跨范围由后端合并、排序、分页并标示数据来源。按精确订单号检索先查 `payment_order_registry`，再路由至正确库。

## 8. 何时才需要水平分库

以下情况出现并经过压测证实时，才增加交易分片：当前库写入或索引维护成为瓶颈、90 天热数据无法在合理成本内维持目标延迟、单个商户流量明显形成热点、或高可用恢复窗口无法达标。

届时以 `merchant_id` 的虚拟分片号路由到 `pay_tx_live_00..NN`，订单、尝试、事件、Outbox 和通知必须在同一交易分片。不要按订单号随机分片，否则商户订单列表、对账、限额和风控查询会变成全库广播。`pay_control` 仍保存租户到分片的路由目录。

## 9. 实施前仍需落地的技术与运营参数

1. 外部打款登记由哪些角色执行；何种银行流水/回单能够将状态从“已登记”核验为“已对账”？当前设计要求财务/对账权限与付款参考号、账户快照、凭证哈希和复核人，但最终凭证清单需落地确认。
2. 真实总峰值订单创建 TPS、回调 TPS、商户总数与订单平均保留量？已知单商户上限为 500 TPS，但总容量仍影响未来分片时机。
3. 生产下单测试、额度、日结和风控都可后台配置；正式上线必须固定默认值、白名单来源和审批角色并审计。

## 10. 来自参考系统的可选扩展

参考系统 README 还展示了“预付历史”和独立核销端。预付如果是商户资金预存，必须采用 `prepayment_request → receipt/evidence → ledger_entry` 的不可变账务流程，并纳入服务端授权、近期 MFA 与审计；它不是一条可直接修改余额的后台记录，也不新增审批路径。

话费、电费、油卡等核销建议独立为可选 `writeoff` 域和单独进程，拥有自己的供应商、核销请求、核销回执、幂等键与对账表。除非确认要做，这一域不加入首期收款/结算 Schema。

公开参考仓库的核验边界见 [golangpay-1-reference-analysis.md](golangpay-1-reference-analysis.md)。
