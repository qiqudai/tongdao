import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { PostgresService } from '../persistence/postgres.service';
import {
  ManageChannelRouteRepository,
  ProductChannelRouteLock,
  ProductChannelRouteRecord,
} from './manage-channel-route.repository';

export interface ChannelRouteManagementContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

function routeSummary(route: ProductChannelRouteRecord | ProductChannelRouteLock): Record<string, unknown> {
  if ('productId' in route) {
    return {
      productId: route.productId,
      merchantId: route.merchantId,
      supplierConnectionVersionId: route.supplierConnectionVersionId,
      channelAccountVersionId: route.channelAccountVersionId,
      version: route.version,
      priority: route.priority,
      weight: route.weight,
      status: route.status,
      createdByUserId: route.createdByUserId,
      publishedByUserId: route.publishedByUserId,
      rejectedByUserId: route.rejectedByUserId,
    };
  }
  return {
    productId: route.product_id,
    merchantId: route.merchant_id === null ? null : String(route.merchant_id),
    supplierConnectionVersionId: route.supplier_connection_version_id,
    channelAccountVersionId: route.channel_account_version_id,
    version: route.version,
    priority: route.priority,
    weight: route.weight,
    status: route.status,
    createdByUserId: String(route.created_by_user_id),
    publishedByUserId: route.published_by_user_id === null ? null : String(route.published_by_user_id),
    rejectedByUserId: route.rejected_by_user_id === null ? null : String(route.rejected_by_user_id),
  };
}

@Injectable()
export class ManageChannelRouteService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly repository: ManageChannelRouteRepository,
  ) {}

  listRoutes(productId: string, merchantId?: string): Promise<readonly ProductChannelRouteRecord[]> {
    return this.repository.listRoutes(productId, merchantId);
  }

  async createRouteVersion(input: {
    productId: string;
    merchantId?: string;
    supplierConnectionVersionId?: string;
    channelAccountVersionId?: string;
    priority: number;
    weight: number;
    reason: string;
  }, context: ChannelRouteManagementContext): Promise<ProductChannelRouteRecord> {
    return this.postgres.transaction(async (transaction) => {
      const sourceCount = Number(input.supplierConnectionVersionId !== undefined) + Number(input.channelAccountVersionId !== undefined);
      if (sourceCount !== 1) throw new ConflictException({ code: 'PRODUCT_CHANNEL_ROUTE_SOURCE_REQUIRED' });
      const product = await this.repository.lockProduct(transaction, input.productId);
      if (!product) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND' });
      if (product.status !== 'active') throw new ConflictException({ code: 'PRODUCT_NOT_ACTIVE' });
      if (!await this.repository.routeSourceIsPublished(transaction, input)) {
        throw new ConflictException({ code: 'PRODUCT_CHANNEL_ROUTE_SOURCE_NOT_PUBLISHED' });
      }
      const route = await this.repository.createPublishedRouteVersion(transaction, {
        ...input,
        createdByUserId: context.principal.userId,
      });
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'product_channel_route.published',
        resourceId: route.id,
        sourceIp: context.sourceIp,
        reason: input.reason,
        afterSummary: routeSummary(route),
      });
      return route;
    });
  }

  async activateLegacyRouteVersion(
    productId: string,
    routeId: string,
    reason: string,
    context: ChannelRouteManagementContext,
  ): Promise<ProductChannelRouteRecord> {
    return this.postgres.transaction(async (transaction) => {
      const route = await this.repository.lockRouteVersion(transaction, productId, routeId);
      if (!route) throw new NotFoundException({ code: 'PRODUCT_CHANNEL_ROUTE_VERSION_NOT_FOUND' });
      if (route.status !== 'draft') throw new ConflictException({ code: 'PRODUCT_CHANNEL_ROUTE_NOT_DRAFT' });
      if (route.product_status !== 'active') throw new ConflictException({ code: 'PRODUCT_NOT_ACTIVE' });
      if (!await this.repository.routeSourceIsPublished(transaction, {
        supplierConnectionVersionId: route.supplier_connection_version_id ?? undefined,
        channelAccountVersionId: route.channel_account_version_id ?? undefined,
      })) {
        throw new ConflictException({ code: 'PRODUCT_CHANNEL_ROUTE_SOURCE_NOT_PUBLISHED' });
      }
      const activated = await this.repository.activateLegacyRouteVersion(
        transaction,
        route.id,
        context.principal.userId,
      );
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'product_channel_route.legacy_draft_activated',
        resourceId: activated.id,
        sourceIp: context.sourceIp,
        reason,
        beforeSummary: routeSummary(route),
        afterSummary: routeSummary(activated),
      });
      return activated;
    });
  }
}
