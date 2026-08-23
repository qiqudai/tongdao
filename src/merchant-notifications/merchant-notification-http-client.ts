import { request as httpsRequest } from 'node:https';

import {
  ResolvePublicHttpsEndpointOptions,
  ResolvedPublicHttpsEndpoint,
  resolvePublicHttpsEndpoint,
} from '../core/network-address';
import { MerchantMd5CallbackPayload } from '../core/merchant-md5-callback';

export interface MerchantNotificationHttpRequest {
  payload: MerchantMd5CallbackPayload;
  targetUrl: string;
}

export type MerchantNotificationHttpResult =
  | { ok: true; responseStatus: number }
  | { errorCode: string; errorSafe: string; ok: false; responseStatus?: number };

const callbackEndpointOptions: ResolvePublicHttpsEndpointOptions = {
  allowNonDefaultPort: true,
  allowQuery: true,
};

export type MerchantNotificationEndpointResolver = (value: string) => Promise<ResolvedPublicHttpsEndpoint>;

const defaultMerchantNotificationEndpointResolver: MerchantNotificationEndpointResolver = (value) => (
  resolvePublicHttpsEndpoint(value, undefined, callbackEndpointOptions)
);

function networkFailure(error: unknown): { errorCode: string; errorSafe: string } {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
  if (code === 'ETIMEDOUT') return { errorCode: 'timeout', errorSafe: 'Merchant callback timed out.' };
  if (code === 'ECONNRESET') return { errorCode: 'connection_reset', errorSafe: 'Merchant callback connection was reset.' };
  if (code === 'ECONNREFUSED') return { errorCode: 'connection_refused', errorSafe: 'Merchant callback connection was refused.' };
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { errorCode: 'dns_error', errorSafe: 'Merchant callback DNS resolution failed.' };
  return { errorCode: 'network_error', errorSafe: 'Merchant callback network request failed.' };
}

/**
 * Uses the approved DNS answer as the TLS connection address.  The original
 * hostname remains the SNI/Host name and redirects are impossible because the
 * native HTTPS request is a single hop.  This closes the DNS-rebinding gap
 * between validation and connect without turning an arbitrary URL into an
 * HTTP client primitive.
 */
export async function dispatchResolvedMerchantNotification(
  resolved: ResolvedPublicHttpsEndpoint,
  timeoutMs: number,
  payload: MerchantMd5CallbackPayload,
): Promise<MerchantNotificationHttpResult> {
  const selectedAddress = resolved.addresses[0];
  if (!selectedAddress) {
    return { ok: false, errorCode: 'dns_empty', errorSafe: 'Merchant callback DNS resolution returned no usable address.' };
  }
  const target = resolved.endpoint;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: MerchantNotificationHttpResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const request = httpsRequest({
      family: selectedAddress.family,
      headers: {
        accept: 'text/plain, application/json, */*',
        'content-length': Buffer.byteLength(payload.serialized),
        'content-type': 'application/json; charset=utf-8',
        'user-agent': 'payment-orchestration-merchant-notifier/1',
      },
      hostname: target.hostname,
      lookup: (_hostname, _options, callback) => callback(null, selectedAddress.address, selectedAddress.family),
      method: 'POST',
      path: `${target.pathname}${target.search}`,
      port: target.port ? Number(target.port) : 443,
      protocol: 'https:',
      servername: target.hostname,
    }, (response) => {
      const status = response.statusCode;
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        if (body.length <= 1_024) body += chunk;
      });
      response.once('end', () => {
        if (status === 200 && body.trim() === 'SUCCESS') {
          finish({ ok: true, responseStatus: status });
          return;
        }
        finish({
          ok: false,
          errorCode: 'http_status',
          errorSafe: status === undefined ? 'Merchant callback returned no HTTP status.' : `Merchant callback returned HTTP ${status}.`,
          ...(status === undefined ? {} : { responseStatus: status }),
        });
      });
    });
    request.setTimeout(timeoutMs, () => {
      const timeoutError = Object.assign(new Error('Merchant callback timed out.'), { code: 'ETIMEDOUT' });
      request.destroy(timeoutError);
    });
    request.once('error', (error) => finish({ ok: false, ...networkFailure(error) }));
    request.end(payload.serialized);
  });
}

export class MerchantNotificationHttpClient {
  constructor(
    private readonly timeoutMs = 15_000,
    private readonly endpointResolver: MerchantNotificationEndpointResolver = defaultMerchantNotificationEndpointResolver,
  ) {}

  async dispatch(input: MerchantNotificationHttpRequest): Promise<MerchantNotificationHttpResult> {
    let resolved: ResolvedPublicHttpsEndpoint;
    try {
      resolved = await this.endpointResolver(input.targetUrl);
    } catch {
      return { ok: false, errorCode: 'target_rejected', errorSafe: 'Merchant callback target was rejected by the network policy.' };
    }

    return dispatchResolvedMerchantNotification(resolved, this.timeoutMs, input.payload);
  }
}
