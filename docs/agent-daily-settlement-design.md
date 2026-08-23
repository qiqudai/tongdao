# 一级代理运营费与日结设计

## 已实现范围

通道子账号版本新增下列不可变配置，直接发布后仅影响未来订单：

| 字段 | 含义 | 初始值 |
|---|---|---:|
| `costRateBps` / `costFixedFeeFen` | 供应商成本比例 / 固定成本 | 按通道配置 / `0` 分 |
| `agentOperatingRateBps` / `agentOperatingFixedFeeFen` | 商户所属一级代理的运营费比例 / 固定费 | `0` / `0` 分 |

金额全部以分计算。比例金额使用四舍五入到分：

```text
merchantFee = round(amount × merchantRate) + merchantFixedFee
merchantSettlement = amount - merchantFee
supplierCost = round(amount × supplierCostRate) + supplierFixedCost
agentFee = round(amount × agentOperatingRate) + agentOperatingFixedFee
channelTotalCost = supplierCost + agentFee
platformProfit = merchantFee - channelTotalCost
```

例如 100 元订单，供应商成本 13%、代理运营费 1%、商户运营费 15%：供应商成本 13 元、代理运营费 1 元、通道总成本 14 元、平台利润 1 元、商户应结算 85 元。

服务端在注册订单时冻结商户的一级代理归属，并保存供应商成本、代理费、通道总成本和平台利润快照。若通道总成本超过商户运营费，或代理费大于零但商户未绑定活动一级代理，订单注册失败。旧直接供应商路由没有通道成本配置，成本/利润保持未知而不会按当前配置倒推。

## 日结规则

1. 只有经过验证的成功收款回调会在同一事务写入 `agent_earning_entry`；重放回调不会重复写入。
2. 任务进程每分钟检查一次，使用 UTC+8 业务日；它在 `00:00` 后汇总上一日结束前所有未结收益，并可在服务恢复后补偿前一日，不依赖单机定时器是否恰好触发。
3. 默认最低日结金额为 `100` 分（1 元），由超管/运维在后台立即调整；低于阈值的不可变收益分录保持未结，自动累积到下一次。
4. 生成的 `agent_daily_settlement` 固定收益明细、归集期间、阈值快照和金额。财务或超管经近期 MFA 人工确认；不保存银行账户、凭证、外部流水号，也不调用付款接口。
5. 代理端只能读自身日结；超管、财务与股东可读全量，只有超管/财务能确认。

## 安全和审计

- 通道费率与固定费由服务端 Zod 校验、近期 MFA、RBAC 和不可变版本触发器保护。
- 成功回调、代理收益与“收益—日结”关联均由唯一约束防重；收益与关联不可修改或删除。
- 代理日结配置、人工补偿运行、人工确认均写入 `audit_event`，确认事实至少包含代理、金额、业务日、处理人和时间。
- 页面只显示服务端聚合结果。代理端不返回供应商成本、平台利润、其他代理或通道凭据。

## 已知边界

真实供应商收款、回调与查单仍被用户明确延期；当前真实支付入口继续失败关闭。日结账本通过内部已验证回调服务进行集成验证，不能据此声称已完成真实供应商资金 E2E。
