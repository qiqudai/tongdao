import { Module } from '@nestjs/common';

import { ExecutionGateService } from './execution-gate.service';

@Module({
  providers: [ExecutionGateService],
  exports: [ExecutionGateService],
})
export class ServiceModule {}
