import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { FastifyRequest } from 'fastify';

import { ConsoleAuthService } from './console-auth.service';
import { ConsolePrincipal } from './console-principal';

export interface ConsoleRequest extends FastifyRequest {
  consolePrincipal?: ConsolePrincipal;
}

function readBearerToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (typeof header !== 'string') {
    return undefined;
  }

  const match = /^Bearer ([A-Za-z0-9_-]{32,512})$/.exec(header);
  return match?.[1];
}

@Injectable()
export class ConsoleAuthGuard implements CanActivate {
  constructor(private readonly consoleAuthService: ConsoleAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ConsoleRequest>();
    const accessToken = readBearerToken(request);
    if (!accessToken) {
      throw new UnauthorizedException({ code: 'CONSOLE_ACCESS_TOKEN_REQUIRED' });
    }

    const principal = await this.consoleAuthService.authenticate(accessToken);
    if (!principal) {
      throw new UnauthorizedException({ code: 'CONSOLE_ACCESS_TOKEN_INVALID' });
    }

    request.consolePrincipal = principal;
    return true;
  }
}
