import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { PostgresTransaction } from '../persistence/postgres.service';

type ChannelAmountRuleType = 'fixed' | 'range';

interface RouteCandidateRow {
  route_id: string;
  route_version: number;
  route_merchant_id: string | null;
  priority: number;
  weight: number;
  supplier_connection_version_id: string;
  supplier_id: string;
  channel_code: string | null;
  channel_name: string | null;
  channel_partner_id: number | null;
  channel_account_version_id: string | null;
  amount_rule_type: ChannelAmountRuleType | null;
  fixed_amounts_fen: readonly string[] | null;
  min_amount_fen: string | null;
  max_amount_fen: string | null;
  cost_rate_bps: number | null;
  cost_fixed_fee_fen: string | null;
  merchant_operating_rate_bps: number | null;
  merchant_operating_fixed_fee_fen: string | null;
  agent_operating_rate_bps: number | null;
  agent_operating_fixed_fee_fen: string | null;
}

export interface PaymentRouteSnapshot {
  selectorVersion: 2;
  routeVersionId: string;
  routeVersion: number;
  routeMerchantId: string | null;
  priority: number;
  weight: number;
  supplierConnectionVersionId: string;
  supplierId: string;
  channelCode: string | null;
  channelName: string | null;
  channelPartnerId: string | null;
  channelAccountVersionId: string | null;
  channelAmountRuleType: ChannelAmountRuleType | null;
  channelCostRateBps: number | null;
  channelCostFixedFeeFen: number | null;
  merchantOperatingRateBps: number | null;
  merchantOperatingFixedFeeFen: number | null;
  agentOperatingRateBps: number | null;
  agentOperatingFixedFeeFen: number | null;
}

function routingUnavailable(message: string): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PAYMENT_ROUTE_UNAVAILABLE',
    message,
  });
}

