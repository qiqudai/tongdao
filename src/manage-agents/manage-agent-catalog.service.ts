import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import { assertConsolePasswordPolicy, hashConsolePassword } from '../console-access/console-password';
import { ConsolePrincipal } from '../console-access/console-principal';
import { PostgresService } from '../persistence/postgres.service';
import {
  AgentOnboardingConflictError,
  ManageAgentCatalogItem,
  ManageAgentCatalogRepository,
  ManageAgentOnboardingResult,
  ManageAgentStatus,
} from './manage-agent-catalog.repository';

function generateAgentNo(): string {
  return `agt_${randomBytes(12).toString('hex')}`;
}

@Injectable()
export class ManageAgentCatalogService {
  constructor(
    private readonly manageAgentCatalogRepository: ManageAgentCatalogRepository,
    private readonly postgres: PostgresService,
  ) {}

  list(input: {
    afterAgentNo?: string;
    agentNo?: string;
    limit: number;
    status?: ManageAgentStatus;
  }): Promise<readonly ManageAgentCatalogItem[]> {
    return this.manageAgentCatalogRepository.list(input);
  }

  async onboard(
    principal: ConsolePrincipal,
    input: { displayName: string; loginName: string; password: string },
    context: { requestId: string; sourceIp?: string },
  ): Promise<ManageAgentOnboardingResult> {
    this.assertPasswordPolicy(input.password);
    const passwordHash = await hashConsolePassword(input.password);
    try {
      return await this.postgres.transaction(async (transaction) => {
        const agentOwnerRoleId = await this.manageAgentCatalogRepository.findAgentOwnerRoleId(transaction);
        if (!agentOwnerRoleId) {
          throw new ServiceUnavailableException({ code: 'AGENT_OWNER_ROLE_UNAVAILABLE' });
        }
        return this.manageAgentCatalogRepository.createOnboardedAgent(transaction, {
          actorUserId: principal.userId,
          agentNo: generateAgentNo(),
          agentOwnerRoleId,
          displayName: input.displayName,
          loginName: input.loginName,
          passwordHash,
          requestId: context.requestId,
          sourceIp: context.sourceIp,
        });
      });
    } catch (error) {
      if (error instanceof AgentOnboardingConflictError) {
        throw new ConflictException({ code: error.code });
      }
      throw error;
    }
  }

  private assertPasswordPolicy(password: string): void {
    try {
      assertConsolePasswordPolicy(password);
    } catch {
      throw new BadRequestException({
        code: 'CONSOLE_PASSWORD_POLICY_VIOLATION',
        message: 'Password must be 12-256 characters and include uppercase, lowercase, and numeric characters.',
      });
    }
  }
}
