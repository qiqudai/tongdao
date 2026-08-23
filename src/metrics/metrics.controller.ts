import { Controller, Get, Header, UseGuards } from '@nestjs/common';

import { MetricsGuard } from './metrics.guard';
import { MetricsService } from './metrics.service';

@Controller('metrics')
@UseGuards(MetricsGuard)
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @Header('cache-control', 'no-store')
  async render(): Promise<string> {
    return this.metrics.render();
  }
}
