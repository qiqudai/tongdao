import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { AgentSettlementService } from '../agent/agent-settlement.service';
import { ApplicationConfigService } from '../config/application-config';

/**
 * PostgreSQL uniqueness and row locks make this safe in multiple task
 * processes.  Polling also catches up the prior Asia/Shanghai business day
 * after a short outage instead of silently missing the 00:00 boundary.
 */
@Injectable()
export class AgentSettlementWorker implements OnModuleDestroy, OnModuleInit {
  private readonly logger = new Logger(AgentSettlementWorker.name);
  private running = false;
  private stopping = false;
  private timer?: NodeJS.Timeout;
  private activeTick?: Promise<void>;

  constructor(
    private readonly config: ApplicationConfigService,
    private readonly agentSettlementService: AgentSettlementService,
  ) {}

  onModuleInit(): void {
    if (!this.config.value.merchantNotification.workerEnabled) return;
    this.startTick();
    this.timer = setInterval(() => this.startTick(), 60_000);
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
      await this.agentSettlementService.generateDueSettlements();
    } catch {
      this.logger.error('Agent daily settlement generation failed.');
    } finally {
      this.running = false;
    }
  }
}
