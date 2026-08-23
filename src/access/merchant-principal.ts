export interface MerchantPrincipal {
  merchantId: string;
  /** Internal merchant application ID, present for durable API-key authentication. */
  appId?: string;
}
