import { ForbiddenException, Injectable } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { MerchantStatisticsRepository } from './merchant-statistics.repository';

@Injectable()
export class MerchantStatisticsService {
  constructor(private readonly merchantStatisticsRepository: MerchantStatisticsRepository) {}

  async dashboard(principal: ConsolePrincipal, input: { asOf: Date; todayFrom: Date; trendFrom: Date }) {
    return this.merchantStatisticsRepository.dashboard({ ...input, merchantId: this.requireMerchantScope(principal) });
  }

  async channelSuccess(principal: ConsolePrincipal, input: { createdFrom: Date; createdTo: Date }) {
    return this.merchantStatisticsRepository.channelSuccess({ ...input, merchantId: this.requireMerchantScope(principal) });
  }

  async dailyStatements(principal: ConsolePrincipal, input: {
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    offset: number;
  }) {
    return this.merchantStatisticsRepository.dailyStatements({ ...input, merchantId: this.requireMerchantScope(principal) });
  }

  async channelDaily(principal: ConsolePrincipal, input: { channelCode?: string; createdFrom: Date; createdTo: Date }) {
    return this.merchantStatisticsRepository.channelDaily({ ...input, merchantId: this.requireMerchantScope(principal) });
  }

  private requireMerchantScope(principal: ConsolePrincipal): string {
    if (principal.subjectType !== 'merchant' || !principal.merchantId) {
      throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    }
    return principal.merchantId;
  }
}
