import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export type MerchantNetworkAllowlistEntry =
  | { kind: 'source_ip'; normalized: string; sourceIp: string }
  | { hostname: string; kind: 'callback_host_port'; normalized: string; port: number };

const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/**
 * A bare IP restricts the merchant API caller's trusted peer address.  A
 * hostname plus port is a callback-target policy entry, intentionally not a
 * reverse-DNS source-IP check (reverse DNS is attacker controlled and cannot
 * authenticate an inbound merchant request).
 */
export function parseMerchantNetworkAllowlistEntry(value: string): MerchantNetworkAllowlistEntry | undefined {
  const normalizedInput = value.trim();
  if (normalizedInput.length === 0 || normalizedInput.length > 320) return undefined;
  if (isIP(normalizedInput) !== 0) {
    return { kind: 'source_ip', normalized: normalizedInput, sourceIp: normalizedInput };
  }
  if (/\s|\/|\?|#|@/.test(normalizedInput)) return undefined;
  const separator = normalizedInput.lastIndexOf(':');
  if (separator < 1 || separator === normalizedInput.length - 1) return undefined;
  const hostname = normalizedInput.slice(0, separator).toLowerCase();
  const rawPort = normalizedInput.slice(separator + 1);
  if (!hostnamePattern.test(hostname) || !/^\d{1,5}$/.test(rawPort)) return undefined;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return undefined;
  return { kind: 'callback_host_port', hostname, port, normalized: `${hostname}:${port}` };
}

export function merchantNetworkAllowlistEntryFingerprint(normalizedEntry: string): string {
  return createHash('sha256').update(normalizedEntry).digest('hex');
}

