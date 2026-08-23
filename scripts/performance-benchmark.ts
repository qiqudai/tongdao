import 'dotenv/config';

import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { generateTotpCode } from '../src/console-access/console-totp';
import { PostgresService } from '../src/persistence/postgres.service';
import type { PostgresQueryStat } from '../src/persistence/postgres.service';

const performancePassword = 'PerfTestPassword2026!';
const performanceMfaSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const merchantId = '10001';
const performanceDatabaseNamePattern = /perf_/;
const defaultIterations = 20;
const defaultConcurrency = 4;
const defaultSlowApiMs = 500;
const defaultSlowQueryMs = 100;

interface Scenario {
  expectedStatus?: number;
  headers?: Record<string, string>;
  name: string;
  token?: string;
  url: string;
}

interface RequestSample {
  bytes: number;
  latencyMs: number;
  status: number;
}

interface ScenarioReport {
  errorCount: number;
  maxMs: number;
  name: string;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  queryCount: number;
  slowApi: boolean;
  slowQueryCount: number;
  statusCounts: Record<string, number>;
  throughputRps: number;
  totalRequests: number;
  topQueries: PostgresQueryStat[];
}

function requirePerformanceDatabase(): string {
  const databaseUrl = process.env.PERF_DATABASE_URL;
  if (!databaseUrl) throw new Error('PERF_DATABASE_URL is required.');
  const parsed = new URL(databaseUrl);
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !performanceDatabaseNamePattern.test(databaseName)) {
    throw new Error('Performance benchmark only accepts a local PostgreSQL database whose name contains perf_.');
  }
  return databaseUrl;
}

function percentile(values: readonly number[], ratio: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1);
  return Number(sorted[index]!.toFixed(2));
}

function formatQueryStats(stats: readonly PostgresQueryStat[]): PostgresQueryStat[] {
  return stats
    .filter((stat) => stat.query !== 'BEGIN' && stat.query !== 'COMMIT' && stat.query !== 'ROLLBACK')
    .sort((left, right) => right.maxMs - left.maxMs)
    .slice(0, 5)
    .map((stat) => ({
      ...stat,
      maxMs: Number(stat.maxMs.toFixed(2)),
      totalMs: Number(stat.totalMs.toFixed(2)),
    }));
}

async function login(app: NestFastifyApplication, url: string, body: Record<string, string>): Promise<string> {
  const response = await app.inject({ method: 'POST', url, payload: body });
  if (response.statusCode !== 200 && response.statusCode !== 201) {
    throw new Error(`Performance login failed: ${url} returned ${response.statusCode} ${response.body}`);
  }
  const accessToken = response.json<{ accessToken: string }>().accessToken;
  if (!accessToken) throw new Error(`Performance login returned no access token: ${url}`);
  return accessToken;
}

