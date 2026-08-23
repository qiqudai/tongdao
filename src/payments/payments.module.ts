import { Module } from '@nestjs/common';

import { AccessModule } from '../access/access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ServiceModule } from '../service/service.module';
import { PaymentCallbackSettlementService } from './payment-callback-settlement.service';
import { AgentCallbackIngressService } from './agent-callback-ingress.service';
import { AgentCallbackController } from './agent-callback.controller';
import { MerchantPayinAuthService } from './merchant-payin-auth.service';
import { MerchantPayinController } from './merchant-payin.controller';
import { PaymentsController } from './payments.controller';
import { MerchantProductPricingRepository } from './merchant-product-pricing.repository';
import { PaymentOrderRepository } from './payment-order.repository';
import { PaymentRouteSelectionRepository } from './payment-route-selection.repository';
import { PaymentRegistrationService } from './payment-registration.service';

@Module({
  imports: [AccessModule, PersistenceModule, ServiceModule],
  controllers: [PaymentsController, MerchantPayinController, AgentCallbackController],
  providers: [
    MerchantProductPricingRepository,
    PaymentRouteSelectionRepository,
    PaymentOrderRepository,
    PaymentRegistrationService,
    PaymentCallbackSettlementService,
    AgentCallbackIngressService,
    MerchantPayinAuthService,
  ],
  exports: [PaymentRegistrationService, PaymentCallbackSettlementService],
})
export class PaymentsModule {}
