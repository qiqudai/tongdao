import { SetMetadata } from '@nestjs/common';

import { ConsoleSubjectType } from './console-principal';

export const consoleAccessMetadataKey = Symbol('consoleAccess');

export type ConsoleMfaPolicyKey = 'security' | 'network_allowlist' | 'session_revocation';

export interface RequiredConsoleAccess {
  permissionCodes: readonly string[];
  subjectTypes?: readonly ConsoleSubjectType[];
  /**
   * Only the status, logout, and MFA enrollment endpoints may be reached by a
   * session that still has to bind MFA. Business endpoints must omit this.
   */
  allowMfaEnrollment?: boolean;
  requireRecentMfa?: boolean;
  /** A recent MFA check controlled by the global operations policy. */
  mfaPolicyKey?: ConsoleMfaPolicyKey;
  maxMfaAgeSeconds?: number;
}

export function RequireConsoleAccess(access: RequiredConsoleAccess) {
  return SetMetadata(consoleAccessMetadataKey, access);
}
