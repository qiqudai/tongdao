import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { FastifyRequest } from 'fastify';

import { MerchantAccessService } from './merchant-access.service';
import { MerchantPrincipal } from './merchant-principal';

export interface MerchantRequest extends FastifyRequest {
  merchant?: MerchantPrincipal;
}

function readSingleHeader(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];

  return typeof value === 'string' ? value : undefined;
}

@Injectable()
export class MerchantAccessGuard implements CanActivate {
  constructor(private readonly merchantAccessService: MerchantAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MerchantRequest>();
    const apiKey = readSingleHeader(request, 'x-api-key');

    if (!apiKey) {
      throw new UnauthorizedException({ code: 'MERCHANT_API_KEY_REQUIRED' });
    }

    if (readSingleHeader(request, 'x-merchant-id')) {
      throw new ForbiddenException({ code: 'CLIENT_TENANT_SELECTION_FORBIDDEN' });
    }

    const merchant = await this.merchantAccessService.authenticate(apiKey);

    if (!merchant) {
      throw new UnauthorizedException({ code: 'MERCHANT_API_KEY_INVALID' });
    }

    if (!await this.merchantAccessService.isRequestSourceAllowed(merchant, request.ip)) {
      throw new ForbiddenException({ code: 'MERCHANT_SOURCE_IP_NOT_ALLOWED' });
    }

    request.merchant = merchant;
    return true;
  }
}
