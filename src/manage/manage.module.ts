import { Module } from '@nestjs/common';

import { ServiceModule } from '../service/service.module';
import { ConsoleAccessModule } from '../console-access/console-access.module';
import { ManageAgentSettlementModule } from '../manage-agent-settlements/manage-agent-settlement.module';
import { ManageProductModule } from '../manage-products/manage-product.module';
import { ManageChannelRouteModule } from '../manage-channel-routes/manage-channel-route.module';
import { ManageChannelModule } from '../manage-channels/manage-channel.module';
import { ManageOrderCatalogModule } from '../manage-orders/manage-order-catalog.module';
import { ManageMerchantCatalogModule } from '../manage-merchants/manage-merchant-catalog.module';
import { ManageAgentCatalogModule } from '../manage-agents/manage-agent-catalog.module';
import { ManageAuditModule } from '../manage-audit/manage-audit.module';
import { ManageSupplierModule } from '../manage-suppliers/manage-supplier.module';
import { ManageColdArchiveModule } from '../manage-archive/manage-cold-archive.module';
import { SettlementModule } from '../settlement/settlement.module';
import { ManageSettlementController } from '../settlement/manage-settlement.controller';
import { ConsoleAuthController } from '../console-access/console-auth.controller';
import { ConsoleSecurityController } from '../console-access/console-security.controller';
import { ConsoleIdentityController } from '../console-access/console-identity.controller';
import { ManageController } from './manage.controller';
import { MerchantExportModule } from '../merchant-export/merchant-export.module';
import { ManageMerchantExportController } from '../merchant-export/manage-merchant-export.controller';
import { PartnerWithdrawalModule } from '../partner-withdrawals/partner-withdrawal.module';
import { ManagePartnerWithdrawalController } from '../partner-withdrawals/manage-partner-withdrawal.controller';
import { MerchantIntegrationEndpointModule } from '../merchant/merchant-integration-endpoint.module';
import { ManageMerchantIntegrationEndpointController } from '../merchant/manage-merchant-integration-endpoint.controller';
import { MerchantSuccessRateThresholdModule } from '../merchant/merchant-success-rate-threshold.module';
import { ManageMerchantSuccessRateThresholdController } from '../merchant/manage-merchant-success-rate-threshold.controller';

@Module({
  imports: [ConsoleAccessModule, ManageAgentSettlementModule, ManageProductModule, ManageSupplierModule, ManageChannelModule, ManageChannelRouteModule, ManageOrderCatalogModule, ManageMerchantCatalogModule, ManageAgentCatalogModule, ManageAuditModule, ManageColdArchiveModule, SettlementModule, ServiceModule, MerchantExportModule, PartnerWithdrawalModule, MerchantIntegrationEndpointModule, MerchantSuccessRateThresholdModule],
  controllers: [ManageController, ConsoleAuthController, ConsoleSecurityController, ConsoleIdentityController, ManageSettlementController, ManageMerchantExportController, ManagePartnerWithdrawalController, ManageMerchantIntegrationEndpointController, ManageMerchantSuccessRateThresholdController],
})
export class ManageModule {}
