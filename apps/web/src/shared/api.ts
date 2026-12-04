import { z } from 'zod';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? '/api/v1';

const errorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() })
});

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function apiError(status: number, payload: unknown): ApiError {
  const parsed = errorEnvelope.safeParse(payload);
  return new ApiError(status, parsed.data?.error.code, parsed.data?.error.message ?? 'The request could not be completed.');
}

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
  if (!response.ok) throw apiError(response.status, payload);
  return schema.parse(payload);
}

export async function apiRequestNoContent(path: string, token: string, init: RequestInit = {}): Promise<void> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });
  if (response.ok) return;
  const payload: unknown = await response.json().catch(() => undefined);
  throw apiError(response.status, payload);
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

export const eventResponseSchema = z.object({ data: eventSchema });
export const eventCursorPageSchema = z.object({
  data: z.array(eventSchema),
  pagination: z.object({ nextCursor: z.string().nullable() })
});

const invoiceFinancialSummarySchema = z.object({
  currency: z.literal('INR'), issuedCount: z.number().int().nonnegative(),
  totalMinor: z.number().int().nonnegative(), paidMinor: z.number().int().nonnegative(),
  creditedMinor: z.number().int().nonnegative(), dueMinor: z.number().int().nonnegative()
});

export const overviewResponseSchema = z.object({
  data: z.object({
    generatedAt: z.string(),
    events: z.object({ count: z.number().int().nonnegative() }),
    stock: z.object({
      balanceCount: z.number().int().nonnegative(), available: z.number().int().nonnegative(),
      reserved: z.number().int().nonnegative(), outOnEvent: z.number().int().nonnegative(),
      damaged: z.number().int().nonnegative(), missing: z.number().int().nonnegative()
    }),
    invoices: invoiceFinancialSummarySchema
  })
});

const dashboardEventSchema = eventSchema.omit({ assignedDriverClerkUserIds: true });
const dashboardGroupSchema = z.object({
  count: z.number().int().nonnegative(),
  events: z.array(dashboardEventSchema).max(6)
});
export const dashboardInsightsResponseSchema = z.object({
  data: z.object({
    schedule: z.array(dashboardGroupSchema.extend({ date: z.iso.date() })).length(7),
    collections: z.object({
      currency: z.literal('INR'),
      weeks: z.array(z.object({ startsOn: z.iso.date(), paidMinor: z.number().int().nonnegative(), waivedMinor: z.number().int().nonnegative() })).length(12)
    }),
    attention: z.object({
      unassigned: dashboardGroupSchema,
      awaitingReturns: dashboardGroupSchema,
      readyToReconcile: dashboardGroupSchema,
      awaitingVerification: z.number().int().nonnegative()
    })
  })
});
export type DashboardInsights = z.infer<typeof dashboardInsightsResponseSchema>['data'];

const paginationSchema = z.object({ nextCursor: z.string().nullable() });

const stockCountSchema = z.number().int().nonnegative();
export const eventMissingStockResponseSchema = z.object({
  data: z.object({
    status: z.enum(['REPORTED', 'CONFIRMED']),
    remainingQuantity: stockCountSchema,
    restoredQuantity: stockCountSchema,
    items: z.array(z.object({
      itemId: z.string(), itemName: z.string().nullable(), missingQuantity: stockCountSchema,
      restoredQuantity: stockCountSchema, remainingQuantity: stockCountSchema,
      invoices: z.array(z.object({
        id: z.string(), invoiceNumber: z.string().nullable(), paidMinor: stockCountSchema,
        creditedMinor: stockCountSchema, dueMinor: stockCountSchema,
        totalMinor: stockCountSchema.optional(), createdAt: z.string().optional(), createdByDisplayName: z.string().nullable().optional(),
        activity: z.array(z.object({
          id: z.string(), type: z.enum(['PAYMENT', 'WAIVER']), amountMinor: stockCountSchema,
          createdAt: z.string(), actorDisplayName: z.string().nullable()
        })).default([])
      }))
    })),
    history: z.object({
      data: z.array(z.object({
        id: z.string(), type: z.enum(['REPORTED', 'CORRECTED', 'CONFIRMED', 'RESTORED']),
        reason: z.string().nullable(), createdAt: z.string(), actorDisplayName: z.string().nullable(),
        actorRole: z.enum(['ADMIN', 'DRIVER']).nullable(), actorRoleIsCurrent: z.boolean(),
        items: z.array(z.object({ itemId: z.string(), itemName: z.string().nullable(), quantity: stockCountSchema }))
      })),
      pagination: paginationSchema
    })
  })
});
export type EventMissingStock = z.infer<typeof eventMissingStockResponseSchema>['data'];

export const itemPageSchema = z.object({
  data: z.array(z.object({ id: z.string(), sku: z.string(), name: z.string(), unit: z.string() })),
  pagination: paginationSchema
});

export const stockBalancePageSchema = z.object({
  data: z.array(z.object({ itemId: z.string(), locationId: z.string(), available: z.number().int(), reserved: z.number().int(), outOnEvent: z.number().int(), damaged: z.number().int(), missing: z.number().int() })),
  pagination: paginationSchema
});

