import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import { MerchantPrincipal } from '../access/merchant-principal';
import { PostgresService } from '../persistence/postgres.service';
import { PaymentRegistrationService } from '../payments/payment-registration.service';

interface ActiveMerchantApplicationRow {
  app_id: string;
}

export interface MerchantTestOrderInput {
  amountFen: number;
  merchantOrderNo: string;
  notifyUrl: string;
  productCode: string;
}

/**
 * Bridges a merchant-console test form to the same durable registration path
 * used by signed merchant API requests. It never calls a supplier or marks an
 * order paid; the resulting order is intentionally a real `manual_test`
 * registration in the live order catalog.
 */
@Injectable()
export class MerchantTestOrderAdapter {
  constructor(
    private readonly postgres: PostgresService,
    private readonly paymentRegistrationService: PaymentRegistrationService,
  ) {}

  async register(principal: MerchantPrincipal, input: MerchantTestOrderInput) {
    const application = await this.postgres.query<ActiveMerchantApplicationRow>(`
      SELECT id::text AS app_id
      FROM merchant_app
      WHERE merchant_id = $1::integer
        AND status = 'active'
      ORDER BY created_at ASC, id ASC
      LIMIT 1
    `, [principal.merchantId]);
    const appId = application[0]?.app_id;
    if (!appId) {
      throw new ServiceUnavailableException({
        code: 'MERCHANT_TEST_ORDER_APPLICATION_UNAVAILABLE',
        message: '当前商户没有可用于测试订单的有效应用凭证。',
      });
    }

    return this.paymentRegistrationService.register(
      { merchantId: principal.merchantId, appId },
      {
        amountFen: input.amountFen,
        currency: 'CNY',
        merchantOrderNo: input.merchantOrderNo,
        notifyUrl: input.notifyUrl,
        productCode: input.productCode,
      },
      { eventSource: 'merchant_portal_test', orderSource: 'manual_test' },
    );
  }
}
