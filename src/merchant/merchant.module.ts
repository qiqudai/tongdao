import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ServiceModule } from '../service/service.module';
import { PaymentsModule } from '../payments/payments.module';
import { SettlementModule } from '../settlement/settlement.module';
import { MerchantSettlementController } from '../settlement/merchant-settlement.controller';
import { MerchantAuthController } from './merchant-auth.controller';
import { MerchantController } from './merchant.controller';
import { MerchantProductCatalogController } from './merchant-product-catalog.controller';
import { MerchantProductCatalogRepository } from './merchant-product-catalog.repository';
import { MerchantProductCatalogService } from './merchant-product-catalog.service';
import { MerchantOrderCatalogController } from './merchant-order-catalog.controller';
import { MerchantOrderCatalogRepository } from './merchant-order-catalog.repository';
import { MerchantOrderCatalogService } from './merchant-order-catalog.service';
import { MerchantFinanceCatalogController } from './merchant-finance-catalog.controller';
import { MerchantFinanceCatalogRepository } from './merchant-finance-catalog.repository';
import { MerchantFinanceCatalogService } from './merchant-finance-catalog.service';
import { MerchantStatisticsController } from './merchant-statistics.controller';
import { MerchantStatisticsRepository } from './merchant-statistics.repository';
import { MerchantStatisticsService } from './merchant-statistics.service';
import { MerchantExportModule } from '../merchant-export/merchant-export.module';
import { MerchantExportController } from '../merchant-export/merchant-export.controller';
import { MerchantTestOrderAdapter } from './merchant-test-order.adapter';
import { MerchantIntegrationEndpointModule } from './merchant-integration-endpoint.module';
import { MerchantIntegrationEndpointController } from './merchant-integration-endpoint.controller';
import { MerchantSuccessRateThresholdModule } from './merchant-success-rate-threshold.module';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule, ServiceModule, SettlementModule, MerchantExportModule, PaymentsModule, MerchantIntegrationEndpointModule, MerchantSuccessRateThresholdModule],
  controllers: [MerchantController, MerchantAuthController, MerchantProductCatalogController, MerchantOrderCatalogController, MerchantFinanceCatalogController, MerchantStatisticsController, MerchantSettlementController, MerchantExportController, MerchantIntegrationEndpointController],
  providers: [
    MerchantProductCatalogRepository,
    MerchantProductCatalogService,
    MerchantOrderCatalogRepository,
    MerchantOrderCatalogService,
    MerchantFinanceCatalogRepository,
    MerchantFinanceCatalogService,
    MerchantStatisticsRepository,
    MerchantStatisticsService,
    MerchantTestOrderAdapter,
  ],
})
export class MerchantModule {}
