import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import {
  AgentMerchantStatus,
  AgentOrderStatus,
  AgentScopeRepository,
  AgentScopeStatus,
} from './agent-scope.repository';

@Injectable()
export class AgentScopeService {
  constructor(private readonly agentScopeRepository: AgentScopeRepository) {}

  async listSubordinates(principal: ConsolePrincipal, input: {
    status?: AgentScopeStatus; afterAgentNo?: string; limit: number;
  }) {
    const agentId = await this.requireActiveScope(principal);
    return this.agentScopeRepository.listSubordinates({ ...input, agentId });
  }

  async listMerchants(principal: ConsolePrincipal, input: {
    status?: AgentMerchantStatus; afterMerchantNo?: string; limit: number;
  }) {
    const agentId = await this.requireActiveScope(principal);
    return this.agentScopeRepository.listMerchants({ ...input, agentId });
  }

  async listProductVisibility(principal: ConsolePrincipal, input: {
    merchantNo?: string; productCode?: string; afterMerchantNo?: string; afterProductCode?: string; limit: number;
  }) {
    const agentId = await this.requireActiveScope(principal);
    return this.agentScopeRepository.listProductVisibility({ ...input, agentId });
  }

  async listOrders(principal: ConsolePrincipal, input: {
    createdFrom: Date; createdTo: Date; orderStatus?: AgentOrderStatus; merchantNo?: string;
    afterCreatedAt?: Date; afterOrderId?: string; limit: number;
  }) {
    const agentId = await this.requireActiveScope(principal);
    return this.agentScopeRepository.listOrders({ ...input, agentId });
  }

  async findOrder(principal: ConsolePrincipal, orderId: string) {
    const agentId = await this.requireActiveScope(principal);
    const order = await this.agentScopeRepository.findOrder({ agentId, orderId });
    if (!order) throw new NotFoundException({ code: 'AGENT_ORDER_NOT_FOUND' });
    return order;
  }

  async listCollectionStatistics(principal: ConsolePrincipal, input: {
    createdFrom: Date; createdTo: Date; merchantNo?: string; afterMerchantNo?: string; limit: number;
  }) {
    const agentId = await this.requireActiveScope(principal);
    return this.agentScopeRepository.listCollectionStatistics({ ...input, agentId });
  }

  private async requireActiveScope(principal: ConsolePrincipal): Promise<string> {
    if (principal.subjectType !== 'agent' || !principal.agentId) {
      throw new ForbiddenException({ code: 'AGENT_SCOPE_REQUIRED' });
    }
    if (!await this.agentScopeRepository.hasActiveAgentScope(principal.agentId)) {
      throw new ForbiddenException({ code: 'AGENT_SCOPE_INACTIVE' });
    }
    return principal.agentId;
  }
}
