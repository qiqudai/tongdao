export type MerchantCredentialKind = 'api_key' | 'signing_key';

/** Stable AEAD context shared by provisioning, rotation and internal signing. */
export function merchantCredentialAssociatedData(
  applicationId: string,
  kind: MerchantCredentialKind,
): string {
  return `merchant-app:${applicationId}:${kind}:v1`;
}
