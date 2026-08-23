import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { PartnerPortalService } from './partner-portal.service';

@Module({
  imports: [PersistenceModule],
  providers: [PartnerPortalService],
  exports: [PartnerPortalService],
})
export class PartnerPortalModule {}
