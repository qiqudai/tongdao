import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

@Controller('health')
export class HealthController {
  constructor(private readonly postgres: PostgresService) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await this.postgres.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      // A readiness probe must reflect whether this process can use the
      // authoritative order store without exposing connection details.
      throw new ServiceUnavailableException({
        code: 'PERSISTENCE_NOT_READY',
        message: 'Payment persistence is not ready.',
      });
    }
  }
}
