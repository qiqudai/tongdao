import { Controller, Get } from '@nestjs/common';

import { ApplicationConfigService } from '../config/application-config';

@Controller('task')
export class TaskController {
  constructor(private readonly config: ApplicationConfigService) {}

  @Get('status')
  status() {
    return {
      merchantNotification: {
        automaticAttemptLimit: 53,
        enabled: this.config.value.merchantNotification.workerEnabled,
        pollIntervalMs: this.config.value.merchantNotification.pollIntervalMs,
        retryDelaysSeconds: [60, 120, 300, 600, 1_800, 3_600, 'then every 3600 seconds'],
      },
      merchantExport: {
        enabled: this.config.value.merchantExport.workerEnabled,
        pollIntervalMs: this.config.value.merchantExport.pollIntervalMs,
      },
      coldArchive: {
        enabled: false,
        reason: 'Cold-archive copy/recovery remains an explicitly invoked internal operation until hot-row deletion and runtime-log archival are implemented.',
      },
    };
  }
}
