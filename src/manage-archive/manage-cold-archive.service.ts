import { Injectable, NotFoundException } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService } from '../persistence/postgres.service';
import { ColdArchiveService } from '../task/cold-archive.service';

@Injectable()
export class ManageColdArchiveService {
  constructor(
    private readonly coldArchiveService: ColdArchiveService,
    private readonly postgres: PostgresService,
  ) {}

  async readOrder(input: {
    actorUserId: string;
    orderId: string;
    requestId: string;
    sourceIp?: string;
  }) {
    const order = await this.coldArchiveService.readArchivedPaymentOrder(input.orderId);
    if (!order) throw new NotFoundException({ code: 'COLD_ORDER_NOT_FOUND' });

    await this.postgres.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3, 'cold_data.order_recovered', 'payment_order', $4::uuid, $5::inet,
        jsonb_build_object('sourceDayUtc', $6::text, 'eventCount', $7::integer), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.orderId,
      input.sourceIp ?? null,
      order.sourceDayUtc,
      order.events.length,
    ]);
    return order;
  }

  async listOrders(input: {
    actorUserId: string;
    afterCreatedAt?: Date;
    afterOrderId?: string;
    limit: number;
    merchantId?: string;
    merchantOrderNo?: string;
    orderStatus?: string;
    requestId: string;
    sourceDayUtc?: string;
    sourceIp?: string;
  }) {
    const orders = await this.coldArchiveService.listArchivedPaymentOrders(input);
    await this.postgres.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, source_ip, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3, 'cold_data.orders_listed', 'cold_data.payment_order', $4::inet,
        jsonb_build_object(
          'returnedCount', $5::integer,
          'merchantId', $6::integer,
          'merchantOrderNo', $7::text,
          'orderStatus', $8::text,
          'sourceDayUtc', $9::text
        ), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.sourceIp ?? null,
      orders.length,
      input.merchantId ?? null,
      input.merchantOrderNo ?? null,
      input.orderStatus ?? null,
      input.sourceDayUtc ?? null,
    ]);
    return orders;
  }
}
