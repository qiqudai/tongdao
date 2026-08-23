<template>
  <main class="p-5">
    <a-card :bordered="false" title="商户 API 与回调契约">
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="真实收款执行尚未开放"
        description="供应商下单、验签、重放、查单和回调契约尚未提供；POST /api/v1/payments 保持失败关闭。未来通道请求超时或重试直接返回失败，不自动补发。本页只说明已经确定并由服务端执行的输入/通知规则，不提供模拟支付结果。"
      />
      <a-descriptions bordered :column="1" size="small">
        <a-descriptions-item label="鉴权">
          请求使用应用 API Key；服务端从凭据解析商户，不接受客户端传入的
          merchantId。
        </a-descriptions-item>
        <a-descriptions-item label="收款请求字段">
          merchantOrderNo、amountFen（正整数，分）、currency（CNY）、productCode、notifyUrl（HTTPS、无用户信息、不能指向本地/私网）。
        </a-descriptions-item>
        <a-descriptions-item label="网络白名单">
          裸 IP 限制 API
          入站来源；“域名:端口”限制回调目标。两类规则独立，留空即不限制对应类别。
        </a-descriptions-item>
        <a-descriptions-item label="成功通知">
          服务端向 notifyUrl 发起 HTTPS GET。仅 HTTP 2xx
          视为投递成功；禁止重定向，响应正文不会保存。
        </a-descriptions-item>
        <a-descriptions-item label="自动重试">
          首次立即投递，随后 60/120/300/600/1800/3600 秒，之后每小时一次；最多
          53 次。客服可手动回调，运维/超管可在 MFA 后修改目标。
        </a-descriptions-item>
      </a-descriptions>
      <a-divider>MD5 成功通知字段</a-divider>
      <a-table
        :columns="[
          { dataIndex: 'name', title: '字段', width: 180 },
          { dataIndex: 'meaning', title: '含义' },
        ]"
        :data-source="[
          { name: 'money', meaning: 'CNY 两位小数金额' },
          { name: 'name / type', meaning: '产品编码' },
          { name: 'out_trade_no', meaning: '商户订单号' },
          { name: 'pid', meaning: '商户号' },
          { name: 'trade_no', meaning: '平台订单号' },
          { name: 'trade_status', meaning: '固定 TRADE_SUCCESS' },
          { name: 'sign_type', meaning: '固定 MD5' },
          {
            name: 'sign',
            meaning:
              '按字段名升序拼接非空字段（排除 sign/sign_type）后直接追加签名密钥，计算小写 MD5',
          },
        ]"
        :pagination="false"
        row-key="name"
      />
    </a-card>
  </main>
</template>
