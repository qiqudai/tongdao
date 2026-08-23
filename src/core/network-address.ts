import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface ResolvedPublicHttpsEndpoint {
  endpoint: URL;
  addresses: readonly { address: string; family: number }[];
}

export type DnsResolver = (hostname: string) => Promise<readonly { address: string; family: number }[]>;

/**
 * Supplier endpoints remain deliberately narrow by default.  Merchant
 * notification targets may retain their configured query parameters and use a
 * non-default HTTPS port; callers must opt into those two capabilities.
 */
export interface ResolvePublicHttpsEndpointOptions {
  allowNonDefaultPort?: boolean;
  allowQuery?: boolean;
}

function parseIpv4(address: string): number[] | undefined {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return undefined;
  const octets = parts.map(Number);
  return octets.some((octet) => octet > 255) ? undefined : octets;
}

function isForbiddenIpv4(octets: readonly number[]): boolean {
  const [first = -1, second = -1, third = -1] = octets;
  return first === 0
    || first === 10
    || first === 127
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 0 && third === 0)
    || (first === 192 && second === 0 && third === 2)
    || (first === 192 && second === 88 && third === 99)
    || (first === 192 && second === 168)
    || (first === 198 && (second === 18 || second === 19))
    || (first === 198 && second === 51 && third === 100)
    || (first === 203 && second === 0 && third === 113)
    || first >= 224;
}

function parseIpv6(address: string): number[] | undefined {
  const parts = address.toLowerCase().split('::');
  if (parts.length > 2) return undefined;

  const parseSide = (side: string): string[] | undefined => {
    if (!side) return [];
    const groups = side.split(':');
    const last = groups.at(-1);
    if (last?.includes('.')) {
      const ipv4 = parseIpv4(last);
      if (!ipv4) return undefined;
      groups.splice(-1, 1, ((ipv4[0]! << 8) | ipv4[1]!).toString(16), ((ipv4[2]! << 8) | ipv4[3]!).toString(16));
    }
    return groups.every((group) => /^[0-9a-f]{1,4}$/.test(group)) ? groups : undefined;
  };

  const left = parseSide(parts[0] ?? '');
  const right = parseSide(parts[1] ?? '');
  if (!left || !right) return undefined;
  const groupCount = left.length + right.length;
  if (parts.length === 1 ? groupCount !== 8 : groupCount >= 8) return undefined;
  const groups = parts.length === 1
    ? left
    : [...left, ...Array.from({ length: 8 - groupCount }, () => '0'), ...right];
  return groups.map((group) => Number.parseInt(group, 16));
}

function isForbiddenIpv6(segments: readonly number[]): boolean {
  const [first = -1, second = -1] = segments;
  const isAllZero = segments.every((segment) => segment === 0);
  const isLoopback = segments.slice(0, 7).every((segment) => segment === 0) && segments[7] === 1;
  const ipv4Mapped = segments.slice(0, 5).every((segment) => segment === 0)
    && (segments[5] === 0 || segments[5] === 0xffff);
  if (isAllZero || isLoopback) return true;
  if (ipv4Mapped) {
    return isForbiddenIpv4([
      (segments[6]! >> 8) & 0xff,
      segments[6]! & 0xff,
      (segments[7]! >> 8) & 0xff,
      segments[7]! & 0xff,
    ]);
  }
  return (first & 0xfe00) === 0xfc00
    || (first & 0xffc0) === 0xfe80
    || (first & 0xff00) === 0xff00
    || (first === 0x0100 && second === 0)
    || (first === 0x2001 && second === 0x0db8);
}

export function isForbiddenNetworkAddress(value: string): boolean {
  const address = value.replace(/^\[|\]$/g, '').toLowerCase();
  if (address === 'localhost' || address.endsWith('.localhost') || address.endsWith('.local')) return true;

  if (isIP(address) === 4) {
    const octets = parseIpv4(address);
    return octets === undefined || isForbiddenIpv4(octets);
  }
  if (isIP(address) === 6) {
    const segments = parseIpv6(address);
    return segments === undefined || isForbiddenIpv6(segments);
  }
  return false;
}

const systemDnsResolver: DnsResolver = async (hostname) => lookup(hostname, { all: true, verbatim: true });

export async function resolvePublicHttpsEndpoint(
  value: string,
  dnsResolver: DnsResolver = systemDnsResolver,
  options: ResolvePublicHttpsEndpointOptions = {},
): Promise<ResolvedPublicHttpsEndpoint> {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error('Outbound endpoint must be an absolute URL.');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || (!options.allowQuery && endpoint.search) || endpoint.hash) {
    throw new Error('Outbound endpoint must be a credential-free HTTPS URL without fragments.');
  }
  if (!options.allowNonDefaultPort && endpoint.port && endpoint.port !== '443') {
    throw new Error('Outbound endpoint must use the default HTTPS port.');
  }
  if (isForbiddenNetworkAddress(endpoint.hostname)) throw new Error('Outbound endpoint uses a forbidden local or private address.');

  const addresses = await dnsResolver(endpoint.hostname);
  if (addresses.length === 0) throw new Error('Outbound endpoint DNS resolution returned no addresses.');
  for (const address of addresses) {
    if ((address.family !== 4 && address.family !== 6) || isIP(address.address) !== address.family) {
      throw new Error('Outbound endpoint DNS resolution returned an invalid address.');
    }
    if (isForbiddenNetworkAddress(address.address)) {
      throw new Error('Outbound endpoint DNS resolution returned a forbidden local or private address.');
    }
  }

  return { endpoint, addresses };
}