async function resolveAgentOrderReference(app: NestFastifyApplication, token: string): Promise<string> {
  const now = new Date();
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/agent/orders?createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(now.toISOString())}&limit=1`,
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.statusCode !== 200) {
    throw new Error(`Performance agent order reference lookup returned ${response.statusCode} ${response.body}`);
  }
  const orderReference = response.json<{ items: Array<{ orderReference?: string }> }>().items[0]?.orderReference;
  if (!orderReference) throw new Error('Performance agent order reference lookup returned no visible order.');
  return orderReference;
}

async function measureScenario(
  app: NestFastifyApplication,
  postgres: PostgresService,
  scenario: Scenario,
  iterations: number,
  concurrency: number,
  slowApiMs: number,
): Promise<ScenarioReport> {
  const request = async (): Promise<RequestSample> => {
    const startedAt = performance.now();
    const response = await app.inject({
      method: 'GET',
      url: scenario.url,
      headers: {
        ...(scenario.token ? { authorization: `Bearer ${scenario.token}` } : {}),
        ...scenario.headers,
      },
    });
    return {
      bytes: Buffer.byteLength(response.body, 'utf8'),
      latencyMs: performance.now() - startedAt,
      status: response.statusCode,
    };
  };

  for (let index = 0; index < Math.min(3, iterations); index += 1) await request();
  postgres.resetQueryStats();
  const samples: RequestSample[] = [];
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, iterations) }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= iterations) return;
      samples.push(await request());
    }
  });
  const batchStartedAt = performance.now();
  await Promise.all(workers);
  const batchElapsedMs = performance.now() - batchStartedAt;
  const expectedStatus = scenario.expectedStatus ?? 200;
  const statusCounts: Record<string, number> = {};
  for (const sample of samples) statusCounts[String(sample.status)] = (statusCounts[String(sample.status)] ?? 0) + 1;
  const queryStats = postgres.getQueryStats();
  const queryCount = queryStats.reduce((total, stat) => total + stat.count, 0);
  const slowQueryCount = queryStats.reduce((total, stat) => total + stat.slowCount, 0);
  const latencies = samples.map((sample) => sample.latencyMs);
  const p95Ms = percentile(latencies, 0.95);
  const maxMs = Number(Math.max(...latencies, 0).toFixed(2));
  return {
    errorCount: samples.filter((sample) => sample.status !== expectedStatus).length,
    maxMs,
    name: scenario.name,
    p50Ms: percentile(latencies, 0.5),
    p95Ms,
    p99Ms: percentile(latencies, 0.99),
    queryCount,
    slowApi: p95Ms >= slowApiMs,
    slowQueryCount,
    statusCounts,
    throughputRps: Number((samples.length / (batchElapsedMs / 1_000)).toFixed(2)),
    totalRequests: samples.length,
    topQueries: formatQueryStats(queryStats),
  };
}

function buildScenarios(
  tokens: { agent: string; channel: string; merchant: string; platform: string },
  orderId: string,
  agentOrderReference: string,
): Scenario[] {
  const now = new Date();
  const from = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const to = now.toISOString();
  const range = `createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}`;
  const paidRange = `paidFrom=${encodeURIComponent(from)}&paidTo=${encodeURIComponent(to)}`;
  const occurredRange = `occurredFrom=${encodeURIComponent(from)}&occurredTo=${encodeURIComponent(to)}`;
  const channelId = 'a7000000-0000-7000-8000-000000000001';
  const supplierId = 'a5000000-0000-7000-8000-000000000001';
  const scenarios: Scenario[] = [
    { name: 'health.live', url: '/api/v1/health/live' },
    { name: 'health.ready', url: '/api/v1/health/ready' },
    { name: 'metrics.render', url: '/api/v1/metrics', headers: { 'x-metrics-token': 'performance-metrics-token-2026-long-enough' } },
    { name: 'merchant.auth.me', token: tokens.merchant, url: '/api/v1/merchant/auth/me' },
    { name: 'merchant.apps.list', token: tokens.merchant, url: '/api/v1/merchant/apps?limit=50' },
    { name: 'merchant.apps.network-allowlist', token: tokens.merchant, url: '/api/v1/merchant/apps/perf_10001/network-allowlist' },
    { name: 'merchant.products.cursor', token: tokens.merchant, url: '/api/v1/merchant/products?limit=50' },
    { name: 'merchant.products.page', token: tokens.merchant, url: '/api/v1/merchant/products?page=1&pageSize=50' },
    { name: 'merchant.products.channel-rates', token: tokens.merchant, url: '/api/v1/merchant/products/channel-rates' },
    { name: 'merchant.orders.cursor', token: tokens.merchant, url: `/api/v1/merchant/orders?${range}&limit=50` },
    { name: 'merchant.orders.page-deep', token: tokens.merchant, url: `/api/v1/merchant/orders?${range}&page=4000&pageSize=20` },
    { name: 'merchant.orders.filtered', token: tokens.merchant, url: `/api/v1/merchant/orders?${range}&${paidRange}&orderStatus=paid&channelCode=perf_channel&limit=50` },
    { name: 'merchant.orders.detail', token: tokens.merchant, url: `/api/v1/merchant/orders/${orderId}` },
    { name: 'merchant.orders.notifications', token: tokens.merchant, url: `/api/v1/merchant/orders/notifications?createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}&limit=50` },
    { name: 'merchant.finance.entries.first-page', token: tokens.merchant, url: `/api/v1/merchant/finance/entries?${occurredRange}&page=1&pageSize=50` },
    { name: 'merchant.finance.entries.deep-page', token: tokens.merchant, url: `/api/v1/merchant/finance/entries?${occurredRange}&page=4000&pageSize=20` },
    { name: 'merchant.finance.entries.filtered', token: tokens.merchant, url: `/api/v1/merchant/finance/entries?${occurredRange}&entryType=collection_credit&page=1&pageSize=50` },
    { name: 'merchant.dashboard', token: tokens.merchant, url: '/api/v1/merchant/dashboard' },
    { name: 'merchant.statistics.channel-success', token: tokens.merchant, url: `/api/v1/merchant/statistics/channel-success?${range}` },
    { name: 'merchant.statistics.daily-statements', token: tokens.merchant, url: `/api/v1/merchant/statements/daily?${range}&page=1&pageSize=31` },
    { name: 'merchant.statistics.channel-daily', token: tokens.merchant, url: `/api/v1/merchant/statistics/channel-daily?${range}&channelCode=perf_channel` },
    { name: 'merchant.withdrawals.balance', token: tokens.merchant, url: '/api/v1/merchant/withdrawals/available-balance' },
    { name: 'merchant.withdrawals.destinations', token: tokens.merchant, url: '/api/v1/merchant/withdrawals/payout-destinations' },
    { name: 'merchant.withdrawals.list', token: tokens.merchant, url: `/api/v1/merchant/withdrawals?createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}&limit=50` },
    { name: 'merchant.exports.list', token: tokens.merchant, url: '/api/v1/merchant/exports' },
    { name: 'manage.auth.me', token: tokens.platform, url: '/api/v1/manage/auth/me' },
    { name: 'manage.orders.list', token: tokens.platform, url: `/api/v1/manage/orders?${range}&limit=50` },
    { name: 'manage.orders.detail', token: tokens.platform, url: `/api/v1/manage/orders/${orderId}` },
    { name: 'manage.orders.financial-overview', token: tokens.platform, url: `/api/v1/manage/orders/financial-overview?${range}` },
    { name: 'manage.orders.notification-attempts', token: tokens.platform, url: `/api/v1/manage/orders/${orderId}/notification-attempts?limit=50` },
    { name: 'manage.audit-events', token: tokens.platform, url: '/api/v1/manage/audit-events?limit=50' },
    { name: 'manage.merchants.list', token: tokens.platform, url: '/api/v1/manage/merchants?limit=50' },
    { name: 'manage.merchants.detail', token: tokens.platform, url: '/api/v1/manage/merchants/10001' },
    { name: 'manage.merchants.apps', token: tokens.platform, url: '/api/v1/manage/merchants/10001/apps?limit=50' },
    { name: 'manage.merchants.products', token: tokens.platform, url: '/api/v1/manage/merchants/10001/products?limit=50' },
    { name: 'manage.agents.list', token: tokens.platform, url: '/api/v1/manage/agents?limit=50' },
    { name: 'manage.channels.list', token: tokens.platform, url: '/api/v1/manage/channels' },
    { name: 'manage.channels.rate-versions', token: tokens.platform, url: `/api/v1/manage/channels/${channelId}/rate-versions` },
    { name: 'manage.suppliers.list', token: tokens.platform, url: '/api/v1/manage/suppliers' },
    { name: 'manage.suppliers.connection-versions', token: tokens.platform, url: `/api/v1/manage/suppliers/${supplierId}/connection-versions` },
    { name: 'manage.products.list', token: tokens.platform, url: '/api/v1/manage/products' },
    { name: 'manage.settlements.list', token: tokens.platform, url: '/api/v1/manage/settlements?limit=50' },
    { name: 'manage.payout-destinations.list', token: tokens.platform, url: '/api/v1/manage/payout-destinations?merchantNo=10001&limit=50' },
    { name: 'manage.merchant-adjustments.list', token: tokens.platform, url: '/api/v1/manage/merchant-adjustments?merchantNo=10001&limit=50' },
    { name: 'manage.exports.list', token: tokens.platform, url: '/api/v1/manage/merchant-exports' },
    { name: 'agent.auth.me', token: tokens.agent, url: '/api/v1/agent/auth/me' },
    { name: 'agent.subagents.list', token: tokens.agent, url: '/api/v1/agent/subagents?limit=50' },
    { name: 'agent.merchants.list', token: tokens.agent, url: '/api/v1/agent/merchants?limit=50' },
    { name: 'agent.products.list', token: tokens.agent, url: '/api/v1/agent/products?limit=50' },
    { name: 'agent.orders.list', token: tokens.agent, url: `/api/v1/agent/orders?${range}&limit=50` },
    { name: 'agent.orders.detail', token: tokens.agent, url: `/api/v1/agent/orders/detail/${encodeURIComponent(agentOrderReference)}` },
    { name: 'agent.collection-statistics', token: tokens.agent, url: `/api/v1/agent/collection-statistics?${range}&limit=50` },
    { name: 'agent.dashboard', token: tokens.agent, url: '/api/v1/agent/dashboard' },
    { name: 'agent.finance-entries', token: tokens.agent, url: `/api/v1/agent/finance-entries?${occurredRange}&page=1&pageSize=50` },
    { name: 'agent.channel-statistics', token: tokens.agent, url: `/api/v1/agent/channel-statistics?${range}` },
    { name: 'agent.daily-statement', token: tokens.agent, url: `/api/v1/agent/daily-statement?${range}` },
    { name: 'agent.channel-daily-stats', token: tokens.agent, url: `/api/v1/agent/channel-daily-stats?${range}` },
    { name: 'agent.rates', token: tokens.agent, url: '/api/v1/agent/rates' },
    { name: 'channel.auth.me', token: tokens.channel, url: '/api/v1/channel/auth/me' },
    { name: 'channel.dashboard', token: tokens.channel, url: '/api/v1/channel/dashboard' },
    { name: 'channel.orders.list', token: tokens.channel, url: `/api/v1/channel/orders?${range}&page=1&pageSize=50` },
    { name: 'channel.finance-entries', token: tokens.channel, url: `/api/v1/channel/finance-entries?${occurredRange}&page=1&pageSize=50` },
    { name: 'channel.channel-statistics', token: tokens.channel, url: `/api/v1/channel/channel-statistics?${range}` },
    { name: 'channel.daily-statement', token: tokens.channel, url: `/api/v1/channel/daily-statement?${range}` },
    { name: 'channel.channel-daily-stats', token: tokens.channel, url: `/api/v1/channel/channel-daily-stats?${range}` },
    { name: 'channel.rates', token: tokens.channel, url: '/api/v1/channel/rates' },
    { expectedStatus: 503, name: 'manage.cold-orders.blocked-without-archive', token: tokens.platform, url: '/api/v1/manage/cold-orders?limit=50' },
    { expectedStatus: 503, name: 'merchant.status.execution-gate', url: '/api/v1/merchant/status' },
  ];
  return scenarios;
}

function markdownReport(input: {
  database: string;
  fixtureCounts: Record<string, string>;
  generatedAt: string;
  iterations: number;
  concurrency: number;
  slowApiMs: number;
  slowQueryMs: number;
  reports: readonly ScenarioReport[];
}): string {
  const slowApis = [...input.reports].filter((item) => item.slowApi).sort((left, right) => right.p95Ms - left.p95Ms);
  const slowQueries = input.reports.flatMap((item) => item.topQueries.map((query) => ({ endpoint: item.name, ...query })))
    .sort((left, right) => right.maxMs - left.maxMs)
    .slice(0, 20);
  const lines = [
    '# 四端订单、记录与统计 API 性能测试报告',
    '',
    `- 生成时间：${input.generatedAt}`,
    `- 数据库：\`${input.database}\`（本地隔离压测库）`,
    `- 压测数据：订单 ${input.fixtureCounts.orders}，订单注册 ${input.fixtureCounts.order_registry}，订单事件 ${input.fixtureCounts.order_events}，通知尝试 ${input.fixtureCounts.notification_attempts}，资金流水 ${input.fixtureCounts.finance_entries}，人工调账 ${input.fixtureCounts.manual_adjustments}`,
    `- 每个 API 实测请求：${input.iterations}，并发 worker：${input.concurrency}`,
    `- API P95 门槛：${input.slowApiMs} ms；慢查询阈值：${input.slowQueryMs} ms`,
    '',
    '## API 汇总',
    '',
    '| API | P50 ms | P95 ms | P99 ms | 最大 ms | RPS | 查询次数 | 慢查询次数 | 状态 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|',
    ...input.reports.map((item) => `| ${item.name} | ${item.p50Ms} | ${item.p95Ms} | ${item.p99Ms} | ${item.maxMs} | ${item.throughputRps} | ${item.queryCount} | ${item.slowQueryCount} | ${JSON.stringify(item.statusCounts)} |`),
    '',
    '## 慢 API',
    '',
    slowApis.length === 0 ? '没有超过阈值的 API。' : '| API | P95 ms | 最大 ms | 状态 |',
    ...(slowApis.length === 0 ? [] : [
      '|---|---:|---:|---|',
      ...slowApis.map((item) => `| ${item.name} | ${item.p95Ms} | ${item.maxMs} | ${JSON.stringify(item.statusCounts)} |`),
    ]),
    '',
    '## 慢查询',
    '',
    slowQueries.length === 0 ? '没有超过阈值的查询。' : '| API 场景 | 指纹 | 次数 | 最大 ms | 总 ms | 慢次数 | SQL（参数已由应用参数化） |',
    ...(slowQueries.length === 0 ? [] : [
      '|---|---|---:|---:|---:|---:|---|',
      ...slowQueries.map((item) => `| ${item.endpoint} | ${item.fingerprint} | ${item.count} | ${item.maxMs.toFixed(2)} | ${item.totalMs.toFixed(2)} | ${item.slowCount} | \`${item.query.replaceAll('|', '\\|')}\` |`),
    ]),
    '',
    '## 口径与限制',
    '',
    '- API 延迟包含 Nest/Fastify 路由、鉴权、业务服务、PostgreSQL 查询和 JSON 序列化；未包含真实浏览器渲染时间。',
    '- 只压测 GET 读接口；POST/PATCH/DELETE 等资金、权限、配置和通知写操作不自动执行，避免即使在隔离库也产生无必要的业务副作用。',
    '- 慢查询统计由 PostgreSQL 访问层按 SQL 模板指纹聚合，不记录绑定参数；慢查询阈值通过 `PERFORMANCE_SLOW_QUERY_MS` 控制。',
    '- `manage/cold-orders` 使用独立冷库，当前压测环境未配置冷库，因此将 503 作为预期阻断记录，不把它伪装成成功。',
    '',
  ];
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const databaseUrl = requirePerformanceDatabase();
  const iterations = Number(process.env.PERF_ITERATIONS ?? defaultIterations);
  const concurrency = Number(process.env.PERF_CONCURRENCY ?? defaultConcurrency);
  const slowApiMs = Number(process.env.PERF_SLOW_API_MS ?? defaultSlowApiMs);
  const slowQueryMs = Number(process.env.PERFORMANCE_SLOW_QUERY_MS ?? defaultSlowQueryMs);
  if (!Number.isInteger(iterations) || iterations < 5 || iterations > 1_000) throw new Error('PERF_ITERATIONS must be between 5 and 1000.');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) throw new Error('PERF_CONCURRENCY must be between 1 and 32.');

  process.env.NODE_ENV = 'test';
  process.env.APP_MODE = 'all';
  process.env.DATABASE_URL = databaseUrl;
  process.env.TEST_DATABASE_URL = databaseUrl;
  process.env.CONSOLE_TEST_DATABASE_URL = databaseUrl;
  process.env.METRICS_TOKEN = 'performance-metrics-token-2026-long-enough';
  process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{ merchantId, apiKey: 'performance-gateway-api-key-2026-long-enough' }]);
  process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON = JSON.stringify({ 'performance-mfa-v1': Buffer.alloc(32, 23).toString('base64url') });
  process.env.CONSOLE_MFA_ACTIVE_KEY_ID = 'performance-mfa-v1';
  process.env.PERFORMANCE_QUERY_STATS = 'true';
  process.env.PERFORMANCE_SLOW_QUERY_MS = String(slowQueryMs);
  process.env.RATE_LIMIT_MAX = '1000000';

  const fixturePool = new Pool({ connectionString: databaseUrl, max: 1 });
  const latestOrder = await fixturePool.query<{ id: string }>(
    'SELECT id::text AS id FROM payment_order WHERE merchant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
    [merchantId],
  );
  await fixturePool.end();
  const orderId = latestOrder.rows[0]?.id;
  if (!orderId) throw new Error('Performance fixture contains no order for detail endpoint testing.');

  const app = await createApplication(false, 'all');
  await app.init();
  try {
    let platformToken = await login(app, '/api/v1/manage/auth/login', {
      loginName: 'perf_platform', password: performancePassword, subjectType: 'platform',
      mfaCode: generateTotpCode(performanceMfaSecret),
    });
    const merchantToken = await login(app, '/api/v1/merchant/auth/login', {
      loginName: 'perf_merchant', password: performancePassword,
    });
    const agentToken = await login(app, '/api/v1/agent/auth/login', {
      loginName: 'perf_agent', password: performancePassword,
    });
    const channelToken = await login(app, '/api/v1/channel/auth/login', {
      loginName: 'perf_channel', password: performancePassword,
    });
    const postgres = app.get(PostgresService);
    const agentOrderReference = await resolveAgentOrderReference(app, agentToken);
    const scenarios = buildScenarios(
      { agent: agentToken, channel: channelToken, merchant: merchantToken, platform: platformToken },
      orderId,
      agentOrderReference,
    );
    const recentMfaPlatformScenarioNames = new Set([
      'manage.audit-events',
      'manage.exports.list',
      'manage.cold-orders.blocked-without-archive',
    ]);
    const reports: ScenarioReport[] = [];
    for (const [index, scenario] of scenarios.entries()) {
      if (recentMfaPlatformScenarioNames.has(scenario.name)) {
        platformToken = await login(app, '/api/v1/manage/auth/login', {
          loginName: 'perf_platform', password: performancePassword, subjectType: 'platform',
          mfaCode: generateTotpCode(performanceMfaSecret),
        });
        scenario.token = platformToken;
      }
      const report = await measureScenario(app, postgres, scenario, iterations, concurrency, slowApiMs);
      reports.push(report);
      console.log(JSON.stringify({
        progress: `${index + 1}/${scenarios.length}`,
        name: report.name,
        p50Ms: report.p50Ms,
        p95Ms: report.p95Ms,
        maxMs: report.maxMs,
        throughputRps: report.throughputRps,
        queryCount: report.queryCount,
        slowQueryCount: report.slowQueryCount,
        errorCount: report.errorCount,
        statusCounts: report.statusCounts,
      }));
    }

    const unexpectedErrors = reports.filter((report) => report.errorCount > 0);
    if (unexpectedErrors.length > 0) {
      throw new Error(`Performance benchmark found unexpected API statuses: ${unexpectedErrors.map((report) => `${report.name}=${JSON.stringify(report.statusCounts)}`).join(', ')}`);
    }
    const overBudgetApis = reports.filter((report) => report.slowApi);
    if (overBudgetApis.length > 0) {
      throw new Error(`Performance benchmark exceeded the API P95 budget: ${overBudgetApis.map((report) => `${report.name}=${report.p95Ms}ms`).join(', ')}`);
    }

    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      const countsResult = await pool.query(`
        SELECT
          (SELECT COUNT(*)::text FROM payment_order WHERE merchant_id = $1) AS orders,
          (SELECT COUNT(*)::text FROM payment_order_registry WHERE merchant_id = $1) AS order_registry,
          (SELECT COUNT(*)::text FROM order_event WHERE merchant_id = $1) AS order_events,
          (SELECT COUNT(*)::text FROM merchant_notification_attempt WHERE merchant_id = $1) AS notification_attempts,
          (SELECT COUNT(*)::text FROM merchant_finance_entry WHERE merchant_id = $1) AS finance_entries,
          (SELECT COUNT(*)::text FROM merchant_manual_adjustment WHERE merchant_id = $1) AS manual_adjustments
      `, [merchantId]);
      const fixtureCounts = countsResult.rows[0] as Record<string, string>;
      const generatedAt = new Date().toISOString();
      const output = {
        database: new URL(databaseUrl).pathname.slice(1),
        fixtureCounts,
        generatedAt,
        iterations,
        concurrency,
        slowApiMs,
        slowQueryMs,
        scenarioCount: reports.length,
        reports,
      };
      await mkdir('docs/performance', { recursive: true });
      await writeFile('docs/performance/merchant-api-performance-20260727.json', `${JSON.stringify(output, null, 2)}\n`, 'utf8');
      await writeFile('docs/merchant-api-performance-report-20260727.md', markdownReport(output), 'utf8');
      console.log(JSON.stringify({ report: 'docs/merchant-api-performance-report-20260727.md', json: 'docs/performance/merchant-api-performance-20260727.json', scenarioCount: reports.length }, null, 2));
    } finally {
      await pool.end();
    }
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
