import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

@Controller('merchant')
export class MerchantController {
  constructor(private readonly postgres: PostgresService) {}

  @Get('status')
  async status() {
    try {
      await this.postgres.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException({
        code: 'PERSISTENCE_NOT_READY',
        message: 'Merchant persistence is not ready.',
      });
    }
  }
}
