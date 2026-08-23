# 代理通道配置（`integrationProfile` v4）

## 信任边界

代理回调的唯一身份信任边界是：**已启用的代理连接版本 + 已登记的精确源 IP**。不接受回调签名、CIDR、网段、通配符、`0.0.0.0` 或 `::` 作为替代信任规则。

新代理主体默认 `suspended`，新连接版本默认 `draft`。配置人只能保存草稿；只有具备 `channel:activate` 权限的超管或运维，在近期 MFA 验证和明确理由下，才能启用草稿。启用会同时打开代理主体。关闭代理主体后，该代理的所有回调立即拒绝。

精确 IP 通过连接版本提交，且写入后不可修改；更换 IP 必须创建新草稿并重新显式启用：

```json
{
  "credentialRef": "vault://agents/acme/credential",
  "orderEndpoint": "https://agent.example/order",
  "queryEndpoint": "https://agent.example/query",
  "callbackSourceIps": ["172.18.0.10", "203.0.113.55"],
  "integrationProfile": { "version": 4 }
}
```

`172.18.0.10` 是测试 Docker 内网的单一主机地址示例；它不是 `172.18.0.0/16` 的放行。生产配置同样只能使用单个 IPv4 或 IPv6 主机地址。

## 映射配置

`integrationProfile` 只描述代理报文的字段映射与成功应答；不包含签名、密钥、脚本或可执行表达式。凭据仅允许 Vault 引用，读取接口不会返回凭据或完整映射。

```json
{
  "version": 4,
  "order": {
    "request": { "fields": [{ "target": "merchant_order_no", "source": "order.merchantOrderNo" }] },
    "response": { "fields": [{ "target": "payment_url", "source": "response.payment_url" }] }
  },
  "query": {
    "request": { "fields": [{ "target": "provider_order_no", "source": "query.providerOrderNo" }] },
    "response": { "fields": [{ "target": "payment_status", "source": "response.payment_status" }] }
  },
  "callback": {
    "fields": [{ "target": "providerOrderNo", "source": "callback.provider_order_no" }],
    "event": {
      "orderIdField": "callback.order_id",
      "providerEventIdField": "callback.event_id",
      "providerTransactionIdField": "callback.transaction_id",
      "statusField": "callback.status",
      "paidValues": ["SUCCESS"],
      "amountFenField": "callback.amount_fen",
      "currencyField": "callback.currency",
      "occurredAtField": "callback.occurred_at",
      "duplicateHandling": "first_event_wins"
    },
    "acknowledgement": { "httpStatus": 200, "contentType": "text/plain", "body": "SUCCESS" }
  }
}
```

## 回调入口与幂等

代理向 `POST /api/v1/channel-callbacks/{supplierConnectionVersionId}` 发送 JSON 回调。系统先以网络对端 IP 精确匹配该连接版本的 `callbackSourceIps`，再解析映射、检查订单路由快照、金额和 `CNY` 币种。

同一连接版本内，`providerEventId` 和 `providerTransactionId` 都是不可重复的证据键。完全一致的重放返回配置的成功应答但不会重复入账；任一标识复用到不同订单、金额或币种时拒绝。已接受的回调在同一数据库事务中写入不可变回调证据、来源 IP、订单状态、商户余额事实、通知计划和 Outbox。

这不是银行账单、票据或流水录入接口；只接受平台代理订单的代理回调事实。
