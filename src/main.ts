import 'dotenv/config';

import { Logger } from '@nestjs/common';

import { ApplicationConfigService } from './config/application-config';
import { readApplicationMode } from './core/application-mode';
import { createApplication } from './app.factory';

async function bootstrap(): Promise<void> {
  const mode = readApplicationMode(process.env.APP_MODE);
  const app = await createApplication({
    level: process.env.LOG_LEVEL ?? 'info',
  redact: ['req.headers.authorization', 'req.headers.x-api-key', 'req.headers.x-merchant-export-download-token', 'res.headers.authorization'],
  }, mode);
  const config = app.get(ApplicationConfigService).value;

  new Logger('Bootstrap').warn('Payment execution is disabled until durable persistence is implemented.');
  new Logger('Bootstrap').log(`Starting ${config.mode} runtime on ${config.host}:${config.port}.`);
  await app.listen({ host: config.host, port: config.port });
}

void bootstrap();
