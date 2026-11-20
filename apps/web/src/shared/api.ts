import { z } from 'zod';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '/api/v1';

const errorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() })
});

export async function apiRequest<T>(
  path: string,
  token: string,
  schema: z.ZodType<T>,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = errorEnvelope.safeParse(payload);
    throw new Error(parsed.success ? parsed.data.error.message : 'The request could not be completed.');
  }
  return schema.parse(payload);
}

export async function apiRequestNoContent(path: string, token: string, init: RequestInit = {}): Promise<void> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });
  if (response.ok) return;
  const payload: unknown = await response.json().catch(() => undefined);
  const parsed = errorEnvelope.safeParse(payload);
  throw new Error(parsed.success ? parsed.data.error.message : 'The request could not be completed.');
}

export const identityResponseSchema = z.object({
  data: z.object({ clerkUserId: z.string(), role: z.enum(['ADMIN', 'DRIVER']) })
});

export const eventSchema = z.object({
  id: z.string(),
  name: z.string(),
  startsAt: z.string(),
  location: z.string(),
  status: z.enum(['UPCOMING', 'ACTIVE', 'CLOSED']).default('UPCOMING'),
  assignedDriverClerkUserIds: z.array(z.string())
});

export const eventsResponseSchema = z.object({ data: z.array(eventSchema) });

export const overviewResponseSchema = z.object({
  data: z.object({
    generatedAt: z.string(),
    events: z.object({ count: z.number().int().nonnegative() }),
    stock: z.object({
      balanceCount: z.number().int().nonnegative(), available: z.number().int().nonnegative(),
      reserved: z.number().int().nonnegative(), outOnEvent: z.number().int().nonnegative(),
      damaged: z.number().int().nonnegative(), missing: z.number().int().nonnegative()
    }),
    invoices: z.object({
      currency: z.literal('INR'), issuedCount: z.number().int().nonnegative(),
      totalMinor: z.number().int().nonnegative(), paidMinor: z.number().int().nonnegative(), creditedMinor: z.number().int().nonnegative(),
      dueMinor: z.number().int().nonnegative()
    }),
    workforce: z.object({
      currency: z.literal('INR'), workerCount: z.number().int().nonnegative(),
      earnedMinor: z.number().int().nonnegative(), additionsMinor: z.number().int().nonnegative(),
      advancesMinor: z.number().int().nonnegative(), paymentsMinor: z.number().int().nonnegative(),
      deductionsMinor: z.number().int().nonnegative(), pendingMinor: z.number().int().nonnegative()
    })
  })
});

const paginationSchema = z.object({ nextCursor: z.string().nullable() });

export const itemPageSchema = z.object({
  data: z.array(z.object({ id: z.string(), sku: z.string(), name: z.string(), unit: z.string() })),
  pagination: paginationSchema
});

export const locationPageSchema = z.object({
  data: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() })),
  pagination: paginationSchema
});

export const stockBalancePageSchema = z.object({
  data: z.array(z.object({ itemId: z.string(), locationId: z.string(), available: z.number().int(), reserved: z.number().int(), outOnEvent: z.number().int(), damaged: z.number().int(), missing: z.number().int() })),
  pagination: paginationSchema
});

export const stockMovementPageSchema = z.object({
  data: z.array(z.object({
    id: z.string(), operation: z.enum(['ADJUSTMENT', 'RESERVE', 'RELEASE', 'LOAD', 'UNLOAD', 'RECONCILIATION']),
    idempotencyKey: z.string(), itemId: z.string(), locationId: z.string(), quantityDelta: z.number().int(),
    reason: z.string(), actorClerkUserId: z.string(), availableBefore: z.number().int(), availableAfter: z.number().int(),
    reservedDelta: z.number().int().optional(), outOnEventDelta: z.number().int().optional(), eventId: z.string().optional(),
    tripId: z.string().optional(), outstandingBefore: z.number().int().optional(), outstandingAfter: z.number().int().optional(),
    damagedDelta: z.number().int().optional(), missingDelta: z.number().int().optional(), createdAt: z.string()
  })),
  pagination: paginationSchema
});

export const tripResponseSchema = z.object({
  data: z.object({ id: z.string(), eventId: z.string(), locationId: z.string(), actorClerkUserId: z.string(), operation: z.enum(['LOAD', 'UNLOAD']), createdAt: z.string(), correctsTripId: z.string().optional(), correctionReason: z.string().optional(), lines: z.array(z.object({ itemId: z.string(), quantity: z.number(), damagedQuantity: z.number().default(0), missingQuantity: z.number().default(0) })) })
});

export const tripPageSchema = z.object({
  data: z.array(z.object({ id: z.string(), eventId: z.string(), locationId: z.string(), actorClerkUserId: z.string(), operation: z.enum(['LOAD', 'UNLOAD']), createdAt: z.string(), correctsTripId: z.string().optional(), correctionReason: z.string().optional(), lines: z.array(z.object({ itemId: z.string(), quantity: z.number(), damagedQuantity: z.number().default(0), missingQuantity: z.number().default(0) })) })),
  pagination: paginationSchema
});

export const tripListSchema = z.object({ data: tripPageSchema.shape.data });

export const eventStockLinesSchema = z.object({ data: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number().int().nonnegative() })) });

export const eventAuditResponseSchema = z.object({
  data: z.object({
    event: eventSchema,
    stock: z.object({
      trips: z.object({
        data: z.array(z.object({ id: z.string(), operation: z.enum(['LOAD', 'UNLOAD']), eventId: z.string(), locationId: z.string(), actorClerkUserId: z.string(), createdAt: z.string(), correctsTripId: z.string().optional(), correctionReason: z.string().optional(), lines: z.array(z.object({ itemId: z.string(), quantity: z.number(), damagedQuantity: z.number().default(0), missingQuantity: z.number().default(0) })) })),
        pagination: paginationSchema
      }),
      movements: z.object({
        data: z.array(z.object({ id: z.string(), operation: z.string(), itemId: z.string(), locationId: z.string(), quantityDelta: z.number(), reservedDelta: z.number().optional(), outOnEventDelta: z.number().optional(), reason: z.string(), damagedDelta: z.number().optional(), missingDelta: z.number().optional(), createdAt: z.string() })),
        pagination: paginationSchema
      }),
      reconciliation: z.object({
        id: z.string(), createdAt: z.string(), lines: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number(), damagedQuantity: z.number(), missingQuantity: z.number() }))
      }).nullable()
    }),
    invoices: z.object({
      data: z.array(z.object({ id: z.string(), status: z.string(), invoiceNumber: z.string().optional(), totalMinor: z.number(), paidMinor: z.number(), dueMinor: z.number(), paymentStatus: z.string(), createdAt: z.string() })),
      pagination: paginationSchema
    }),
    payments: z.object({
      data: z.array(z.object({ id: z.string(), invoiceId: z.string(), amountMinor: z.number(), paymentMethod: z.string(), reference: z.string().optional(), createdAt: z.string() })),
      pagination: paginationSchema
    }),
    workforceLedger: z.object({
      data: z.array(z.object({ id: z.string(), workerId: z.string(), kind: z.string(), amountMinor: z.number(), reason: z.string(), createdAt: z.string() })),
      pagination: paginationSchema
    })
  })
});

export type EventSummary = z.infer<typeof eventSchema>;
export type InventoryItemOption = z.infer<typeof itemPageSchema>['data'][number];
export type LocationOption = z.infer<typeof locationPageSchema>['data'][number];
