import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { ApplicationConfigService } from '../config/application-config';
import { MerchantNotificationService } from '../merchant-notifications/merchant-notification.service';

/**
 * A task-only polling worker.  Claims and leases live in PostgreSQL, so more
 * than one task process is safe; test processes intentionally do not start a
 * background worker and invoke the service explicitly instead.
 */
@Injectable()
export class MerchantNotificationWorker implements OnModuleDestroy, OnModuleInit {
  private readonly logger = new Logger(MerchantNotificationWorker.name);
  private running = false;
  private stopping = false;
  private timer?: NodeJS.Timeout;
  private activeTick?: Promise<void>;

  constructor(
    private readonly config: ApplicationConfigService,
    private readonly merchantNotificationService: MerchantNotificationService,
  ) {}

  onModuleInit(): void {
    if (!this.config.value.merchantNotification.workerEnabled) return;
    this.startTick();
    this.timer = setInterval(() => this.startTick(), this.config.value.merchantNotification.pollIntervalMs);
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
      await this.merchantNotificationService.runDueBatch();
    } catch {
      // Do not include raw target URLs, response bodies, or credential errors
      // in process logs.  The schedule retains a safe operational error.
      this.logger.error('Merchant notification task batch failed.');
    } finally {
      this.running = false;
    }
  }
}
