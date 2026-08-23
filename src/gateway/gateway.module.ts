import { Module } from '@nestjs/common';

import { AccessModule } from '../access/access.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [AccessModule, PaymentsModule],
})
export class GatewayModule {}