export const stockMovementPageSchema = z.object({
  data: z.array(z.object({
    id: z.string(), operation: z.enum(['ADJUSTMENT', 'RESERVE', 'RELEASE', 'LOAD', 'UNLOAD', 'RECONCILIATION', 'RETURN_RELEASE', 'RESTORE']),
    idempotencyKey: z.string(), itemId: z.string(), locationId: z.string(), quantityDelta: z.number().int(),
    reason: z.string(), actorClerkUserId: z.string(), availableBefore: z.number().int(), availableAfter: z.number().int(),
    reservedDelta: z.number().int().optional(), outOnEventDelta: z.number().int().optional(), eventId: z.string().optional(), eventName: z.string().optional(),
    tripId: z.string().optional(), outstandingBefore: z.number().int().optional(), outstandingAfter: z.number().int().optional(),
    damagedDelta: z.number().int().optional(), missingDelta: z.number().int().optional(), createdAt: z.string()
  })),
  pagination: paginationSchema
});

const tripSchema = z.object({
  id: z.string(),
  eventId: z.string(),
  locationId: z.string(),
  returnLocationId: z.string().optional(),
  actorClerkUserId: z.string(),
  actorDisplayName: z.string().nullable().optional(),
  operation: z.enum(['LOAD', 'UNLOAD']),
  damageApprovalStatus: z.enum(['PENDING', 'APPROVED']).optional(),
  loadSource: z.literal('RESERVED').optional(),
  returnCreditTiming: z.literal('EVENT_CLOSE').optional(),
  createdAt: z.string(),
  correctsTripId: z.string().optional(),
  correctionReason: z.string().optional(),
  lines: z.array(z.object({ itemId: z.string(), quantity: z.number(), damagedQuantity: z.number().default(0), missingQuantity: z.number().default(0) }))
});

export const tripResponseSchema = z.object({ data: tripSchema });

export const tripPageSchema = z.object({
  data: z.array(tripSchema),
  pagination: paginationSchema
});

export const tripListSchema = z.object({ data: tripPageSchema.shape.data });

export const eventStockLinesSchema = z.object({ hasRecordedUnload: z.boolean().default(false), data: z.array(z.object({
  itemId: z.string(),
  locationId: z.string(),
  quantity: z.number().int().nonnegative(),
  remainingToReturnQuantity: z.number().int().nonnegative(),
  reportedMissingQuantity: z.number().int().nonnegative(),
  reportedDamagedQuantity: z.number().int().nonnegative(),
  awaitingCloseQuantity: z.number().int().nonnegative()
})) });
export const eventAllocationPageSchema = z.object({
  data: z.array(z.object({
    itemId: z.string(),
    locationId: z.string(),
    quantity: z.number().int().nonnegative(),
    loadedQuantity: z.number().int().nonnegative(),
    item: itemPageSchema.shape.data.element.nullable()
  })),
  pagination: paginationSchema
});
export type EventAllocation = z.infer<typeof eventAllocationPageSchema>['data'][number];

export const eventAuditResponseSchema = z.object({
  data: z.object({
    event: eventSchema,
    stock: z.object({
      items: z.array(z.object({ id: z.string(), name: z.string(), unit: z.string() })).default([]),
      trips: tripPageSchema,
      movements: z.object({
        data: z.array(z.object({ id: z.string(), operation: z.string(), itemId: z.string(), locationId: z.string(), quantityDelta: z.number(), reservedDelta: z.number().optional(), outOnEventDelta: z.number().optional(), reason: z.string(), damagedDelta: z.number().optional(), missingDelta: z.number().optional(), createdAt: z.string(), actorDisplayName: z.string().nullish() })),
        pagination: paginationSchema
      }),
      reconciliation: z.object({
        id: z.string(), createdAt: z.string(), actorDisplayName: z.string().nullish(), lines: z.array(z.object({ itemId: z.string(), itemName: z.string().nullish(), locationId: z.string(), quantity: z.number(), damagedQuantity: z.number(), missingQuantity: z.number() }))
      }).nullable()
    }),
    invoices: z.object({
      data: z.array(z.object({ id: z.string(), status: z.string(), invoiceNumber: z.string().optional(), totalMinor: z.number(), paidMinor: z.number(), creditedMinor: z.number(), dueMinor: z.number(), paymentStatus: z.string(), createdAt: z.string() })),
      pagination: paginationSchema
    }),
    invoiceSummary: invoiceFinancialSummarySchema.optional(),
    payments: z.object({
      data: z.array(z.object({ id: z.string(), invoiceId: z.string(), amountMinor: z.number(), paymentMethod: z.string(), reference: z.string().optional(), createdAt: z.string() })),
      pagination: paginationSchema
    })
  })
});

export type EventAudit = z.infer<typeof eventAuditResponseSchema>['data'];
export type EventSummary = z.infer<typeof eventSchema>;
export type InventoryItemOption = z.infer<typeof itemPageSchema>['data'][number];
