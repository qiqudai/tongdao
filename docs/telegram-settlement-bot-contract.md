# Telegram 结算机器人内部契约

## 当前状态

数据库和 `SettlementService.recordTelegramPayout` 已提供**内部**记账边界；仓库没有 Telegram Token、Webhook URL、聊天室白名单或可访问的机器人进程，因此没有公开 Webhook、轮询任务或出站消息实现。

## 命令权限边界

Telegram 不是资金授权系统。适配器只能把已验证的命令归一化为以下内部动作：

| 类别 | 是否可写资金事实 | 约束 |
|---|---:|---|
| 查询命令 | 否 | 仅允许返回当前聊天/操作人已绑定的脱敏状态；不得以聊天参数选择任意商户。 |
| `record_payout` 类记账命令 | 仅写外部打款的 `recorded` 事实 | 必须指向既有、`approved` 的结算申请；金额和币种取申请快照，不能由命令传入或覆盖。 |
| 提现、退款、改金额、改收款账户、银行调用 | 否 | 分别只能由商户 API 或具备后台权限且近期 MFA 的平台 API 完成。 |

具体 Telegram 命令文本可在部署时映射到 `record_payout`，但不得把任意命令文本直接映射为数据库写入。

## 适配器调用前置条件

适配器必须在调用内部服务前完成：

1. 从 Vault 读取机器人 Token 与 Telegram Webhook secret，不将明文写入数据库、日志或审计摘要。
2. 验证 Telegram 的 webhook secret；仅允许部署配置的 chat ID、topic（如使用）和发送人 ID。
3. 将 Telegram `update_id` 规范化为 `sourceEventId`，并保存原始消息的受限审计引用或哈希；同一更新不得重复记账。
4. 解析出已有 `settlement_application.id` 和机器人侧的不可空内部关联参考；拒绝未知申请、非 `approved` 状态、已有其他记账记录或格式不合法的命令。该关联参考只在受控机器人/数据库边界保存，不作为浏览器人工确认的必填字段。
5. 仅调用 `SettlementService.recordTelegramPayout({ applicationId, sourceEventId, externalReference, recordedAt })`。该方法写入 `external_payout_record(recording_source='telegram', state='recorded')`，不移动余额、不创建提现，也不确认银行到账。

## 人工核对

平台操作人使用 `POST /api/v1/manage/settlements/{applicationId}/confirm-transfer`，在近期 MFA 与 `settlement:transfer:confirm` 权限下确认机器人记录。该接口不接收凭证、外部流水号或理由；服务端从既有申请和机器人记录取得商户、金额、时间与处理人。确认后申请才变为 `manual_transfer_confirmed`，人工核对不应修改机器人原始事件 ID 或金额。

## 未提供时的行为

没有有效 Token、Webhook secret、聊天/操作人白名单或明确命令映射时，适配器不得启动；系统继续只开放商户提现、后台退款和人工划转确认 API，不返回任何模拟机器人成功结果。