function asSafeFen(value: string | null, field: string): number {
  if (value === null) throw routingUnavailable(`Published channel route has no ${field}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw routingUnavailable(`Published channel route has an unsafe ${field}.`);
  }
  return parsed;
}

function amountIsEligible(candidate: RouteCandidateRow, amountFen: number): boolean {
  if (candidate.channel_account_version_id === null) return true;
  if (candidate.amount_rule_type === 'fixed') {
    return candidate.fixed_amounts_fen?.some((amount) => asSafeFen(amount, 'fixed amount') === amountFen) ?? false;
  }
  if (candidate.amount_rule_type === 'range') {
    const minimum = asSafeFen(candidate.min_amount_fen, 'minimum amount');
    const maximum = asSafeFen(candidate.max_amount_fen, 'maximum amount');
    return amountFen >= minimum && amountFen <= maximum;
  }
  throw routingUnavailable('Published channel route has an invalid amount rule.');
}

function chooseCandidate(
  candidates: readonly RouteCandidateRow[],
  orderId: string,
  merchantId: string,
  productId: string,
): RouteCandidateRow {
  const first = candidates[0];
  if (!first) throw routingUnavailable('No published channel route is available for this product and amount.');
  const priorityCandidates = candidates.filter((candidate) => candidate.priority === first.priority);
  const totalWeight = priorityCandidates.reduce((total, candidate) => total + candidate.weight, 0);
  if (!Number.isSafeInteger(totalWeight) || totalWeight < 1) {
    throw routingUnavailable('Published channel-route weights are invalid.');
  }
  const routeKey = priorityCandidates.map((candidate) => candidate.route_id).join(',');
  const bucket = createHash('sha256')
    .update(`${orderId}:${merchantId}:${productId}:${routeKey}`)
    .digest()
    .readUInt32BE(0) % totalWeight;
  let cursor = 0;
  for (const candidate of priorityCandidates) {
    cursor += candidate.weight;
    if (bucket < cursor) return candidate;
  }
  throw routingUnavailable('Published channel-route weights could not select a route.');
}

@Injectable()
export class PaymentRouteSelectionRepository {
  async resolveSnapshot(
    transaction: PostgresTransaction,
    input: { orderId: string; merchantId: string; productId: string; amountFen: number },
  ): Promise<PaymentRouteSnapshot> {
    const [directCandidates, accountCandidates] = await Promise.all([
      this.listDirectCandidates(transaction, input.productId),
      this.listAccountCandidates(transaction, input.productId),
    ]);
    const candidates = [...directCandidates, ...accountCandidates].sort(
      (left, right) => left.priority - right.priority || left.route_id.localeCompare(right.route_id),
    );
    const hasMerchantScope = candidates.some((candidate) => candidate.route_merchant_id === input.merchantId);
    const scopedCandidates = candidates.filter((candidate) => (
      hasMerchantScope ? candidate.route_merchant_id === input.merchantId : candidate.route_merchant_id === null
    ));
    const amountEligibleCandidates = scopedCandidates.filter((candidate) => amountIsEligible(candidate, input.amountFen));
    const selected = chooseCandidate(amountEligibleCandidates, input.orderId, input.merchantId, input.productId);

    return {
      selectorVersion: 2,
      routeVersionId: selected.route_id,
      routeVersion: selected.route_version,
      routeMerchantId: selected.route_merchant_id,
      priority: selected.priority,
      weight: selected.weight,
      supplierConnectionVersionId: selected.supplier_connection_version_id,
      supplierId: selected.supplier_id,
      channelCode: selected.channel_code,
      channelName: selected.channel_name,
      channelPartnerId: selected.channel_partner_id === null ? null : String(selected.channel_partner_id),
      channelAccountVersionId: selected.channel_account_version_id,
      channelAmountRuleType: selected.amount_rule_type,
      channelCostRateBps: selected.cost_rate_bps,
      channelCostFixedFeeFen: selected.cost_fixed_fee_fen === null
        ? null
        : asSafeFen(selected.cost_fixed_fee_fen, 'cost fixed fee'),
      merchantOperatingRateBps: selected.merchant_operating_rate_bps,
      merchantOperatingFixedFeeFen: selected.merchant_operating_fixed_fee_fen === null
        ? null
        : asSafeFen(selected.merchant_operating_fixed_fee_fen, 'merchant operating fixed fee'),
      agentOperatingRateBps: selected.agent_operating_rate_bps,
      agentOperatingFixedFeeFen: selected.agent_operating_fixed_fee_fen === null
        ? null
        : asSafeFen(selected.agent_operating_fixed_fee_fen, 'agent operating fixed fee'),
    };
  }

  private async listDirectCandidates(
    transaction: PostgresTransaction,
    productId: string,
  ): Promise<readonly RouteCandidateRow[]> {
    return transaction.query<RouteCandidateRow>(`
      SELECT route.id AS route_id,
             route.version AS route_version,
             route.merchant_id::text AS route_merchant_id,
             route.priority,
             route.weight,
             connection.id AS supplier_connection_version_id,
             supplier.id AS supplier_id,
             NULL::varchar AS channel_code,
             NULL::varchar AS channel_name,
             NULL::integer AS channel_partner_id,
             NULL::uuid AS channel_account_version_id,
             NULL::varchar AS amount_rule_type,
             NULL::bigint[] AS fixed_amounts_fen,
             NULL::bigint AS min_amount_fen,
             NULL::bigint AS max_amount_fen,
             NULL::integer AS cost_rate_bps,
             NULL::bigint AS cost_fixed_fee_fen,
             NULL::integer AS merchant_operating_rate_bps,
             NULL::bigint AS merchant_operating_fixed_fee_fen,
             NULL::integer AS agent_operating_rate_bps,
             NULL::bigint AS agent_operating_fixed_fee_fen
      FROM product_channel_route_version AS route
      INNER JOIN product ON product.id = route.product_id AND product.status = 'active'
      INNER JOIN supplier_connection_version AS connection
        ON connection.id = route.supplier_connection_version_id
       AND connection.status = 'published'
      INNER JOIN supplier ON supplier.id = connection.supplier_id AND supplier.status = 'active'
      WHERE route.product_id = $1
        AND route.status = 'published'
        AND route.supplier_connection_version_id IS NOT NULL
      ORDER BY route.priority ASC, route.id ASC
      FOR KEY SHARE OF route, product, connection, supplier
    `, [productId]);
  }

  private async listAccountCandidates(
    transaction: PostgresTransaction,
    productId: string,
  ): Promise<readonly RouteCandidateRow[]> {
    return transaction.query<RouteCandidateRow>(`
      SELECT route.id AS route_id,
             route.version AS route_version,
             route.merchant_id::text AS route_merchant_id,
             route.priority,
             route.weight,
             connection.id AS supplier_connection_version_id,
             supplier.id AS supplier_id,
             channel.channel_code,
             channel.display_name AS channel_name,
             channel.channel_partner_id,
             account_version.id AS channel_account_version_id,
             account_version.amount_rule_type,
             account_version.fixed_amounts_fen,
             account_version.min_amount_fen,
             account_version.max_amount_fen,
             account_version.cost_rate_bps,
             account_version.cost_fixed_fee_fen,
             account_version.merchant_operating_rate_bps,
             account_version.merchant_operating_fixed_fee_fen,
             account_version.agent_operating_rate_bps,
             account_version.agent_operating_fixed_fee_fen
      FROM product_channel_route_version AS route
      INNER JOIN product ON product.id = route.product_id AND product.status = 'active'
      INNER JOIN payment_channel_account_version AS account_version
        ON account_version.id = route.channel_account_version_id
       AND account_version.status = 'published'
      INNER JOIN payment_channel_account AS account
        ON account.id = account_version.channel_account_id
       AND account.status = 'active'
      INNER JOIN payment_channel AS channel
        ON channel.id = account.channel_id
       AND channel.status = 'active'
      INNER JOIN supplier ON supplier.id = channel.supplier_id AND supplier.status = 'active'
      INNER JOIN supplier_connection_version AS connection
        ON connection.id = account_version.supplier_connection_version_id
       AND connection.status = 'published'
       AND connection.supplier_id = channel.supplier_id
      WHERE route.product_id = $1
        AND route.status = 'published'
        AND route.channel_account_version_id IS NOT NULL
      ORDER BY route.priority ASC, route.id ASC
      FOR KEY SHARE OF route, product, account_version, account, channel, supplier, connection
    `, [productId]);
  }
}
