export type ConsoleSubjectType = 'platform' | 'merchant' | 'agent' | 'channel';
export type ConsoleMfaStatus = 'disabled' | 'enrollment_pending' | 'enabled';

export interface ConsolePrincipal {
  userId: string;
  loginName: string;
  subjectType: ConsoleSubjectType;
  merchantId?: string;
  agentId?: string;
  channelPartnerId?: string;
  /** Always populated for principals read from a persisted console session. */
  mfaStatus?: ConsoleMfaStatus;
  /** New console accounts must bind MFA before they may access business APIs. */
  mfaRequired?: boolean;
  mfaVerifiedAt?: string;
  passwordChangedAt?: string;
  permissionCodes: readonly string[];
  sessionId: string;
}
