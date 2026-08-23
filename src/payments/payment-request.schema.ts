import { z } from 'zod';

import { isForbiddenNetworkAddress } from '../core/network-address';

export const paymentRequestSchema = z.object({
  merchantOrderNo: z.string().trim().min(1).max(64),
  amountFen: z.coerce.number().int().positive().max(10_000_000_000),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).pipe(z.literal('CNY')),
  productCode: z.string().trim().min(1).max(64),
  notifyUrl: z.url().max(2_048).refine((value) => {
    const parsed = new URL(value);
    return parsed.protocol === 'https:'
      && parsed.username.length === 0
      && parsed.password.length === 0
      && !isForbiddenNetworkAddress(parsed.hostname);
  }, 'notifyUrl must use HTTPS and must not target a local or private address'),
});

export type PaymentRequest = z.infer<typeof paymentRequestSchema>;
