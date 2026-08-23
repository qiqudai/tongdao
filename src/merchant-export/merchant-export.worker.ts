import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { ApplicationConfigService } from '../config/application-config';
import { MerchantExportService } from './merchant-export.service';

/** Task runtime only: PostgreSQL row locking makes multiple workers safe. */
@Injectable()
export class MerchantExportWorker implements OnModuleDestroy, OnModuleInit {
  private readonly logger = new Logger(MerchantExportWorker.name);
  private running = false;
  private stopping = false;
  private timer?: NodeJS.Timeout;
  private activeTick?: Promise<void>;

  constructor(
    private readonly config: ApplicationConfigService,
    private readonly merchantExportService: MerchantExportService,
  ) {}

  onModuleInit(): void {
    if (!this.config.value.merchantExport.workerEnabled) return;
    this.startTick();
    this.timer = setInterval(() => this.startTick(), this.config.value.merchantExport.pollIntervalMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.activeTick;
  }

  private startTick(): void {
    if (this.stopping || this.activeTick) return;
    const activeTick = this.tick();
    this.activeTick = activeTick;
    void activeTick.finally(() => {
      if (this.activeTick === activeTick) this.activeTick = undefined;
    });
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.merchantExportService.cleanupExpiredFiles();
      await this.merchantExportService.processNextQueuedTask();
    } catch {
      // Task and audit rows retain safe errors; process logs must not expose
      // filters, token material, CSV content, or merchant data.
      this.logger.error('Merchant export task batch failed.');
    } finally {
      this.running = false;
    }
  }
}
