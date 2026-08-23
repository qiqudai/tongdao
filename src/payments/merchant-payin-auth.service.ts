import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';

import { MerchantAccessService } from '../access/merchant-access.service';
import { ApplicationConfigService } from '../config/application-config';
import { merchantCredentialAssociatedData } from '../core/merchant-credential-envelope';
import { MerchantMd5FieldValue, signMerchantMd5Fields, verifyMerchantMd5Signature } from '../core/merchant-md5-callback';
import { decryptSecret } from '../core/secret-envelope';
import { PostgresService } from '../persistence/postgres.service';

interface MerchantSigningCredentialRow {
  app_id: string;
  merchant_id: string;
  merchant_no: string;
  signing_key_ciphertext: Buffer | null;
  signing_key_encryption_key_id: string | null;
  signing_key_iv: Buffer | null;
  signing_key_tag: Buffer | null;
}

export interface MerchantPayinPrincipal {
  appId: string;
  merchantId: string;
  merchantNo: string;
  signingKey: string;
}

export type MerchantPayinResponseData = Readonly<Record<string, boolean | number | string>>;

function asSignedRecord(value: unknown): Record<string, MerchantMd5FieldValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 64) {
    throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
  }
  const result: Record<string, MerchantMd5FieldValue> = {};
  for (const [key, field] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(key) || key === 'key') {
      throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
    }
    if (field !== null && field !== undefined && !['boolean', 'number', 'string'].includes(typeof field)) {
      throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
    }
    if (typeof field === 'number' && !Number.isFinite(field)) {
      throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
    }
    result[key] = field as MerchantMd5FieldValue;
  }
  if (typeof result.mchId !== 'string' || result.mchId.trim().length === 0 || result.mchId.length > 64) {
    throw new BadRequestException({ code: 'MERCHANT_API_REQUEST_INVALID' });
  }
  if (typeof result.sign !== 'string' || !/^[0-9a-f]{32}$/.test(result.sign)) {
    throw new UnauthorizedException({ code: 'MERCHANT_API_SIGNATURE_INVALID' });
  }
  return result;
}

@Injectable()
export class MerchantPayinAuthService {
  constructor(
    private readonly config: ApplicationConfigService,
    private readonly merchantAccessService: MerchantAccessService,
    private readonly postgres: PostgresService,
  ) {}

  async authenticate(body: unknown, sourceIp: string | undefined): Promise<MerchantPayinPrincipal> {
    const fields = asSignedRecord(body);
    const merchantNo = fields.mchId as string;
    const candidates = await this.postgres.query<MerchantSigningCredentialRow>(`
      SELECT merchant.id AS merchant_id, merchant.merchant_no, merchant_app.id AS app_id,
             merchant_app.signing_key_ciphertext, merchant_app.signing_key_iv,
             merchant_app.signing_key_tag, merchant_app.signing_key_encryption_key_id
      FROM merchant
      INNER JOIN merchant_app ON merchant_app.merchant_id = merchant.id
      WHERE merchant.merchant_no = $1
        AND merchant.status = 'active'
        AND merchant_app.status = 'active'
    `, [merchantNo]);

    const matches: MerchantPayinPrincipal[] = [];
    for (const candidate of candidates) {
      const signingKey = this.decryptSigningKey(candidate);
      if (signingKey && verifyMerchantMd5Signature(fields, signingKey)) {
        matches.push({
          appId: candidate.app_id,
          merchantId: candidate.merchant_id,
          merchantNo: candidate.merchant_no,
          signingKey,
        });
      }
    }
    if (matches.length !== 1) {
      throw new UnauthorizedException({ code: 'MERCHANT_API_SIGNATURE_INVALID' });
    }
    const principal = matches[0]!;
    if (!await this.merchantAccessService.isRequestSourceAllowed(principal, sourceIp)) {
      throw new ForbiddenException({ code: 'MERCHANT_SOURCE_IP_NOT_ALLOWED' });
    }
    return principal;
  }

  signResponse(principal: MerchantPayinPrincipal, data: MerchantPayinResponseData) {
    return {
      code: 0,
      message: 'success',
      data,
      sign: signMerchantMd5Fields(data, principal.signingKey).sign,
    };
  }

  private decryptSigningKey(row: MerchantSigningCredentialRow): string | undefined {
    const { signing_key_ciphertext: ciphertext, signing_key_encryption_key_id: keyId, signing_key_iv: initializationVector, signing_key_tag: authenticationTag } = row;
    if (!ciphertext || !keyId || !initializationVector || !authenticationTag) return undefined;
    const key = this.config.value.consoleCredentialEncryptionKeys.get(keyId);
    if (!key) return undefined;
    try {
      return decryptSecret(
        { authenticationTag, ciphertext, initializationVector },
        key,
        merchantCredentialAssociatedData(row.app_id, 'signing_key'),
      );
    } catch {
      return undefined;
    }
  }
}
