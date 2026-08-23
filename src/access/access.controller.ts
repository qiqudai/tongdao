import { Controller, Get, Req, UseGuards } from '@nestjs/common';

import { MerchantAccessGuard, MerchantRequest } from './merchant-access.guard';

@Controller('access')
@UseGuards(MerchantAccessGuard)
export class AccessController {
  @Get('context')
  context(@Req() request: MerchantRequest) {
    return {
      merchantId: request.merchant?.merchantId,
      appId: request.merchant?.appId,
    };
  }
}
