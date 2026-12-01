const legacyWarehouseId = { type: 'string', pattern: '^[0-9a-fA-F]{24}$', deprecated: true, description: 'Defaults to WH-ARK. If supplied, it must identify WH-ARK.' };

export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Chef & Dish API', version: '0.1.0', description: 'Protected event operations API for inventory, billing, workforce, and reporting. Data endpoints return 503 DATABASE_UNAVAILABLE while the database is unreachable.' },
  servers: [{ url: '/api/v1' }],
  paths: {
    '/me': { get: { summary: 'Get the authenticated Clerk identity', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Authenticated identity returned', content: { 'application/json': { schema: { $ref: '#/components/schemas/IdentityResponse' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Authenticated account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured or the database is unavailable', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/users': { get: { summary: 'List application users and access status (admin only)', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Application user accounts', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserListResponse' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/users/access-audit': { get: { summary: 'List the latest 100 role and access changes (admin only)', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Recent identity access audit records', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserAccessAuditResponse' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/users/{clerkUserId}': { patch: { summary: 'Change an application user role or access status (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'clerkUserId', in: 'path', required: true, schema: { type: 'string', pattern: '^user_[A-Za-z0-9]+$' } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ChangeUserAccessRequest' } } } }, responses: {
      '200': { description: 'User access updated', content: { 'application/json': { schema: { $ref: '#/components/schemas/UserAccessResponse' } } } },
      '400': { description: 'User ID or access change is invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Application user not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Cannot change own access or remove the last active administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/drivers': {
      get: { summary: 'List provisioned drivers (admin only)', security: [{ bearerAuth: [] }], responses: {
        '200': { description: 'Provisioned drivers', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverAccountsResponse' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Provision an existing Clerk account as a driver', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProvisionDriverRequest' } } } }, responses: {
        '201': { description: 'Driver account provisioned', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverResponse' } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned, inactive, or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Account already has a different role', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/drivers/invitations': { post: { summary: 'Invite a new driver by email (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/InviteDriverRequest' } } } }, responses: {
      '201': { description: 'Driver invitation sent', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverInvitationResponse' } } } },
      '400': { description: 'Driver name or email is invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Email already has an account or pending invitation', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } , get: { summary: 'List pending driver invitations (admin only)', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Pending driver invitations', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverInvitationListResponse' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/drivers/invitations/{invitationId}/revoke': { post: { summary: 'Revoke a pending driver invitation (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'invitationId', in: 'path', required: true, schema: { type: 'string', pattern: '^inv_[A-Za-z0-9]+$' } }
    ], responses: {
      '204': { description: 'Invitation revoked' },
      '400': { description: 'Invitation ID is invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Pending driver invitation not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/drivers/search': { get: { summary: 'Search Clerk accounts that are not yet provisioned (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'query', in: 'query', required: true, schema: { type: 'string', minLength: 2, maxLength: 100 }, description: 'Searches Clerk users by name or email.' }
    ], responses: {
      '200': { description: 'Matching Clerk accounts', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverAccountsResponse' } } } },
      '400': { description: 'Search query is invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/events': {
      get: { summary: 'List events accessible to the authenticated user', security: [{ bearerAuth: [] }], responses: {
        '200': { description: 'Accessible events', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Event' } } } } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create an event (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateEventRequest' } } } }, responses: {
        '201': { description: 'Event created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Event' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'EVENT_DRIVER_REQUIRED — Create the event as Upcoming and assign a driver before activating it.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/events/manage': { get: { summary: 'Search and filter events for administrators', security: [{ bearerAuth: [] }], parameters: [
      { name: 'search', in: 'query', required: false, schema: { type: 'string', maxLength: 100 } },
      { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['UPCOMING', 'ACTIVE', 'CLOSED'] } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Filtered event page', content: { 'application/json': { schema: { $ref: '#/components/schemas/EventPage' } } } },
      '400': { description: 'Invalid search, status, or pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/customers': {
      get: { summary: 'List customer records (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'customerId', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'eventId', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'balance', in: 'query', required: false, schema: { type: 'string', enum: ['PENDING', 'SETTLED', 'DRAFT'] } }
      ], responses: {
        '200': { description: 'Customer page', content: { 'application/json': { schema: { $ref: '#/components/schemas/CustomerPage' } } } },
        '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create a customer record (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateCustomerRequest' } } } }, responses: {
        '201': { description: 'Customer created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Customer' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/invoices': {
      get: { summary: 'List invoices (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Invoice page', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoicePage' } } } },
        '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create an INR invoice draft (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateInvoiceRequest' } } } }, responses: {
      '201': { description: 'Invoice draft created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Customer or event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Invoice amount or confirmed shortage quantity is invalid, or INVOICE_DISCOUNT_EXCEEDS_SUBTOTAL', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/invoices/{invoiceId}': { get: { summary: 'Get an invoice draft or issued invoice (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], responses: {
      '200': { description: 'Invoice returned', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Invalid invoice ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } }, patch: { summary: 'Update an invoice draft before issue (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateInvoiceDraftRequest' } } } }, responses: {
      '200': { description: 'Recalculated invoice draft', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Invoice, event, or customer not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Invoice is no longer a draft', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Invoice amount or shortage quantity is invalid, or INVOICE_DISCOUNT_EXCEEDS_SUBTOTAL', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/invoices/{invoiceId}/issue': { post: { summary: 'Issue an invoice draft (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], responses: {
      '201': { description: 'Invoice issued with a yearly sequence number', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '200': { description: 'Idempotent replay returned the issued invoice', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Invoice was issued already or the idempotency key was reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/invoices/{invoiceId}/payments': {
      get: { summary: 'List immutable payments recorded for an invoice (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Invoice payment history', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoicePaymentPage' } } } },
        '400': { description: 'Invalid invoice ID or pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Record a payment for an issued invoice (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
      ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoicePaymentRequest' } } } }, responses: {
        '201': { description: 'Payment recorded and invoice balance updated', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoicePaymentResponse' } } } },
        '200': { description: 'Idempotent replay returned the original payment', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoicePaymentResponse' } } } },
        '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Invoice is not issued or idempotency key was reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '422': { description: 'Payment exceeds the outstanding invoice balance', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/invoices/{invoiceId}/credit-notes': {
      get: { summary: 'List credit notes for an invoice (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Invoice credit note page', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceCreditNotePage' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Issue a credit note against unpaid invoice balance (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
      ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceCreditNoteRequest' } } } }, responses: {
        '201': { description: 'Credit note recorded and unpaid balance reduced', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceCreditNoteResponse' } } } },
        '200': { description: 'Idempotent replay returned the existing credit note', content: { 'application/json': { schema: { $ref: '#/components/schemas/InvoiceCreditNoteResponse' } } } },
        '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Invoice is not issued, balance changed, or idempotency key was reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '422': { description: 'Credit exceeds unpaid invoice balance', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/workers': {
      get: { summary: 'List managed workers and balance summaries (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Worker page', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerPage' } } } },
        '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create a managed worker record (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateWorkerRequest' } } } }, responses: {
        '201': { description: 'Worker created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Worker' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/workers/events/{eventId}/ledger': { get: { summary: 'List worker ledger entries for an event (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Event workforce ledger page', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerPage' } } } },
      '400': { description: 'Invalid event ID or pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/workers/{workerId}/ledger': {
      get: { summary: 'List a worker ledger (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'workerId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Worker ledger page', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerPage' } } } },
        '400': { description: 'Invalid worker ID or pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Worker not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Record a worker earning, addition, advance, payment, or pending deduction (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'workerId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
      ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerRequest' } } } }, responses: {
        '201': { description: 'Ledger entry recorded', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
        '200': { description: 'Idempotent replay returned original ledger entry', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
        '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Worker or event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Worker inactive, deduction already decided, or idempotency key reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '422': { description: 'Amount exceeds available worker balance', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/workers/{workerId}/deductions/{entryId}/approve': { post: { summary: 'Approve a pending worker deduction (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'workerId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'entryId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/DeductionDecisionRequest' } } } }, responses: {
      '201': { description: 'Deduction approval recorded in the worker ledger', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
      '200': { description: 'Idempotent replay returned original decision', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Worker or pending deduction not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Deduction already decided or idempotency key reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Deduction exceeds available worker balance', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/workers/{workerId}/deductions/{entryId}/reject': { post: { summary: 'Reject a pending worker deduction (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'workerId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'entryId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/DeductionDecisionRequest' } } } }, responses: {
      '201': { description: 'Deduction rejection recorded in the worker ledger', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
      '200': { description: 'Idempotent replay returned original decision', content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkerLedgerResponse' } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Worker or pending deduction not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Deduction already decided or idempotency key reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/reports/overview': { get: { summary: 'Get current operations, stock, invoice, and workforce totals (admin only)', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Operations overview totals', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/OperationsOverview' } } } } } },
      '400': { description: 'Invalid query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/reports/events/{eventId}/audit': { get: { summary: 'Get paginated audit records for one event (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'tripAfter', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'movementAfter', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'invoiceAfter', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'paymentAfter', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'ledgerAfter', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Event audit pages by source', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/EventAuditReport' } } } } } },
      '400': { description: 'Invalid event ID or cursor', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/events/{eventId}': { get: { summary: 'Get an event if accessible to the authenticated user', security: [{ bearerAuth: [] }], parameters: [{ name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], responses: {
      '200': { description: 'Event returned', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Event' } } } } } },
      '400': { description: 'Invalid event ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found or not assigned to this driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } , patch: { summary: 'Update event details or move it Upcoming → Active → Closed (admin only)', description: 'Activation requires at least one assigned driver. Closing requires finalized reconciliation and makes held returns available in the same transaction.', security: [{ bearerAuth: [] }], parameters: [{ name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateEventRequest' } } } }, responses: {
      '200': { description: 'Updated event', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Event' } } } } } },
      '400': { description: 'Invalid event details', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Invalid status transition, event changed, EVENT_DRIVER_REQUIRED before activation, or event stock reconciliation must be finalized before close', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } }, delete: { summary: 'Delete an event without operational history (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], responses: {
      '204': { description: 'Event deleted' }, '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }, '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }, '409': { description: 'Event has stock, invoice, or payroll history', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/events/{eventId}/drivers': { post: { summary: 'Assign a provisioned driver to an event (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProvisionDriverRequest' } } } }, responses: {
      '204': { description: 'Driver assigned' },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Selected account is not an active driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/events/{eventId}/drivers/{clerkUserId}': {
      delete: {
        summary: 'Remove a driver from an upcoming event (admin only)',
        description: 'Revokes the driver’s access to this event. Repeating the request while the event is upcoming returns the event with the driver absent.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
          { name: 'clerkUserId', in: 'path', required: true, schema: { type: 'string', pattern: '^user_[A-Za-z0-9]+$' } }
        ],
        responses: {
          '200': { description: 'Updated event', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Event' } } } } } },
          '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '404': { description: 'EVENT_NOT_FOUND — Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '409': { description: 'EVENT_NOT_UPCOMING — Event is active or closed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
        }
      }
    },
    '/inventory/items': {
      get: { summary: 'List inventory catalog items', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, description: 'Cursor returned by the previous page.' }
      ], responses: {
        '200': { description: 'Inventory items page', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryItemPage' } } } },
        '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create a catalog item with an automatically generated SKU (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateInventoryItemRequest' } } } }, responses: {
        '201': { description: 'Inventory item created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/InventoryItem' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured or an item code could not be assigned', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/inventory/items/stock-summary': { get: { summary: 'List catalog items with stock totals at WH-ARK', security: [{ bearerAuth: [] }], parameters: [
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Item stock summary page', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryItemStockPage' } } } },
      '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/stock-adjustments': { post: { summary: 'Adjust available stock (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/StockAdjustmentRequest' } } } }, responses: {
      '201': { description: 'Stock adjustment recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '200': { description: 'Idempotent replay returned the existing adjustment', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Inventory item or location not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event is not active or idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Adjustment would make available stock negative or exceed 10,000 tracked units per item at a location', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/stock-restorations/sources': { get: { summary: 'List events with confirmed missing stock eligible for recovery (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'itemId', in: 'query', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Event shortages with quantities still eligible to restore. A page can be empty with a next cursor.', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockRestorationSourcePage' } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication, the database, or WH-ARK is unavailable', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/stock-restorations': { post: { summary: 'Restore confirmed missing stock to available stock (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/StockRestorationRequest' } } } }, responses: {
      '201': { description: 'Stock restoration recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '200': { description: 'Idempotent replay returned the existing restoration', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'IDEMPOTENCY_KEY_REUSED. The key was used for a different restoration.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'NO_CONFIRMED_MISSING_STOCK, RESTORE_EXCEEDS_EVENT_SHORTAGE, or INSUFFICIENT_MISSING_STOCK.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication, the database, or WH-ARK is unavailable', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/load-trips': { post: { summary: 'Record a multi-item load against the event allocation (idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventTripRequest' } } } }, responses: {
      '201': { description: 'Load trip recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '200': { description: 'Idempotent replay returned the existing load trip', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event, item, or location not found or inaccessible', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event is not active or idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'INSUFFICIENT_EVENT_RESERVATION. Load exceeds the remaining event allocation.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/unload-trips': { post: { summary: 'Record returns held until event close and reports pending reconciliation (idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UnloadTripRequest' } } } }, responses: {
      '201': { description: 'Unload trip recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '200': { description: 'Idempotent replay returned the existing unload trip', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event, item, load warehouse, or return warehouse not found or inaccessible', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event is not active or idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Unload exceeds outstanding dispatched quantity or the return warehouse stock limit', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/trips/{tripId}/corrections': { post: { summary: 'Append an auditable correction for the latest trip before event reconciliation', security: [{ bearerAuth: [] }], parameters: [
      { name: 'tripId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/StockTripCorrectionRequest' } } } }, responses: {
      '201': { description: 'Correction appended and original trip retained', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } }, '200': { description: 'Idempotent correction replay', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '400': { description: 'Invalid correction request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Driver may correct only their own trip', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Trip not found or event inaccessible', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event is not active, trip is not latest, event is reconciled, or stock changed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Corrected quantities exceed available or outstanding stock, or the return warehouse stock limit', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/events/{eventId}/trips': { get: { summary: 'List recent trips for an accessible event', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }
    ], responses: { '200': { description: 'Recent event-wide trips with actor display names for assigned drivers and admins', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockEventTripList' } } } }, '401': { description: 'Authentication required' }, '404': { description: 'Event not found or inaccessible' } } } },
    '/inventory/events/{eventId}/outstanding': { get: { summary: 'List authoritative outstanding stock by item and location for an accessible event', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Current outstanding event stock', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/OutstandingStock' } } } } } } },
      '400': { description: 'Invalid event ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Event is not assigned to this driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/events/{eventId}/available-stock': { get: { summary: 'List available stock at WH-ARK for an accessible event', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'locationId', in: 'query', required: false, schema: legacyWarehouseId, deprecated: true },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 100 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Available stock page for WH-ARK', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockBalancePage' } } } },
      '400': { description: 'Invalid event or location ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Event is not assigned to this driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event or supplied warehouse not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/events/{eventId}/loaded-items': {
      get: { summary: 'List actual loaded quantities by item after load corrections (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Catalog names and loaded quantities, paginated by item ID', content: { 'application/json': { schema: {
          type: 'object', required: ['data', 'pagination'], properties: {
            data: { type: 'array', items: { type: 'object', required: ['itemId', 'name', 'quantity'], properties: {
              itemId: { type: 'string' }, name: { type: 'string' }, quantity: { type: 'integer', minimum: 1 }
            } } },
            pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } }
          }
        } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication or the database is unavailable', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/inventory/events/{eventId}/reservations': {
      get: { summary: 'List the shared event load checklist for assigned drivers and admins', security: [{ bearerAuth: [] }], parameters: [
        { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
      ], responses: {
        '200': { description: 'Event allocations, including completed items', content: { 'application/json': { schema: { $ref: '#/components/schemas/EventAllocationPage' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Event is not assigned to this driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Reserve or release event stock (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
        { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
      ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventReservationChangeRequest' } } } }, responses: {
        '201': { description: 'Reservation change recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
        '200': { description: 'Idempotent replay returned the original reservation change', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
        '400': { description: 'Invalid request or missing idempotency key', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '404': { description: 'Event, item, or location not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Event stock is finalized or the idempotency key was reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '422': { description: 'Insufficient available stock or event reservation', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/inventory/events/{eventId}/reconciliation': { post: { summary: 'Finalize event stock reconciliation (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventReconciliationRequest' } } } }, responses: {
      '201': { description: 'Event stock reconciled', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/EventReconciliation' } } } } } },
      '200': { description: 'Idempotent replay returned original reconciliation', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/EventReconciliation' } } } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event or supplied warehouse not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event already reconciled or idempotency key reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Allocations do not match outstanding quantities', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/balances': { get: { summary: 'List stock state balances at WH-ARK (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'locationId', in: 'query', required: false, schema: legacyWarehouseId, deprecated: true },
      { name: 'itemId', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Stock balance page', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockBalancePage' } } } },
      '400': { description: 'Invalid query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Supplied warehouse ID does not identify WH-ARK', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/movements': { get: { summary: 'List immutable stock movement history at WH-ARK (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'locationId', in: 'query', required: false, schema: legacyWarehouseId, deprecated: true },
      { name: 'itemId', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Stock movement page', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockMovementPage' } } } },
      '400': { description: 'Invalid query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Supplied warehouse ID does not identify WH-ARK', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication or WH-ARK is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/health/live': { get: { summary: 'Liveness probe', responses: { '200': { description: 'Process is alive' } } } },
    '/health/ready': { get: { summary: 'Readiness probe', responses: { '200': { description: 'Dependencies ready' }, '503': { description: 'Dependencies unavailable' } } } }
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      IdentityResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['clerkUserId', 'role'], properties: { clerkUserId: { type: 'string' }, role: { type: 'string', enum: ['ADMIN', 'DRIVER'] } } } } },
      ProvisionDriverRequest: { type: 'object', additionalProperties: false, required: ['clerkUserId'], properties: { clerkUserId: { type: 'string', pattern: '^user_[A-Za-z0-9]+$' } } },
      InviteDriverRequest: { type: 'object', additionalProperties: false, required: ['displayName', 'emailAddress'], properties: { displayName: { type: 'string', minLength: 1, maxLength: 160 }, emailAddress: { type: 'string', format: 'email', maxLength: 254 } } },
      DriverInvitationResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['id', 'emailAddress', 'status'], properties: { id: { type: 'string' }, emailAddress: { type: 'string', format: 'email' }, status: { type: 'string', const: 'pending' } } } } },
      DriverInvitationListResponse: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { type: 'object', required: ['id', 'emailAddress', 'displayName', 'status'], properties: { id: { type: 'string' }, emailAddress: { type: 'string', format: 'email' }, displayName: { type: 'string' }, status: { type: 'string', const: 'pending' } } } } } },
      DriverAccount: { type: 'object', required: ['clerkUserId', 'displayName', 'emailAddress'], properties: { clerkUserId: { type: 'string' }, displayName: { type: 'string' }, emailAddress: { type: ['string', 'null'], format: 'email' } } },
      DriverAccountsResponse: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/DriverAccount' } } } },
      UserAccount: { type: 'object', required: ['clerkUserId', 'displayName', 'emailAddress', 'role', 'active'], properties: { clerkUserId: { type: 'string' }, displayName: { type: 'string' }, emailAddress: { type: ['string', 'null'], format: 'email' }, role: { type: 'string', enum: ['ADMIN', 'DRIVER'] }, active: { type: 'boolean' } } },
      UserListResponse: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/UserAccount' } } } },
      ChangeUserAccessRequest: { type: 'object', additionalProperties: false, required: ['reason'], minProperties: 2, properties: { role: { type: 'string', enum: ['ADMIN', 'DRIVER'] }, active: { type: 'boolean' }, reason: { type: 'string', minLength: 3, maxLength: 500 } } },
      UserAccessAuditResponse: { type: 'object', required: ['data'], properties: { data: { type: 'array', maxItems: 100, items: { type: 'object', required: ['id', 'actorClerkUserId', 'targetClerkUserId', 'previousRole', 'newRole', 'previousActive', 'newActive', 'reason', 'createdAt'], properties: { id: { type: 'string' }, actorClerkUserId: { type: 'string' }, targetClerkUserId: { type: 'string' }, previousRole: { type: 'string', enum: ['ADMIN', 'DRIVER'] }, newRole: { type: 'string', enum: ['ADMIN', 'DRIVER'] }, previousActive: { type: 'boolean' }, newActive: { type: 'boolean' }, reason: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } } } } },
      UserAccessResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['clerkUserId', 'role', 'active'], properties: { clerkUserId: { type: 'string' }, role: { type: 'string', enum: ['ADMIN', 'DRIVER'] }, active: { type: 'boolean' } } } } },
      DriverResponse: { type: 'object', required: ['data'], properties: { data: { allOf: [{ $ref: '#/components/schemas/DriverAccount' }, { type: 'object', required: ['role'], properties: { role: { type: 'string', const: 'DRIVER' } } }] } } },
      CreateEventRequest: { type: 'object', additionalProperties: false, required: ['name', 'startsAt', 'location'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, startsAt: { type: 'string', format: 'date-time' }, location: { type: 'string', minLength: 1, maxLength: 240 }, status: { type: 'string', enum: ['UPCOMING', 'ACTIVE', 'CLOSED'], default: 'UPCOMING' } } },
      UpdateEventRequest: { type: 'object', additionalProperties: false, required: ['name', 'startsAt', 'location', 'status'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, startsAt: { type: 'string', format: 'date-time' }, location: { type: 'string', minLength: 1, maxLength: 240 }, status: { type: 'string', enum: ['UPCOMING', 'ACTIVE', 'CLOSED'] } } },
      Event: { type: 'object', required: ['id', 'name', 'startsAt', 'location', 'status', 'assignedDriverClerkUserIds'], properties: { id: { type: 'string' }, name: { type: 'string' }, startsAt: { type: 'string', format: 'date-time' }, location: { type: 'string' }, status: { type: 'string', enum: ['UPCOMING', 'ACTIVE', 'CLOSED'] }, assignedDriverClerkUserIds: { type: 'array', items: { type: 'string' } } } },
      EventPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Event' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateCustomerRequest: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, billingEmail: { type: 'string', format: 'email', maxLength: 254 }, phone: { type: 'string', minLength: 3, maxLength: 40 }, billingAddress: { type: 'string', minLength: 1, maxLength: 500 } } },
      Customer: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'string' }, name: { type: 'string' }, billingEmail: { type: 'string', format: 'email' }, phone: { type: 'string' }, billingAddress: { type: 'string' } } },
      CustomerPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Customer' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateWorkerRequest: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, roleLabel: { type: 'string', minLength: 1, maxLength: 80 }, phone: { type: 'string', minLength: 3, maxLength: 40 } } },
      Worker: { type: 'object', required: ['id', 'currency', 'name', 'status', 'earnedMinor', 'additionsMinor', 'advancesMinor', 'paymentsMinor', 'deductionsMinor', 'pendingMinor'], properties: { id: { type: 'string' }, currency: { type: 'string', const: 'INR' }, name: { type: 'string' }, roleLabel: { type: 'string' }, phone: { type: 'string' }, status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] }, earnedMinor: { type: 'integer', minimum: 0 }, additionsMinor: { type: 'integer', minimum: 0 }, advancesMinor: { type: 'integer', minimum: 0 }, paymentsMinor: { type: 'integer', minimum: 0 }, deductionsMinor: { type: 'integer', minimum: 0 }, pendingMinor: { type: 'integer', minimum: 0 } } },
      WorkerPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Worker' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      WorkerLedgerRequest: { type: 'object', additionalProperties: false, required: ['kind', 'amountMinor', 'reason'], properties: { kind: { type: 'string', enum: ['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION'] }, amountMinor: { type: 'integer', minimum: 1 }, reason: { type: 'string', minLength: 1, maxLength: 240 }, eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$', description: 'Required for EARNING entries.' } } },
      DeductionDecisionRequest: { type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string', minLength: 1, maxLength: 240 } } },
      WorkerLedgerEntry: { type: 'object', required: ['id', 'workerId', 'currency', 'kind', 'amountMinor', 'idempotencyKey', 'reason', 'actorClerkUserId', 'createdAt'], properties: { id: { type: 'string' }, workerId: { type: 'string' }, currency: { type: 'string', const: 'INR' }, kind: { type: 'string', enum: ['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION', 'DEDUCTION_APPROVAL', 'DEDUCTION_REJECTION'] }, amountMinor: { type: 'integer', minimum: 0 }, idempotencyKey: { type: 'string' }, reason: { type: 'string' }, actorClerkUserId: { type: 'string' }, eventId: { type: 'string' }, relatedEntryId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } },
      WorkerLedgerPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/WorkerLedgerEntry' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      WorkerLedgerResponse: { type: 'object', required: ['data', 'worker'], properties: { data: { $ref: '#/components/schemas/WorkerLedgerEntry' }, worker: { $ref: '#/components/schemas/Worker' } } },
      OperationsOverview: { type: 'object', required: ['generatedAt', 'events', 'stock', 'invoices', 'workforce'], properties: { generatedAt: { type: 'string', format: 'date-time' }, events: { type: 'object', required: ['count'], properties: { count: { type: 'integer', minimum: 0 } } }, stock: { type: 'object', required: ['balanceCount', 'available', 'reserved', 'outOnEvent', 'damaged', 'missing'], properties: { balanceCount: { type: 'integer', minimum: 0 }, available: { type: 'integer', minimum: 0 }, reserved: { type: 'integer', minimum: 0 }, outOnEvent: { type: 'integer', minimum: 0 }, damaged: { type: 'integer', minimum: 0 }, missing: { type: 'integer', minimum: 0 } } }, invoices: { type: 'object', required: ['currency', 'issuedCount', 'totalMinor', 'paidMinor', 'creditedMinor', 'dueMinor'], properties: { currency: { type: 'string', const: 'INR' }, issuedCount: { type: 'integer', minimum: 0 }, totalMinor: { type: 'integer', minimum: 0 }, paidMinor: { type: 'integer', minimum: 0 }, creditedMinor: { type: 'integer', minimum: 0 }, dueMinor: { type: 'integer', minimum: 0 } } }, workforce: { $ref: '#/components/schemas/WorkerPayableSummary' } } },
      WorkerPayableSummary: { type: 'object', required: ['currency', 'workerCount', 'earnedMinor', 'additionsMinor', 'advancesMinor', 'paymentsMinor', 'deductionsMinor', 'pendingMinor'], properties: { currency: { type: 'string', const: 'INR' }, workerCount: { type: 'integer', minimum: 0 }, earnedMinor: { type: 'integer', minimum: 0 }, additionsMinor: { type: 'integer', minimum: 0 }, advancesMinor: { type: 'integer', minimum: 0 }, paymentsMinor: { type: 'integer', minimum: 0 }, deductionsMinor: { type: 'integer', minimum: 0 }, pendingMinor: { type: 'integer', minimum: 0 } } },
      EventAuditReport: { type: 'object', required: ['event', 'stock', 'invoices', 'payments', 'workforceLedger'], properties: { event: { $ref: '#/components/schemas/Event' }, stock: { type: 'object', required: ['trips', 'movements', 'reconciliation'], properties: { trips: { $ref: '#/components/schemas/StockEventTripPage' }, movements: { $ref: '#/components/schemas/StockMovementPage' }, reconciliation: { anyOf: [{ $ref: '#/components/schemas/EventReconciliation' }, { type: 'null' }] } } }, invoices: { $ref: '#/components/schemas/InvoicePage' }, payments: { $ref: '#/components/schemas/InvoicePaymentPage' }, workforceLedger: { $ref: '#/components/schemas/WorkerLedgerPage' } } },
      StockEventTripPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockEventTrip' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockEventTripList: { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockEventTrip' } } } },
      InvoicePage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Invoice' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateInvoiceRequest: {
        type: 'object', additionalProperties: false, required: ['customerId', 'taxRateBps', 'lines'],
        not: { required: ['invoiceDiscountMinor', 'invoiceDiscountRateBps'] },
        properties: {
          customerId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
          eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
          taxRateBps: { type: 'integer', minimum: 0, maximum: 10000 },
          invoiceDiscountMinor: { $ref: '#/components/schemas/InvoiceDiscountAmount' },
          invoiceDiscountRateBps: { $ref: '#/components/schemas/InvoiceDiscountRate' },
          lines: { type: 'array', minItems: 1, maxItems: 100, items: {
            type: 'object', additionalProperties: false, required: ['description', 'quantity'],
            oneOf: [{ required: ['linePriceMinor'] }, { required: ['unitRateMinor'] }],
            properties: {
              description: { type: 'string', minLength: 1, maxLength: 240 },
              quantity: { type: 'integer', minimum: 1 },
              linePriceMinor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, description: 'Price for the full line quantity, in paise.' },
              unitRateMinor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, deprecated: true, description: 'Legacy price per unit, in paise.' },
              discountRateBps: { type: 'integer', minimum: 0, maximum: 10000, default: 0 },
              shortageSource: { type: 'object', additionalProperties: false, required: ['itemId', 'locationId'], properties: {
                itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
                locationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }
              } }
            }
          } }
        }
      },
      InvoiceDiscountAmount: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, description: 'Invoice-wide discount in paise, applied after any legacy line discounts and before tax.' },
      InvoiceDiscountRate: { type: 'integer', minimum: 0, maximum: 10000, description: 'Invoice-wide discount in basis points. Applied to the subtotal after any legacy line discounts and before tax, then rounded to the nearest paise.' },
      UpdateInvoiceDraftRequest: {
        type: 'object', additionalProperties: false, required: ['eventId', 'taxRateBps', 'lines'],
        description: 'Omitting both discount fields keeps the draft’s discount setting.',
        not: { required: ['invoiceDiscountMinor', 'invoiceDiscountRateBps'] },
        properties: { eventId: { anyOf: [{ type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, { type: 'null' }] }, taxRateBps: { type: 'integer', minimum: 0, maximum: 10000 }, invoiceDiscountMinor: { $ref: '#/components/schemas/InvoiceDiscountAmount' }, invoiceDiscountRateBps: { $ref: '#/components/schemas/InvoiceDiscountRate' }, lines: { type: 'array', minItems: 1, maxItems: 100, items: { $ref: '#/components/schemas/CreateInvoiceRequest/properties/lines/items' } } }
      },
      Invoice: {
        type: 'object',
        required: ['id', 'customerId', 'currency', 'status', 'lines', 'subtotalMinor', 'discountMinor', 'taxRateBps', 'taxMinor', 'totalMinor', 'paidMinor', 'creditedMinor', 'dueMinor', 'paymentStatus', 'createdByClerkUserId', 'createdAt'],
        properties: {
          id: { type: 'string' }, customerId: { type: 'string' }, eventId: { type: 'string' },
          currency: { type: 'string', const: 'INR' }, status: { type: 'string', enum: ['DRAFT', 'ISSUED'] },
          lines: { type: 'array', items: { type: 'object', required: ['description', 'quantity', 'discountRateBps', 'lineSubtotalMinor', 'discountMinor'],
            oneOf: [{ required: ['linePriceMinor'] }, { required: ['unitRateMinor'] }], properties: {
            description: { type: 'string' }, quantity: { type: 'integer' }, unitRateMinor: { type: 'integer' },
            linePriceMinor: { type: 'integer', minimum: 0, description: 'Price for the full line quantity, in paise.' },
            discountRateBps: { type: 'integer' }, lineSubtotalMinor: { type: 'integer' }, discountMinor: { type: 'integer' },
            shortageSource: { type: 'object', required: ['itemId', 'locationId'], properties: { itemId: { type: 'string' }, locationId: { type: 'string' } } }
          } } },
          subtotalMinor: { type: 'integer', minimum: 0, description: 'Subtotal after legacy line discounts and before the invoice-wide discount.' }, discountMinor: { type: 'integer', minimum: 0, description: 'Combined discount across the invoice and any legacy line discounts.' },
          invoiceDiscountRateBps: { $ref: '#/components/schemas/InvoiceDiscountRate' },
          taxRateBps: { type: 'integer', minimum: 0, maximum: 10000 }, taxMinor: { type: 'integer', minimum: 0 },
          totalMinor: { type: 'integer', minimum: 0 }, paidMinor: { type: 'integer', minimum: 0 }, creditedMinor: { type: 'integer', minimum: 0 }, dueMinor: { type: 'integer', minimum: 0 },
          paymentStatus: { type: 'string', enum: ['NOT_PAYABLE', 'UNPAID', 'PARTIALLY_PAID', 'PAID', 'CREDITED'] },
          invoiceNumber: { type: 'string', pattern: '^INV-[0-9]{4}-[0-9]{6,}$' },
          createdByClerkUserId: { type: 'string' }, issuedByClerkUserId: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' }, issuedAt: { type: 'string', format: 'date-time' },
          lastUpdatedByClerkUserId: { type: 'string' }, updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      InvoiceCreditNoteRequest: { type: 'object', additionalProperties: false, required: ['amountMinor', 'reason'], properties: { amountMinor: { type: 'integer', minimum: 1 }, reason: { type: 'string', minLength: 1, maxLength: 240 } } },
      InvoiceCreditNote: { type: 'object', required: ['id', 'invoiceId', 'creditNoteNumber', 'idempotencyKey', 'amountMinor', 'reason', 'recordedByClerkUserId', 'createdAt'], properties: { id: { type: 'string' }, invoiceId: { type: 'string' }, creditNoteNumber: { type: 'string', pattern: '^CN-[0-9]{4}-[0-9]{6,}$' }, idempotencyKey: { type: 'string' }, amountMinor: { type: 'integer', minimum: 1 }, reason: { type: 'string' }, recordedByClerkUserId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } },
      InvoiceCreditNoteResponse: { type: 'object', required: ['data', 'invoice'], properties: { data: { $ref: '#/components/schemas/InvoiceCreditNote' }, invoice: { $ref: '#/components/schemas/Invoice' } } },
      InvoiceCreditNotePage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InvoiceCreditNote' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      InvoicePaymentRequest: { type: 'object', additionalProperties: false, required: ['amountMinor', 'paymentMethod'], properties: { amountMinor: { type: 'integer', minimum: 1 }, paymentMethod: { type: 'string', pattern: '^[A-Z][A-Z0-9_-]{1,31}$' }, reference: { type: 'string', minLength: 1, maxLength: 120 } } },
      InvoicePayment: { type: 'object', required: ['id', 'invoiceId', 'idempotencyKey', 'amountMinor', 'paymentMethod', 'recordedByClerkUserId', 'createdAt'], properties: { id: { type: 'string' }, invoiceId: { type: 'string' }, eventId: { type: 'string' }, idempotencyKey: { type: 'string' }, amountMinor: { type: 'integer', minimum: 1 }, paymentMethod: { type: 'string' }, reference: { type: 'string' }, recordedByClerkUserId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } },
      InvoicePaymentResponse: { type: 'object', required: ['data', 'invoice'], properties: { data: { $ref: '#/components/schemas/InvoicePayment' }, invoice: { $ref: '#/components/schemas/Invoice' } } },
      InvoicePaymentPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InvoicePayment' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateInventoryItemRequest: { type: 'object', additionalProperties: false, required: ['name', 'unit'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, unit: { type: 'string', minLength: 1, maxLength: 40, description: 'Free-text unit used to count stock.' } } },
      InventoryItem: { type: 'object', required: ['id', 'sku', 'name', 'unit'], properties: { id: { type: 'string' }, sku: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' } } },
      InventoryItemPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InventoryItem' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      InventoryItemStock: { allOf: [{ $ref: '#/components/schemas/InventoryItem' }, { type: 'object', required: ['available', 'reserved', 'outOnEvent', 'damaged', 'missing', 'current', 'total'], properties: { available: { type: 'integer', minimum: 0 }, reserved: { type: 'integer', minimum: 0 }, outOnEvent: { type: 'integer', minimum: 0 }, damaged: { type: 'integer', minimum: 0 }, missing: { type: 'integer', minimum: 0 }, current: { type: 'integer', minimum: 0 }, total: { type: 'integer', minimum: 0, description: 'Sum of all tracked quantity buckets at WH-ARK.' } } }] },
      InventoryItemStockPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InventoryItemStock' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockAdjustmentRequest: { type: 'object', additionalProperties: false, required: ['itemId', 'quantityDelta', 'reason'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: legacyWarehouseId, quantityDelta: { type: 'integer', minimum: -10000, maximum: 10000, not: { const: 0 } }, reason: { type: 'string', minLength: 1, maxLength: 240 } } },
      StockRestorationRequest: { type: 'object', additionalProperties: false, required: ['itemId', 'eventId', 'quantity', 'reason'], properties: {
        itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
        quantity: { type: 'integer', minimum: 1, maximum: 10000 }, reason: { type: 'string', minLength: 1, maxLength: 240 }
      } },
      StockRestorationSourcePage: { type: 'object', required: ['data', 'pagination'], properties: {
        data: { type: 'array', items: { type: 'object', required: ['eventId', 'eventName', 'startsAt', 'quantity'], properties: {
          eventId: { type: 'string' }, eventName: { type: 'string' }, startsAt: { type: 'string', format: 'date-time' }, quantity: { type: 'integer', minimum: 1 }
        } } },
        pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } }
      } },
      EventTripRequest: { type: 'object', additionalProperties: false, required: ['eventId', 'lines'], properties: { eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: legacyWarehouseId, lines: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['itemId', 'quantity'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, quantity: { type: 'integer', minimum: 1 } } } } } },
      UnloadTripRequest: {
        type: 'object', additionalProperties: false, required: ['eventId', 'lines'],
        properties: {
          eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
          locationId: legacyWarehouseId,
          returnLocationId: legacyWarehouseId,
          lines: {
            type: 'array', minItems: 1, maxItems: 100,
            items: {
              type: 'object', additionalProperties: false, required: ['itemId', 'quantity'],
              properties: {
                itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
                quantity: { type: 'integer', minimum: 0, description: 'Intact returned quantity' },
                damagedQuantity: { type: 'integer', minimum: 0, default: 0 },
                missingQuantity: { type: 'integer', minimum: 0, default: 0 }
              }
            }
          }
        }
      },
      StockTripCorrectionRequest: { type: 'object', additionalProperties: false, required: ['reason', 'lines'], properties: { reason: { type: 'string', minLength: 1, maxLength: 240 }, lines: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['itemId', 'quantity'], properties: { itemId: { type: 'string' }, quantity: { type: 'integer', minimum: 0 }, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } } } },
      StockEventTrip: { type: 'object', required: ['id', 'operation', 'idempotencyKey', 'eventId', 'locationId', 'actorClerkUserId', 'lines', 'createdAt'], properties: { id: { type: 'string' }, operation: { type: 'string', enum: ['LOAD', 'UNLOAD'] }, loadSource: { const: 'RESERVED', description: 'Present for loads recorded against an event allocation.' }, returnCreditTiming: { const: 'EVENT_CLOSE', description: 'Returned units become available when the event closes.' }, damageApprovalStatus: { type: 'string', enum: ['PENDING', 'APPROVED'], description: 'Damage is pending admin approval on new UNLOAD trips; legacy trips are marked approved.' }, idempotencyKey: { type: 'string' }, eventId: { type: 'string' }, locationId: { type: 'string', description: 'Original load warehouse' }, returnLocationId: { type: 'string', description: 'Warehouse receiving intact stock on an unload. When absent, the return warehouse is locationId.' }, actorClerkUserId: { type: 'string' }, actorDisplayName: { type: ['string', 'null'], description: 'Actor display name on activity reads, or null when unavailable.' }, correctsTripId: { type: 'string' }, correctionReason: { type: 'string' }, lines: { type: 'array', items: { type: 'object', required: ['itemId', 'quantity'], properties: { itemId: { type: 'string' }, quantity: { type: 'integer', minimum: 0 }, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } }, createdAt: { type: 'string', format: 'date-time' } } },
      EventReconciliationRequest: { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['itemId', 'damagedQuantity', 'missingQuantity'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: legacyWarehouseId, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } } } },
      EventReconciliation: { type: 'object', required: ['id', 'eventId', 'idempotencyKey', 'actorClerkUserId', 'lines', 'createdAt'], properties: { id: { type: 'string' }, eventId: { type: 'string' }, idempotencyKey: { type: 'string' }, actorClerkUserId: { type: 'string' }, lines: { type: 'array', items: { type: 'object', required: ['itemId', 'locationId', 'quantity', 'damagedQuantity', 'missingQuantity'], properties: { itemId: { type: 'string' }, itemName: { type: ['string', 'null'], description: 'Catalog name supplied by event audit, or null if the item is unavailable.' }, locationId: { type: 'string' }, quantity: { type: 'integer', minimum: 0 }, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } }, createdAt: { type: 'string', format: 'date-time' } } },
      EventReservationChangeRequest: { type: 'object', additionalProperties: false, required: ['itemId', 'quantity', 'action', 'reason'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: legacyWarehouseId, quantity: { type: 'integer', minimum: 1 }, action: { type: 'string', enum: ['RESERVE', 'RELEASE'] }, reason: { type: 'string', minLength: 1, maxLength: 240 } } },
      EventAllocationPage: { type: 'object', required: ['data', 'pagination'], properties: {
        data: { type: 'array', items: { type: 'object', required: ['itemId', 'locationId', 'quantity', 'loadedQuantity', 'item'], properties: {
          itemId: { type: 'string' },
          locationId: { type: 'string' },
          quantity: { type: 'integer', minimum: 0, description: 'Allocated quantity remaining to load.' },
          loadedQuantity: { type: 'integer', minimum: 0, description: 'Quantity loaded against this allocation across assigned drivers, accounting for corrections.' },
          item: { anyOf: [{ $ref: '#/components/schemas/InventoryItem' }, { type: 'null' }] }
        } } },
        pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } }
      } },
      StockMovement: { type: 'object', required: ['id', 'operation', 'idempotencyKey', 'itemId', 'locationId', 'quantityDelta', 'reason', 'actorClerkUserId', 'availableBefore', 'availableAfter', 'createdAt'], properties: { id: { type: 'string' }, operation: { type: 'string', enum: ['ADJUSTMENT', 'RESERVE', 'RELEASE', 'LOAD', 'UNLOAD', 'RECONCILIATION', 'RETURN_RELEASE', 'RESTORE'] }, idempotencyKey: { type: 'string' }, itemId: { type: 'string' }, locationId: { type: 'string' }, quantityDelta: { type: 'integer' }, reason: { type: 'string' }, actorClerkUserId: { type: 'string' }, availableBefore: { type: 'integer', minimum: 0 }, availableAfter: { type: 'integer', minimum: 0 }, reservedDelta: { type: 'integer' }, outOnEventDelta: { type: 'integer' }, eventId: { type: 'string' }, eventName: { type: 'string' }, tripId: { type: 'string' }, outstandingBefore: { type: 'integer', minimum: 0 }, outstandingAfter: { type: 'integer', minimum: 0 }, damagedDelta: { type: 'integer' }, missingDelta: { type: 'integer' }, createdAt: { type: 'string', format: 'date-time' } } },
      OutstandingStock: { type: 'object', required: ['itemId', 'locationId', 'quantity', 'remainingToReturnQuantity', 'reportedMissingQuantity', 'reportedDamagedQuantity', 'awaitingCloseQuantity'], properties: {
        itemId: { type: 'string' },
        locationId: { type: 'string' },
        quantity: { type: 'integer', minimum: 0, description: 'Total quantity still to return or reconcile.' },
        awaitingCloseQuantity: { type: 'integer', minimum: 0, description: 'Returned quantity held until the event closes.' },
        remainingToReturnQuantity: { type: 'integer', minimum: 0, description: 'Quantity still to return or report.' },
        reportedMissingQuantity: { type: 'integer', minimum: 0, description: 'Driver-reported missing quantity pending reconciliation.' },
        reportedDamagedQuantity: { type: 'integer', minimum: 0, description: 'Previously reported damage pending reconciliation.' }
      } },
      OutstandingStockPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/OutstandingStock' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockBalance: { type: 'object', required: ['itemId', 'locationId', 'available', 'reserved', 'outOnEvent', 'damaged', 'missing'], properties: { itemId: { type: 'string' }, locationId: { type: 'string' }, available: { type: 'integer', minimum: 0 }, reserved: { type: 'integer', minimum: 0 }, outOnEvent: { type: 'integer', minimum: 0 }, damaged: { type: 'integer', minimum: 0 }, missing: { type: 'integer', minimum: 0 } } },
      StockBalancePage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockBalance' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockMovementPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockMovement' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      ErrorEnvelope: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { type: 'string' }, message: { type: 'string' }, requestId: { type: 'string' } } } } }
    }
  }
} as const;
