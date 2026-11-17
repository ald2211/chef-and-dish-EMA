export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Chef & Dish API', version: '0.1.0', description: 'API contract; business endpoints will be added in their planned phases.' },
  servers: [{ url: '/api/v1' }],
  paths: {
    '/me': { get: { summary: 'Get the authenticated Clerk identity', security: [{ bearerAuth: [] }], responses: {
      '200': { description: 'Authenticated identity returned', content: { 'application/json': { schema: { $ref: '#/components/schemas/IdentityResponse' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Authenticated account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/drivers': { post: { summary: 'Provision a Clerk account as a driver', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProvisionDriverRequest' } } } }, responses: {
      '201': { description: 'Driver account provisioned', content: { 'application/json': { schema: { $ref: '#/components/schemas/DriverResponse' } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned, inactive, or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Account already has a different role', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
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
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/customers': {
      get: { summary: 'List customer records (admin only)', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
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
    '/invoices': { post: { summary: 'Create an INR invoice draft (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateInvoiceRequest' } } } }, responses: {
      '201': { description: 'Invoice draft created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Customer or event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Invoice amount or confirmed shortage quantity is invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/invoices/{invoiceId}': { get: { summary: 'Get an invoice draft or issued invoice (admin only)', security: [{ bearerAuth: [] }], parameters: [{ name: 'invoiceId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], responses: {
      '200': { description: 'Invoice returned', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Invoice' } } } } } },
      '400': { description: 'Invalid invoice ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Invoice not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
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
    '/events/{eventId}': { get: { summary: 'Get an event if accessible to the authenticated user', security: [{ bearerAuth: [] }], parameters: [{ name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }], responses: {
      '200': { description: 'Event returned', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/Event' } } } } } },
      '400': { description: 'Invalid event ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found or not assigned to this driver', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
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
      post: { summary: 'Create a catalog item (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateInventoryItemRequest' } } } }, responses: {
        '201': { description: 'Inventory item created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/InventoryItem' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'SKU already exists', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/inventory/locations': {
      get: { summary: 'List stock locations', security: [{ bearerAuth: [] }], parameters: [
        { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, description: 'Cursor returned by the previous page.' }
      ], responses: {
        '200': { description: 'Stock locations page', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockLocationPage' } } } },
        '400': { description: 'Invalid pagination query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } },
      post: { summary: 'Create a stock location (admin only)', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateStockLocationRequest' } } } }, responses: {
        '201': { description: 'Stock location created', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockLocation' } } } } } },
        '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '403': { description: 'Account is not provisioned or is not an administrator', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '409': { description: 'Location code already exists', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
      } }
    },
    '/inventory/stock-adjustments': { post: { summary: 'Adjust available stock (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/StockAdjustmentRequest' } } } }, responses: {
      '201': { description: 'Stock adjustment recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '200': { description: 'Idempotent replay returned the existing adjustment', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockMovement' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Inventory item or location not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Adjustment would make available stock negative', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/load-trips': { post: { summary: 'Record a multi-item load trip for an accessible event (idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventTripRequest' } } } }, responses: {
      '201': { description: 'Load trip recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '200': { description: 'Idempotent replay returned the existing load trip', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event, item, or location not found or inaccessible', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Load exceeds available stock', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/unload-trips': { post: { summary: 'Record a multi-item unload trip at the original load location (idempotency required)', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventTripRequest' } } } }, responses: {
      '201': { description: 'Unload trip recorded', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '200': { description: 'Idempotent replay returned the existing unload trip', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/StockEventTrip' } } } } } },
      '400': { description: 'Request validation failed or idempotency key is missing', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Account is not provisioned or is inactive', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event, item, or original load location not found or inaccessible', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Idempotency key was reused with a different request', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Unload exceeds outstanding dispatched quantity', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/events/{eventId}/reconciliation': { post: { summary: 'Finalize event stock reconciliation (admin only; idempotency required)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'eventId', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }
    ], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/EventReconciliationRequest' } } } }, responses: {
      '201': { description: 'Event stock reconciled', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/EventReconciliation' } } } } } },
      '200': { description: 'Idempotent replay returned original reconciliation', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { $ref: '#/components/schemas/EventReconciliation' } } } } } },
      '400': { description: 'Request validation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '404': { description: 'Event not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '409': { description: 'Event already reconciled or idempotency key reused', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '422': { description: 'Allocations do not match outstanding quantities', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/balances': { get: { summary: 'List stock state balances for a location (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'locationId', in: 'query', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Stock balance page', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockBalancePage' } } } },
      '400': { description: 'Invalid query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/inventory/movements': { get: { summary: 'List immutable stock adjustment history for a location (admin only)', security: [{ bearerAuth: [] }], parameters: [
      { name: 'locationId', in: 'query', required: true, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'itemId', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } },
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { name: 'after', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' } }
    ], responses: {
      '200': { description: 'Stock movement page', content: { 'application/json': { schema: { $ref: '#/components/schemas/StockMovementPage' } } } },
      '400': { description: 'Invalid query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '401': { description: 'Authentication is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '403': { description: 'Administrator access is required', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
      '503': { description: 'Authentication is not configured', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } }
    } } },
    '/health/live': { get: { summary: 'Liveness probe', responses: { '200': { description: 'Process is alive' } } } },
    '/health/ready': { get: { summary: 'Readiness probe', responses: { '200': { description: 'Dependencies ready' }, '503': { description: 'Dependencies unavailable' } } } }
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      IdentityResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['clerkUserId', 'role'], properties: { clerkUserId: { type: 'string' }, role: { type: 'string', enum: ['ADMIN', 'DRIVER'] } } } } },
      ProvisionDriverRequest: { type: 'object', additionalProperties: false, required: ['clerkUserId'], properties: { clerkUserId: { type: 'string', pattern: '^user_[A-Za-z0-9]+$' } } },
      DriverResponse: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['clerkUserId', 'role'], properties: { clerkUserId: { type: 'string' }, role: { type: 'string', const: 'DRIVER' } } } } },
      CreateEventRequest: { type: 'object', additionalProperties: false, required: ['name', 'startsAt', 'location'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, startsAt: { type: 'string', format: 'date-time' }, location: { type: 'string', minLength: 1, maxLength: 240 } } },
      Event: { type: 'object', required: ['id', 'name', 'startsAt', 'location', 'assignedDriverClerkUserIds'], properties: { id: { type: 'string' }, name: { type: 'string' }, startsAt: { type: 'string', format: 'date-time' }, location: { type: 'string' }, assignedDriverClerkUserIds: { type: 'array', items: { type: 'string' } } } },
      CreateCustomerRequest: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 1, maxLength: 160 }, billingEmail: { type: 'string', format: 'email', maxLength: 254 }, phone: { type: 'string', minLength: 3, maxLength: 40 }, billingAddress: { type: 'string', minLength: 1, maxLength: 500 } } },
      Customer: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'string' }, name: { type: 'string' }, billingEmail: { type: 'string', format: 'email' }, phone: { type: 'string' }, billingAddress: { type: 'string' } } },
      CustomerPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/Customer' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateInvoiceRequest: {
        type: 'object', additionalProperties: false, required: ['customerId', 'taxRateBps', 'lines'],
        properties: {
          customerId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
          eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
          taxRateBps: { type: 'integer', minimum: 0, maximum: 10000 },
          lines: { type: 'array', minItems: 1, maxItems: 100, items: {
            type: 'object', additionalProperties: false, required: ['description', 'quantity', 'unitRateMinor'],
            properties: {
              description: { type: 'string', minLength: 1, maxLength: 240 },
              quantity: { type: 'integer', minimum: 1 },
              unitRateMinor: { type: 'integer', minimum: 0 },
              discountRateBps: { type: 'integer', minimum: 0, maximum: 10000, default: 0 },
              shortageSource: { type: 'object', additionalProperties: false, required: ['itemId', 'locationId'], properties: {
                itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' },
                locationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }
              } }
            }
          } }
        }
      },
      Invoice: {
        type: 'object',
        required: ['id', 'customerId', 'currency', 'status', 'lines', 'subtotalMinor', 'discountMinor', 'taxRateBps', 'taxMinor', 'totalMinor', 'paidMinor', 'dueMinor', 'paymentStatus', 'createdByClerkUserId', 'createdAt'],
        properties: {
          id: { type: 'string' }, customerId: { type: 'string' }, eventId: { type: 'string' },
          currency: { type: 'string', const: 'INR' }, status: { type: 'string', enum: ['DRAFT', 'ISSUED'] },
          lines: { type: 'array', items: { type: 'object', required: ['description', 'quantity', 'unitRateMinor', 'discountRateBps', 'lineSubtotalMinor', 'discountMinor'], properties: {
            description: { type: 'string' }, quantity: { type: 'integer' }, unitRateMinor: { type: 'integer' },
            discountRateBps: { type: 'integer' }, lineSubtotalMinor: { type: 'integer' }, discountMinor: { type: 'integer' },
            shortageSource: { type: 'object', required: ['itemId', 'locationId'], properties: { itemId: { type: 'string' }, locationId: { type: 'string' } } }
          } } },
          subtotalMinor: { type: 'integer', minimum: 0 }, discountMinor: { type: 'integer', minimum: 0 },
          taxRateBps: { type: 'integer', minimum: 0, maximum: 10000 }, taxMinor: { type: 'integer', minimum: 0 },
          totalMinor: { type: 'integer', minimum: 0 }, paidMinor: { type: 'integer', minimum: 0 }, dueMinor: { type: 'integer', minimum: 0 },
          paymentStatus: { type: 'string', enum: ['NOT_PAYABLE', 'UNPAID', 'PARTIALLY_PAID', 'PAID'] },
          invoiceNumber: { type: 'string', pattern: '^INV-[0-9]{4}-[0-9]{6,}$' },
          createdByClerkUserId: { type: 'string' }, issuedByClerkUserId: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' }, issuedAt: { type: 'string', format: 'date-time' }
        }
      },
      InvoicePaymentRequest: { type: 'object', additionalProperties: false, required: ['amountMinor', 'paymentMethod'], properties: { amountMinor: { type: 'integer', minimum: 1 }, paymentMethod: { type: 'string', pattern: '^[A-Z][A-Z0-9_-]{1,31}$' }, reference: { type: 'string', minLength: 1, maxLength: 120 } } },
      InvoicePayment: { type: 'object', required: ['id', 'invoiceId', 'idempotencyKey', 'amountMinor', 'paymentMethod', 'recordedByClerkUserId', 'createdAt'], properties: { id: { type: 'string' }, invoiceId: { type: 'string' }, idempotencyKey: { type: 'string' }, amountMinor: { type: 'integer', minimum: 1 }, paymentMethod: { type: 'string' }, reference: { type: 'string' }, recordedByClerkUserId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } },
      InvoicePaymentResponse: { type: 'object', required: ['data', 'invoice'], properties: { data: { $ref: '#/components/schemas/InvoicePayment' }, invoice: { $ref: '#/components/schemas/Invoice' } } },
      InvoicePaymentPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InvoicePayment' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateInventoryItemRequest: { type: 'object', additionalProperties: false, required: ['sku', 'name', 'unit'], properties: { sku: { type: 'string', pattern: '^[A-Z0-9][A-Z0-9_-]{0,39}$' }, name: { type: 'string', minLength: 1, maxLength: 160 }, unit: { type: 'string', minLength: 1, maxLength: 40 } } },
      InventoryItem: { type: 'object', required: ['id', 'sku', 'name', 'unit'], properties: { id: { type: 'string' }, sku: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' } } },
      InventoryItemPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/InventoryItem' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      CreateStockLocationRequest: { type: 'object', additionalProperties: false, required: ['code', 'name'], properties: { code: { type: 'string', pattern: '^[A-Z0-9][A-Z0-9_-]{0,31}$' }, name: { type: 'string', minLength: 1, maxLength: 120 } } },
      StockLocation: { type: 'object', required: ['id', 'code', 'name'], properties: { id: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' } } },
      StockLocationPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockLocation' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockAdjustmentRequest: { type: 'object', additionalProperties: false, required: ['itemId', 'locationId', 'quantityDelta', 'reason'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, quantityDelta: { type: 'integer', not: { const: 0 } }, reason: { type: 'string', minLength: 1, maxLength: 240 } } },
      EventTripRequest: { type: 'object', additionalProperties: false, required: ['eventId', 'locationId', 'lines'], properties: { eventId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, lines: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['itemId', 'quantity'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, quantity: { type: 'integer', minimum: 1 } } } } } },
      StockEventTrip: { type: 'object', required: ['id', 'operation', 'idempotencyKey', 'eventId', 'locationId', 'actorClerkUserId', 'lines', 'createdAt'], properties: { id: { type: 'string' }, operation: { type: 'string', enum: ['LOAD', 'UNLOAD'] }, idempotencyKey: { type: 'string' }, eventId: { type: 'string' }, locationId: { type: 'string' }, actorClerkUserId: { type: 'string' }, lines: { type: 'array', items: { type: 'object', required: ['itemId', 'quantity'], properties: { itemId: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } } } }, createdAt: { type: 'string', format: 'date-time' } } },
      EventReconciliationRequest: { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['itemId', 'locationId', 'damagedQuantity', 'missingQuantity'], properties: { itemId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, locationId: { type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } } } },
      EventReconciliation: { type: 'object', required: ['id', 'eventId', 'idempotencyKey', 'actorClerkUserId', 'lines', 'createdAt'], properties: { id: { type: 'string' }, eventId: { type: 'string' }, idempotencyKey: { type: 'string' }, actorClerkUserId: { type: 'string' }, lines: { type: 'array', items: { type: 'object', required: ['itemId', 'locationId', 'quantity', 'damagedQuantity', 'missingQuantity'], properties: { itemId: { type: 'string' }, locationId: { type: 'string' }, quantity: { type: 'integer', minimum: 0 }, damagedQuantity: { type: 'integer', minimum: 0 }, missingQuantity: { type: 'integer', minimum: 0 } } } }, createdAt: { type: 'string', format: 'date-time' } } },
      StockMovement: { type: 'object', required: ['id', 'operation', 'idempotencyKey', 'itemId', 'locationId', 'quantityDelta', 'reason', 'actorClerkUserId', 'availableBefore', 'availableAfter', 'createdAt'], properties: { id: { type: 'string' }, operation: { type: 'string', enum: ['ADJUSTMENT', 'LOAD', 'UNLOAD', 'RECONCILIATION'] }, idempotencyKey: { type: 'string' }, itemId: { type: 'string' }, locationId: { type: 'string' }, quantityDelta: { type: 'integer' }, reason: { type: 'string' }, actorClerkUserId: { type: 'string' }, availableBefore: { type: 'integer', minimum: 0 }, availableAfter: { type: 'integer', minimum: 0 }, eventId: { type: 'string' }, tripId: { type: 'string' }, outstandingBefore: { type: 'integer', minimum: 0 }, outstandingAfter: { type: 'integer', minimum: 0 }, damagedDelta: { type: 'integer' }, missingDelta: { type: 'integer' }, createdAt: { type: 'string', format: 'date-time' } } },
      StockBalance: { type: 'object', required: ['itemId', 'locationId', 'available', 'reserved', 'outOnEvent', 'damaged', 'missing'], properties: { itemId: { type: 'string' }, locationId: { type: 'string' }, available: { type: 'integer', minimum: 0 }, reserved: { type: 'integer', minimum: 0 }, outOnEvent: { type: 'integer', minimum: 0 }, damaged: { type: 'integer', minimum: 0 }, missing: { type: 'integer', minimum: 0 } } },
      StockBalancePage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockBalance' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      StockMovementPage: { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StockMovement' } }, pagination: { type: 'object', required: ['nextCursor'], properties: { nextCursor: { type: ['string', 'null'] } } } } },
      ErrorEnvelope: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'requestId'], properties: { code: { type: 'string' }, message: { type: 'string' }, requestId: { type: 'string' } } } } }
    }
  }
} as const;
