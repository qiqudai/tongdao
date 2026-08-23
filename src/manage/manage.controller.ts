import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { PostgresService } from '../persistence/postgres.service';

@Controller('manage')
export class ManageController {
  constructor(private readonly moduleRef: ModuleRef) {}

  @Get('status')
  async status() {
    try {
      await this.moduleRef.get(PostgresService, { strict: false }).query('SELECT 1');
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException({
        code: 'PERSISTENCE_NOT_READY',
        message: 'Management persistence is not ready.',
      });
    }
  }
}
