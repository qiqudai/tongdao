import { ForbiddenException, Injectable, Optional } from '@nestjs/common';

import { MerchantAccessService } from '../access/merchant-access.service';
import { MerchantPrincipal } from '../access/merchant-principal';
import { PaymentRequest } from './payment-request.schema';
import {
  PaymentOrderRepository,
  PaymentOrderSource,
  PaymentRegistrationEventSource,
  PaymentRegistrationResult,
} from './payment-order.repository';

/**
 * Application service intentionally kept off the public payment controller
 * until channel routing is implemented. It provides the transaction boundary
 * that the routing milestone will call before any external side effect.
 */
@Injectable()
export class PaymentRegistrationService {
  constructor(
    private readonly paymentOrderRepository: PaymentOrderRepository,
    @Optional() private readonly merchantAccessService?: MerchantAccessService,
  ) {}

  async register(
    principal: MerchantPrincipal,
    request: PaymentRequest,
    options: { eventSource?: PaymentRegistrationEventSource; orderSource?: PaymentOrderSource } = {},
  ): Promise<PaymentRegistrationResult> {
    if (this.merchantAccessService && !await this.merchantAccessService.isCallbackTargetAllowed(principal, request.notifyUrl)) {
      throw new ForbiddenException({
        code: 'MERCHANT_CALLBACK_TARGET_NOT_ALLOWED',
        message: 'The callback target is not permitted by this application network allowlist.',
      });
    }
    return this.paymentOrderRepository.register(principal, request, options);
  }
}
