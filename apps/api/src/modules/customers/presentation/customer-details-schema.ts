import { z } from 'zod';

export const customerDetailsSchema = z.object({
  name: z.string().trim().min(1).max(160),
  billingEmail: z.string().trim().email().max(254).toLowerCase().optional(),
  phone: z.string().trim().regex(/^\+[1-9]\d{2,14}$/, 'Enter a phone number with its international country code.'),
  billingAddress: z.string().trim().min(1).max(500).optional()
}).strict();
