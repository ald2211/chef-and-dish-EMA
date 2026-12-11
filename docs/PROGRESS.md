# Progress

## Phase 0 — foundation

- Started workspace structure for React/Vite and Express; strict TypeScript, ESLint, Prettier, pnpm scripts, and environment example/schema are in place.
- Added API bootstrap with Awilix composition, bounded JSON body parsing, Helmet, allowlisted CORS, Pino request IDs/redaction, safe error envelopes, optional PII-minimized Sentry initialization, OpenAPI 3.1 endpoint, development Swagger UI, and liveness/readiness probes.
- Added web shell with TanStack Router/Query and optional PII-minimized Sentry initialization. No business features or authentication implemented.
- Added optional local MongoDB Compose service, CI workflow, and OpenAPI validation/test commands.
- Added local setup/check instructions and documented that production disables both Swagger UI and the raw OpenAPI endpoint.
- Pending policy decisions: currency, stock locations, customer-billable shortage policy, taxes and invoice numbering, wage model, and MongoDB tier transaction support.
- Verification passed locally: `pnpm lint`, `pnpm typecheck`, `pnpm test` (2 API tests; web has no test files yet and is configured to pass), `pnpm validate:openapi`, and `pnpm build`.
- Local startup follow-up: API and Vite now load the root `.env` from their workspace directories; API validation selects only its declared keys so frontend variables do not fail strict validation. Verified `pnpm dev` starts both apps and API liveness/readiness return `ok` locally.
- GitHub Actions has been configured but not run remotely.
- Next: Phase 1 identity and security. Confirm pending business policies and target Atlas tier before the phases that depend on them.

## Phase 1 — Identity foundation (in progress)

- Added Clerk's React provider and sign-in controls, Express session verification, and `GET /api/v1/me`, which returns only the verified Clerk user ID.
- API Clerk middleware is enabled only when both server keys are configured and validates authorized parties against the CORS origin allowlist. `/me` fails closed with a safe 503 when Clerk is not configured and a 401 for unauthenticated requests.
- Added Clerk key names to `.env.example` and documented the protected endpoint in OpenAPI. No database user records or role assignment are implemented in this slice.
- Verification: API/web lint and typecheck passed; OpenAPI validation passed. Test suite not run.
- Added Mongo-backed identity records with `ADMIN`/`DRIVER` roles and active status. `/me` now resolves the app record and returns the role; unprovisioned or inactive accounts receive a safe 403.
- Initial admin bootstrap is restricted to IDs in `INITIAL_ADMIN_CLERK_USER_IDS`; the ID only creates a missing record and never changes an existing role.
- Updated OpenAPI and `.env.example`. API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Added admin-only `POST /api/v1/drivers` to provision a Clerk user ID as a DRIVER. Request validation is strict; it cannot set roles or reactivate inactive accounts, and existing non-driver roles are preserved and rejected.
- Updated OpenAPI. API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Clerk development configuration remains a local setup step; event assignment and per-event access are implemented in Phase 2.

## Phase 2 â€” Events

- Added admin event creation and driver assignment, plus event list/detail endpoints scoped to the authenticated role and assigned driver IDs.
- Event input is strict and bounded; assignments require an active DRIVER and use `$addToSet` to make repeats safe. OpenAPI covers the event endpoints.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Inventory catalog is implemented in Phase 3.

## Phase 3 â€” Inventory catalog

- Added admin-only item creation and authenticated cursor-paginated item listing. SKUs are normalized to uppercase and uniquely indexed; duplicate SKUs return a safe 409.
- Catalog items store SKU, name, and display unit only. Stock quantities and locations remain deferred until their policy is decided.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Next: add stock balances and movements only after deciding stock locations, quantity precision, and MongoDB transaction support.

## Phase 4 â€” Stock locations

- User chose multiple named stock locations and whole-unit stock quantities. Added admin-only location creation and authenticated cursor-paginated location listing; location codes are normalized and unique.
- Atlas Free clusters are documented as three-node replica sets; MongoDB transactions are supported on replica sets. Actual deployment/connection transaction support still requires verification before production.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Next: implement immutable idempotent stock adjustments and per-item/location state balances in a MongoDB transaction.

## Phase 5 â€” Stock adjustments

- Added admin-only, idempotent stock adjustments with immutable movement records and available/reserved/out-on-event/damaged/missing balances scoped to each item and location.
- Balance updates and movement inserts run in one MongoDB transaction. Negative available stock is rejected atomically; repeated keys replay the original result and mismatched reuse returns 409.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- LOAD trip recording is implemented in Phase 6; UNLOAD remains next.

## Phase 6 â€” LOAD trips

- Added idempotent multi-item LOAD trips. Admins may load any event; drivers may load only events assigned to their verified Clerk identity.
- Each trip atomically transfers available units to out-on-event, updates per-event/item/location outstanding quantities, and writes immutable movement lines. Duplicate items per trip are rejected; insufficient stock aborts the entire trip.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- UNLOAD with outstanding quantity limits is implemented in Phase 7.

## Phase 7 â€” UNLOAD trips

- User chose that returns go to the original load location. Added idempotent multi-item UNLOAD trips, restricted by the same event authorization as LOAD.
- Each line atomically decrements event/location outstanding and out-on-event quantities, increments available, and writes immutable movement history. Concurrent unloads cannot exceed dispatched outstanding quantities.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Next: reconciliation for returned, damaged, and missing event stock before any shortage is finalized.

## Phase 8 — Event stock reconciliation

- Added admin-only, idempotent event reconciliation. Each outstanding item/location must be fully allocated to damaged or confirmed missing; empty events can be explicitly finalized.
- Reconciliation atomically closes outstanding quantities, updates damaged/missing balances, stores the reconciliation record, and writes immutable movement history. A transactional event state gate prevents new LOAD trips after finalization; UNLOAD and reconciliation remain transactionally serialized.
- Missing quantities are recorded as confirmed missing only; customer billing or internal loss classification remains for the billing/policy phase.
- Updated the OpenAPI contract. API typecheck and OpenAPI validation passed; lint initially found two unused imports, now removed. Tests were not run.
- Next: continue the next planned business phase after reconciliation.

## Phase 9 — Customers and invoices

- Added admin-only customer creation and cursor-paginated listing with bounded name, billing email, phone, and address fields. Customer data is not included in request logs (`131a9c4`).
- User chose INR, one invoice-wide tax rate, and yearly invoice numbers in `INV-YYYY-000001` format. Confirmed missing stock may be charged by an explicit admin decision per event.
- Added admin-only invoice drafts with immutable line/amount snapshots, integer paise calculations, line discounts, and invoice-wide tax. Shortage lines must match an event’s confirmed missing quantity and can be issued only once for each item/location/event source.
- Issuance assigns a yearly sequence inside a MongoDB transaction, stores the issuing actor and timestamp, and requires an idempotency key. Issued invoice contents are immutable.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- Next: record payments against issued invoices.

## Phase 10 — Invoice payments

- Added admin-only payment recording and cursor-paginated payment history. Each record stores its amount in paise, normalized method, optional reference, actor, and idempotency key.
- Payment records and the invoice paid balance update atomically. Payments are limited to issued invoices; conditional balance updates prevent concurrent overpayment. Invoice responses report paid, due, and payment status.
- API typecheck, lint, and OpenAPI validation passed; tests were not run.
- User chose manually recorded per-event earnings, INR, and explicit deduction approval (`docs/decisions/0002-worker-ledger-policy.md`).
- Next: implement the workforce earnings ledger.

## Phase 11 — Workforce earnings ledger

- Added admin-only worker records and paginated worker ledger history. Workers are managed records without sign-in accounts.
- Earnings are manually entered per event in INR paise. Additions, advances, worker payments, and pending deductions are ledger entries; deductions require an explicit approval or rejection entry.
- Balance totals are updated with immutable ledger entries in MongoDB transactions. Advances, payments, and approved deductions cannot exceed the current payable balance; all writes require idempotency keys.
- Added worker and ledger OpenAPI contracts and indexes for idempotency and single deduction decisions. API typecheck, lint, OpenAPI validation, and diff whitespace checks passed; tests were not run.

## Phase 12 — Reporting and audit views

- Added an admin operations overview with event count, current stock totals, issued invoice/paid/due totals, and worker payable totals.
- Added an event audit endpoint with independent bounded cursors for stock trips, stock movements, invoices, payments, and workforce ledger entries, plus reconciliation details.
- Reports use existing modules' application repositories and bounded aggregate/page queries. Added indexes for event-based report lookups; report values retain explicit INR where monetary.
- API typecheck, lint, OpenAPI validation, and diff whitespace checks passed; tests were not run.
- Next: add user-facing web flows for the implemented admin and driver operations.

## Phase 13 — Web operations (first slice)

- Replaced the placeholder page with a Clerk-backed role gate using the server-resolved `/me` identity. Added an admin overview with event creation, driver assignment, and paginated event audit sections for stock, billing, payments, reconciliation, and workforce activity.
- Added a driver trip form for assigned events with multiple item lines, LOAD/UNLOAD selection, original-load-location return guidance, and an idempotency key retained for retries. API responses are validated with Zod and successful writes invalidate or refresh relevant TanStack Query data.
- Added responsive workspace styling without new dependencies. The API remains authoritative for role and event authorization.
- Added the next admin slice for idempotent stock adjustments and event reconciliation. Reconciliation reads authoritative per-event outstanding item/location quantities from a new admin-only API endpoint and lets admins allocate each quantity to damaged or confirmed missing; the transactional write still validates the allocation against current stock.
- Updated OpenAPI for the outstanding stock endpoint. API and web typechecks/lint passed; OpenAPI validation passed; web production build completed with dependency-comment and large-chunk warnings. Tests were not run.
- Added customer creation and an admin invoice register with bounded pagination. Admins can create INR drafts with line discounts/tax, optionally add confirmed missing-stock charges for a selected event, issue yearly-numbered invoices, and record idempotent partial or full payments with payment history.
- Added a bounded admin invoice-list endpoint and documented its request and response in OpenAPI. Customer, invoice, issue, and payment writes use the existing API authorization and monetary validation rules.
- Added workforce screens for worker records, manually entered event earnings, additions, advances, worker payments, and proposed deductions. Ledger history is cursor-paginated; pending deductions require an explicit approve/reject choice and reason, and actions remain idempotent.
- Added role-aware workspace navigation for overview, inventory, billing, workforce, and driver trips so admin screens are separated instead of stacked into one long page. Kept navigation available as a horizontal scroll row on narrow screens and added responsive layouts for worker summaries and ledger decisions.
- Fixed event driver assignment usability: admins can invite new drivers by name/email or search existing Clerk accounts, then search/select registered drivers per event. Driver identity details are kept on the app user record; an invited user is provisioned as DRIVER after accepting and signing in with the invited, verified email. Assigning by arbitrary typed Clerk ID is removed.
- Added admin-only driver invitation/search/list contracts and bounded results. API/web typecheck and lint plus OpenAPI validation passed; tests were not run.
- Added a dedicated Drivers admin page with active roster, invite creation, existing Clerk account approval, pending invitations, and invitation revocation. Workers remain operational payroll records without Clerk login accounts.
- Added a User access admin page to change app roles (`ADMIN`/`DRIVER`) and block or restore access. The API protects the acting admin, prevents removal of the last active admin, and serializes access changes in a MongoDB transaction. API/web typecheck and lint plus OpenAPI validation passed; tests were not run.
- Inventory catalog creation is not yet exposed in the web app: admin APIs can create items and locations, but the UI has no forms for either. Inventory currently shows one selected item's available quantity; it does not provide a full balance table or use the location/item movement-history endpoint.
- Other baseline gaps found by comparing requirements, API routes, and screens: reserved-stock operations are absent; issued-invoice credit notes/adjustments are absent; role/access changes lack durable audit records; critical authenticated browser/API journeys remain untested.
- Added baseline Cloudflare Pages response headers and deployment documentation for static build output, environment variables, Node API hosting, health checks, CSP, MongoDB transactions, and release checks. API port selection now honors the managed host's `PORT` when `API_PORT` is not set.
- Deployment remains unconfigured pending a production API host, Clerk domain, and production API origin. CSP must be finalized and checked against those actual origins before launch.

## Phase 14 — Local verification baseline

- Added unit coverage for event reconciliation: exact per-item/location allocation, incomplete and mismatched quantities, movement records, idempotent replay, and changed requests reusing a key.
- Verification: workspace `pnpm test` passed (3 API test files, 5 tests; no web test files). API typecheck, lint, and diff whitespace checks passed.
- Authenticated end-to-end tests remain unrun. The web has no browser test harness, the API has no HTTP integration harness, and the local Docker daemon is unavailable. A root `.env` contains credentials, but the database target cannot be confirmed as an isolated test database; no write journey was run against it.
- Next: start the remaining non-deployment application phases below. Isolated API/browser journey testing is included as Phase 20; production deployment remains deferred.

## Remaining application plan (deployment deferred)

These tasks were checked against the business invariants, current API routes, and current web screens. Implement them one phase at a time; do not treat API-only support as a completed user workflow.

Immediate next slice: continue Phase 20 with isolated API persistence and browser workflow verification.

### Phase 15 — Admin inventory catalog UI (complete)

- [x] Add an admin form to create inventory items (SKU, name, unit) and a paginated catalog list.
- [x] Add an admin form to create stock locations (code, name) and a paginated location list.
- [x] Show duplicate/validation errors and refresh stock adjustment and driver trip selectors after catalog changes.
- Backend create/list APIs already exist; this phase is web work.
- Web typecheck and lint passed; API lint/typecheck and OpenAPI validation are unaffected by this web-only change. Tests were not run.

### Phase 16 — Reserved-stock workflow (complete)

- [x] User chose reserve-before-LOAD: admins reserve whole-unit event quantities at a named location; LOAD consumes the event reservation; admins release unused quantity to available stock.
- [x] Added admin-only, idempotent reserve/release operations and bounded event reservation listing. Balance, event reservation, and immutable movement writes run in one MongoDB transaction.
- [x] LOAD now requires an event reservation and moves reserved units to out-on-event; reconciliation cannot finalize while unused reservations remain.
- [x] Added the admin reserve/release workflow and the driver LOAD guidance. OpenAPI documents the new endpoints and stock bucket deltas.
- API/web typecheck, lint, OpenAPI validation, and `git diff --check` passed; tests were not run.

### Phase 17 — Inventory balances and movement history UI (complete)

- [x] Show a per-location item table with available, reserved, out-on-event, damaged, and missing quantities.
- [x] Add item/location filters and bounded pagination; balance filtering by item is supported server-side.
- [x] Use the admin movement-history endpoint to show adjustments, reserves/releases, LOAD/UNLOAD, and reconciliation movements with readable item/location names, reasons, actor IDs, and timestamps.
- Stock and driver trip mutations invalidate the relevant balance and movement queries. API/web typecheck, lint, OpenAPI validation, and `git diff --check` passed; tests were not run.
- Follow-up from user-flow review: successful adjustments and reservations clear their quantity/reason fields to prevent an accidental second stock movement; available quantity now shows the catalog item's unit.

### Phase 18 — Issued-invoice corrections (complete)

- [x] Allow admins to edit a draft invoice before issuing it, with server-side status checks, optimistic conflict detection, and recalculation of totals.
- [x] Add authorized, idempotent credit notes for issued invoices without changing issued invoice lines or totals.
- [x] User chose to limit credits to the current unpaid due. Credit notes require a reason, receive yearly `CN-YYYY-000001` numbers, and reduce due without changing recorded payments.
- [x] Add admin UI and bounded credit-note history plus OpenAPI contracts. The credit note, number, and credited balance update atomically.
- API/web typecheck, lint, OpenAPI validation, and `git diff --check` passed; tests were not run. Policy documented in `docs/decisions/0004-invoice-corrections.md`.

### Phase 19 — Identity access audit

- [x] Persist actor, target, previous/new role, previous/new access status, reason, and timestamp atomically with actual role or access-status changes.
- [x] Expose the latest 100 records in an admin-only audit view. Each change requires a reason; no audit delete endpoint or automatic expiry is configured.
- [x] Access rule: only active application admins can list history. It contains Clerk user IDs and the recorded reason. Records are retained until an authorized operational retention policy is established; production retention review remains deferred.
- Verification: API/web typecheck, API/web lint, OpenAPI validation, and `git diff --check` passed. Tests not run.

### Phase 20 — Critical workflow verification

- [ ] Set up an isolated MongoDB replica-set test database and Clerk test identities; do not use the developer's or production database for write tests. The configured local MongoDB was checked and is standalone (`hello` returned no replica-set name); no database write tests were run against it. An E2E launcher now refuses to run unless pointed at the dedicated Atlas database `chef-and-dish-e2e` with Clerk development keys.
- [ ] Add API tests for authentication/authorization failures, invitation acceptance/provisioning, role changes and last-admin protection, stock idempotency/concurrency, invoice issue/payment limits, and worker ledger double-payment/deduction decisions. Added database-free application tests for self-access protection, reserve/load/return stock flow and idempotent retries, invoice issue/payment idempotency, and worker ledger idempotency; route authorization, invitation, database concurrency, payment limits, and deduction decisions remain uncovered.
- [ ] Add browser journeys for catalog setup, event assignment, driver LOAD/UNLOAD, reconciliation, invoicing/payment, and worker ledger approval.
- The first Playwright journey is scaffolded for admin catalog/stock setup, event creation, driver provisioning/assignment, reservation, driver LOAD/UNLOAD, reconciliation, and final balance assertions. The local `.env.e2e` values and Clerk test users still need to be configured before running it. It retains records only in the isolated E2E database.
- [x] Existing CI workflow runs `pnpm test`; newly added API tests are included in that command.
- Verification: workspace typecheck, lint, and tests passed (7 API files, 10 tests; web has no unit tests); E2E typecheck/lint and Playwright test discovery passed. Chromium is installed. The browser journey was not run because `.env.e2e` and its dedicated Atlas/Clerk test setup are not configured; no database writes were made.

### Event management slice (complete)

- [x] Add a dedicated admin Events workspace with searchable, filterable and paginated event cards; responsive add/edit and delete confirmation modals; manually selected Upcoming, Active and Closed status; searchable driver assignment.
- [x] Add event management API operations, safe search and status filtering, OpenAPI definitions, and legacy records defaulting to Upcoming. Closed events reject new reservations, loads and driver assignments while allowing returns and reservation releases.
- [x] Protect stock, invoice and worker ledger history from deletion: events with operational records return `EVENT_HAS_OPERATIONAL_HISTORY`.
- [x] Verify API/web typecheck, lint, all API tests (8 files, 12 tests), OpenAPI validation and `git diff --check`. Database-backed UI verification is not available in this slice.

### Stock management slice (complete)

- [x] Add a dedicated Stock Management page with Update Stock and Add Item tabs, searchable item list, opening quantities, and an item detail view with location balances and paginated immutable movement history.
- [x] Show total tracked, current, available, damaged, and missing quantities across locations. Stock changes show signed quantities and preserve item, actor, reason, and time in the movement ledger.
- [x] Enforce whole-unit stock changes, nonnegative available quantities, unique SKUs, and a 10,000 tracked-unit maximum per item at each location with an atomic database condition. The ceiling is location-scoped to match location-based stock balances.
- [x] Verify API/web typecheck, lint, all API tests (8 files, 12 tests), OpenAPI validation, and `git diff --check`. No database-backed stock-limit test was run because the isolated Atlas/Clerk E2E configuration is not available.

### Driver event stock workflow (complete)

- [x] Drivers can view their assigned event's reserved and outstanding quantities by location; the item picker filters to quantities they can act on, and server-side stock checks remain authoritative.
- [x] UNLOAD trips record intact returns, damaged units, and driver-reported missing units separately. Damaged units move to the damaged bucket; reported missing remains outstanding until an admin confirms it during reconciliation.
- [x] Drivers see recent event trips and per-item loaded, returned, damaged, and reported-missing totals. Admin event audit shows item details, actor, quantities, correction reason, and timestamp.
- [x] Corrections append an immutable replacement trip and compensating stock movements, and are limited to the latest trip before reconciliation. Drivers can correct only their own trip; admin access is audited.
- [x] API contract updated. API/web typecheck and lint, API tests (8 files, 14 tests), OpenAPI validation, and `git diff --check` passed. No database-backed transaction test was run; Atlas E2E credentials are not configured.
- Next: verify the complete driver/admin journey in the isolated Atlas/Clerk E2E setup once its local test credentials are configured.

### Driver workspace UI refinement (complete)

- [x] Reworked the driver trip form into a clear load/unload workspace with responsive item rows, event stock guidance, correction messaging, and visible query errors.
- [x] Replaced the dense totals table and generic audit entries with responsive per-item total cards and readable trip history cards that show quantities, damage/missing tags, correction reasons, and timestamps.
- [x] Verified web typecheck, lint, and production build. Build emits existing dependency annotation and large-bundle warnings; build succeeds. No authenticated browser session was available for a live visual walkthrough.

### Event-centered operations navigation (complete)

- [x] Admin event cards now open an event details view with status, schedule, assigned drivers, stock trip history, and a dedicated Stock operations tab for reservations and reconciliation.
- [x] Driver landing page lists assigned events; opening one brings the driver to that event's stock operations and trip history. Closed events allow return workflows while disabling new loads in the UI.
- [x] Web typecheck, lint, and production build passed. Authenticated browser walkthrough remains unavailable; database-backed behavior is unchanged.

### Driver missing report closeout (complete)

- [x] Admin event stock reconciliation now reads the driver's reported missing quantities and pre-fills them as proposed missing allocations for each item/location.
- [x] Admin sees the driver-reported count beside the outstanding amount, can change the proposed missing count, and must review the reports before finalizing. Driver reports remain distinct from confirmed missing stock until admin finalization.
- [x] Web typecheck and lint passed. No database changes; production build was previously run for the event details UI and the latest changes are web-only.

### Stock location management (complete)

- [x] Move location creation into the dedicated Stock Management workspace under a second-level Locations tab; Stock management remains the first tab, with Update stock and Add item actions inside it.
- [x] Add a searchable-ready location directory and inline edit flow for location code and name. Location identity stays stable so balances, reservations, and history retain their links.
- [x] Verify API/web typecheck, lint, API tests (8 files, 14 tests), OpenAPI validation, web production build, and `git diff --check`. No database-backed location edit test was run.

### Event inventory UI cleanup (complete)

- [x] Removed the duplicate `INVENTORY CONTROL` stock-adjustment form from the event inventory and reconciliation page. Manual stock changes now have one entry point under Stock Management → Update stock.
- [x] Removed item creation from event operations; item creation and catalog management now live in Stock Management → Add item. Event operations retains a read-only item list for reservations and reconciliation.
- [x] Kept event reservations, reconciliation, stock balance lookup, and immutable movement history available in event operations.
- [x] Verify web typecheck, lint, and production build. Build succeeds with existing dependency annotation and large-bundle warnings.

### Event stock workflow simplification (complete)

- [x] Move event stock work into the selected event details page with separate Overview, Driver activity, and Reconciliation tabs. Remove the separate Event stock & reconciliation navigation entry and admin reservation/planning form.
- [x] Add an event item summary for loaded, returned, damaged, driver-reported missing, admin-confirmed missing, and still-outstanding quantities.
- [x] Change LOAD to atomically consume available stock directly. Drivers see available quantities; the server remains authoritative. Existing unused reservations release automatically during reconciliation.
- [x] Verify API/web typecheck, API tests (8 files, 15 tests), API/web lint, OpenAPI validation, web production build, and `git diff --check`. Build has existing dependency annotation and large-bundle warnings.
- E2E journey updated and its TypeScript check passed; it exercises direct LOAD from available stock, event detail tabs, reconciliation, and final stock totals. Browser journey/discovery was not run because `.env.e2e` is not configured with the dedicated Atlas and Clerk development credentials; no database writes were made.
- Existing reservation API/data are retained for compatibility. Unused quantities are released and logged automatically when an event is reconciled; the earlier reservation-first decision is marked superseded in `docs/decisions/0003-event-stock-reservations.md`.

### Event status lifecycle (complete)

- [x] Add event detail actions for Upcoming → Active and Active → Closed, with close confirmation. Closing requires finalized stock reconciliation.
- [x] Drivers can record loads, returns, and trip corrections only while an event is Active. Upcoming and Closed event details stay read-only; the API enforces the same rule.
- [x] Enforce valid event status transitions in the API and document them in OpenAPI. Added tests for activation, closeout requirement, successful close, and invalid transition.
- [x] Verify API/web typecheck, lint, API tests (9 files, 19 tests), OpenAPI validation, web build, and E2E journey TypeScript check. Browser E2E remains unavailable without the dedicated `.env.e2e` Atlas/Clerk setup; build has existing dependency annotation and bundle-size warnings.

### Deferred separately

- Production hosting, production Clerk domain/settings, CSP finalization against production origins, backups/restore exercises, production alerts, and release/deploy procedures remain in `docs/DEPLOYMENT.md` and are intentionally deferred.

## Event closeout follow-up (2026-11-22)

- Reconciliation surfaces driver-reported damaged units separately from admin-approved damage.
- Outstanding allocation fields suggest driver-reported damaged and missing counts, show a live per-line remaining count, and block finalization until each line's damaged and missing quantities equal outstanding stock.
- The Close event action is clearly gated on finalized reconciliation, with a message in the event header and an explanation when event closeout status cannot be verified.
- Verification: web typecheck, web lint, web production build, `git diff --check`, and the full test suite passed (19 API tests; web has no test files). Build reports the existing large-bundle warning and a Zod comment annotation warning.

## Admin approval for driver-reported damage (2026-11-22)

- Driver UNLOAD damage is now a pending report: intact returns increase available stock, while reported-damaged units remain outstanding until admin reconciliation. Per-event pending damaged/missing counters prevent repeated reports from claiming the same outstanding units.
- Reconciliation pre-fills driver damage/missing reports as review suggestions. Admin finalization moves approved damaged and missing quantities from out-on-event into their respective stock states; reports alone do not update those balances.
- Corrections reverse/reapply pending reports without changing damaged stock. Legacy trips retain their prior approved-damage reversal behavior.
- Existing trip and balance data is not rewritten. New unloads are marked pending; legacy unloads without that marker are treated as already approved to preserve their existing balance accounting and correction behavior.
- Verification: API/web typecheck and lint, all 19 API tests, web production build, OpenAPI validation, and `git diff --check` passed. Build reports the existing large-bundle and dependency-comment warnings; web currently has no test files.

## Event workforce and printable invoices (2026-11-23)

- Event details can now record event-linked earnings, additions, advances, worker payments, and proposed deductions. Event history can be filtered by worker and transaction kind.
- Workforce offers All, Pending payable, and Settled worker filters. Pending payable remains the ledger total of earnings and additions less advances, payments, and approved deductions.
- Invoice register supports server-side customer, event, and balance filters (pending, settled, and drafts); the OpenAPI query contract is updated.
- Added a print-ready A4 invoice sheet for issued invoices, including customer/event details, itemized totals, tax, recorded payments, credits, and balance due. The browser print dialog can save it as PDF.
- Event-linked payments remain entries in the worker-wide ledger; recording them from an event page adds event attribution without splitting or recalculating the worker's payable balance.
- Verification: API and web typecheck, API and web lint, OpenAPI validation, and `git diff --check` passed. No tests run.

## Event detail driver and invoice access (2026-11-23)

- Added a Drivers tab in event details to search available driver accounts, assign one, and review current assignments. Closed events remain read-only; successful assignments update the open event immediately.
- Added an Invoices tab listing invoices linked to that event, with print/save-PDF for issued invoices and a clear status for drafts.
- Reuses existing assignment API and invoice print layout. Verification: web typecheck, lint, and `git diff --check` passed. No tests run.

## Warehouse selection for unload trips (2026-11-26)

- Drivers select a return warehouse for each unload trip. The selector defaults to the original load warehouse, and trip history shows both warehouses.
- Intact returns reduce outstanding stock at the original warehouse and add available stock at the selected warehouse in the same transaction. Corrections reverse and reapply both balances. Damage and missing reports remain subject to admin reconciliation.
- OpenAPI documents the optional return warehouse field. Older requests and trips use the original warehouse by default, so no data migration is required.
- Added application tests for cross-warehouse returns, corrections, idempotency, and invalid destinations. Extended the Playwright journey to verify concurrent submission and both warehouse balances. Browser execution requires the isolated Atlas and Clerk settings in `.env.e2e`, which is absent in this workspace.
- Verification passed for workspace typecheck, lint, and build, 20 API source tests, OpenAPI validation, and Playwright TypeScript and lint checks. The build reports the existing dependency annotation and bundle size warnings.

## Shared driver trip activity (2026-11-26)

- Assigned drivers share the event's trip history and stock totals. Open active event screens refresh trips, outstanding quantities, and the selected load warehouse's availability every 15 seconds.
- Driver history and admin activity show the recorded actor's display name. The API resolves names in one lookup per activity page and retains older trips when a name is unavailable. Existing event access and correction permissions still apply. No data migration is required.
- Workspace typecheck, lint, 22 API source tests, and OpenAPI validation passed. The Playwright journey supports an optional second Clerk driver in `CLERK_TEST_SECOND_DRIVER_EMAIL` to verify automatic updates across accounts. Browser execution requires the isolated Atlas and Clerk configuration in `.env.e2e`.

## Workspace access notice (2026-11-26)

- Signed-in users see a branded notice while their access is checked. Users who need access see “Your account is under verification” with administrator guidance, a retry action, and a sign-out action.
- The web client uses the existing API error code to distinguish denied access from a failed check. Identity cache entries are scoped to the sign-in session. No API contract or data migration is needed.
- Web typecheck, lint, two API client tests, workspace build, and Playwright TypeScript and lint checks passed. The browser retry scenario requires the isolated Atlas and Clerk configuration in `.env.e2e`.

## Event payroll ledger parity (2026-11-26)

- Workers & earnings reuses the main Payroll Ledger for worker creation, balance filters, transactions, and deduction decisions. The open event is applied automatically to new transactions.
- The selected worker’s ledger in event details shows entries for that event, including decisions linked to its deductions. Worker balances still span all events, and the event-wide history keeps its worker and transaction filters.
- All six worker balance cards are visible when the tab opens and show amounts after a worker is selected.
- No API or data migration is required. Web typecheck, lint, two web tests, the workforce API test, and Playwright TypeScript and lint checks passed. The event payroll browser journey requires the isolated Atlas and Clerk settings in `.env.e2e`.

## Direct invoice PDF download (2026-11-26)

- Issued invoices have separate Print and Save to PDF actions in Billing and Event Details. Both use the same invoice details and amounts. The selected invoice is the only sheet sent to the browser print dialog.
- The browser generates an A4 PDF locally using canvas-rendered pages and downloads it under the invoice number. PDFs contain images of the pages so names and currency symbols use the browser’s font rendering. No API or migration is required.
- The PDF test checks invoice lines, totals, pagination, and PDF offsets. Chromium downloaded a one-page invoice in desktop mode and a seven-page invoice with mobile emulation. Physical-phone verification remains pending.

## Temporary Cloudflare Pages frontend preview (2026-11-26)

- The preview build uses the existing Clerk development configuration and skips API calls until the API is connected. Removed an unsupported modal prop and declared the existing Lucide import in the web manifest and lockfile so Pages can build from GitHub. No API contract or data migration is required.
- A fresh frozen-lockfile install and web build passed, including typecheck. Web lint, three unit tests, and a Chromium smoke check with the Clerk fixture passed. The last full layout suite run failed before this slice. Next, publish the build on Cloudflare Pages and verify the hosted page.

## Responsive admin sidebar (2026-11-27)

- The admin sidebar stays pinned to the viewport on desktop, scrolls its links independently, and collapses to an icon rail. Below 1024px, a sticky menu button opens a scrollable drawer with touch controls and keyboard dismissal.
- The desktop rail and mobile drawer animate in both directions over 220ms. The drawer keeps focus inside until it finishes closing. Reduced-motion users get instant changes.
- No API contract or data migration is required. Web typecheck, lint, production build, three unit tests, and six targeted Chromium layout tests passed. The browser checks cover motion in both directions and responsive behavior at five viewport widths. The build reports the existing dependency annotation and bundle size warnings.

## Single stock warehouse and dummy-data reset (2026-11-29)

- Reset the configured MongoDB application data with explicit approval. Verified that stock, events, billing, customers, and workforce collections were empty, all five application users were preserved, and `WH-ARK` was the sole warehouse.
- Removed warehouse management endpoints and the warehouse forms, filters, and selectors. The API resolves `WH-ARK` for new stock operations, and location IDs remain on internal records for stock transactions and audit history. Older requests can specify the ID of `WH-ARK` during the transition.
- A fresh database provisions the fixed warehouse on first use. An existing database with other warehouses requires an explicit stock cutover before this version is deployed.
- `pnpm check`, `pnpm validate:openapi`, `pnpm build`, and two targeted Chromium tests passed. The full browser journey requires isolated Atlas and Clerk settings in `.env.e2e`. The web build reports the existing dependency annotation and bundle-size warnings.

## Automatic inventory SKUs (2026-11-29)

- Add item accepts a name, free-text unit, and optional opening quantity. The API generates an immutable SKU from the item ID and retries against the existing unique index if an older SKU collides.
- Existing item IDs and SKUs require no migration. OpenAPI documents the simplified creation request. Added coverage for duplicate names, collision retries, and creating “8 feet counter” with the custom unit “feets”.
- `pnpm check`, `pnpm validate:openapi`, `pnpm build`, and three targeted Chromium tests passed. The full browser journey requires isolated Atlas and Clerk credentials.

## Event allocations and shared driver checklist (2026-11-29)

- Admins allocate stock or release unused quantities from an event's Stock allocation tab. Assigned drivers share the checklist, enter full or partial loads, and see items marked done after the saved quantities meet the allocation.
- The load transaction consumes event reservations and records progress, stock balances, and movement history together. Corrections preserve historical stock sources and update the shared counts for reservation-backed trips. Existing records require no migration.
- Driver unloads collect returned and reported-missing quantities. Admin reconciliation still confirms shortages and records damage. OpenAPI documents the checklist response and allocation limit.
- `pnpm check`, `pnpm validate:openapi`, `pnpm build`, and eight targeted Chromium tests passed. Browser checks covered the stock allocation form on desktop and mobile, checklist loads and unloads, and retries. The full two-driver browser journey requires the isolated Atlas and Clerk settings in `.env.e2e`.

## Event closeout and returned stock (2026-11-29)

- Events and driver unloads show units still to return, reported missing, and held returns separately. Reconciliation uses the event's stored report counts and only exposes damage inputs for older pending damage reports.
- New unloads record intact returns immediately and hold them until the admin closes the reconciled event. Close and stock release commit together with an immutable movement per item. Retries and concurrent close attempts release each return once.
- Prior unloads retain their recorded stock treatment. Existing records require no migration. OpenAPI documents the progress fields and closeout behavior.
- `pnpm check`, OpenAPI validation, the production build, and four targeted Chromium tests passed. The tests cover missing reports, hidden damage fields, corrections to held returns, and release on close without double credit. The full browser journey requires isolated Atlas and Clerk settings.

## MongoDB startup recovery (2026-11-29)

- MongoDB connection failures are retried with backoff. Data endpoints return `503 DATABASE_UNAVAILABLE` while the connection is unavailable. Liveness and readiness remain accessible.
- Verified the local API returned a 503 during startup, then readiness returned 200 after reconnection. A read-only lookup against the configured Atlas `identityusers` collection succeeded. No migration required.
- `pnpm check` and `pnpm validate:openapi` passed. The readiness regression test covers liveness, a fast database-unavailable response, and normal authentication after recovery.

## Stock management display (2026-11-29)

- Stock Management shows confirmed missing quantities in the item list and details. Removed damage totals and columns from both views. Item selection shows names and sends the item ID.
- The display uses existing stock responses. Historical movements and stock accounting require no API change or migration.
- Web typecheck, lint, unit tests, and two targeted Chromium tests passed. The stock check covers a nonzero missing count, name-only options, and mobile layout.

## Restore missing event stock (2026-11-30)

- Admins can select an item, event, recovered quantity, and reason in Update stock. Eligible quantities come from finalized reconciliation minus prior restores for that item and event.
- A restoration moves units from Missing to Available and records the event name, reason, quantity, and admin in immutable stock history. The balance and movement commit together with idempotency protection. Reconciliations and invoices retain their original records.
- OpenAPI covers the new restoration and source-list endpoints. Existing records require no migration. The stock models declare indexes for event recovery lookups.
- Workspace lint, typecheck, unit tests, build, and OpenAPI validation passed. Two Chromium tests covered regular adjustments and mobile restoration with event history. An isolated MongoDB replica-set check verified source pagination, concurrent restores, idempotency, balances, and stored event names.

## Invoice draft event items and total discount (2026-11-30)

- Admins can load dispatched items into a draft for the selected event. Each item gets its catalog name and total loaded quantity across all drivers, including load corrections. Rates are entered manually, and confirmed shortage charges remain a separate option.
- Drafts use a single INR discount before tax. The print and PDF totals show the combined discount. Editing an older draft carries its existing discount amount into the new field. Issued invoice records retain their stored amounts.
- OpenAPI documents the loaded-item endpoint and invoice discount. Existing invoice records require no migration. The movement model declares an index for event load lookups.
- Workspace lint, typecheck, tests, build, and OpenAPI validation passed. Chromium verified import, discount validation, save and reopen across responsive widths. An isolated MongoDB check verified load corrections, pagination, and discount persistence.

## Invoice line prices (2026-12-01)

- The invoice draft takes one price in INR for the full quantity on each line. Changing the quantity does not change that price. The invoice register, print view, and PDF show the quantity and line amount.
- The draft API accepts a full-line price in paise and retains support for legacy unit-rate requests. Old drafts open with their existing line amounts. Issued invoice totals retain their original values, and existing records require no migration.
- Workspace lint, typecheck, tests, build, and OpenAPI validation passed. Chromium verified that quantity changes leave the total unchanged and that the price survives reopening. An isolated MongoDB check verified draft saves, updates, and legacy pricing compatibility.

## Missing item names on invoices (2026-12-01)

- Event audit resolves reconciliation item names from the inventory catalog in one lookup. The invoice picker and shortage-charge lines show the catalog name followed by “(missing)”. Reopening and saving a draft updates the old ID-based label. Issued invoices retain their saved descriptions.
- OpenAPI documents the item name on audit responses. No data migration is required. Lint, typecheck, tests, and OpenAPI validation passed. Chromium verified the named picker, mobile layout, and saved invoice description.

## Invoice discount mode (2026-12-01)

- The draft totals offer Amount (₹) and Percentage (%) modes. Percentage discounts apply to the subtotal before tax, round to the nearest paise, and display the calculated amount in the preview.
- Drafts reopen in their saved mode. Existing fixed discounts retain their amounts. OpenAPI documents the two mutually exclusive inputs. No migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Chromium verified switching modes, validation, and reopening a percentage draft on responsive layouts. An isolated MongoDB check verified rate persistence, recalculation, and switching to a fixed amount.

## Share issued invoices on WhatsApp (2026-12-01)

- Issued invoices in Billing and event details offer Share on WhatsApp. The dialog uses the saved customer phone when available, displays the country code, and lets the admin confirm or edit the recipient number for that share.
- The browser generates the invoice PDF locally. Admins can choose WhatsApp in a supported device share menu or open the customer’s chat and attach the downloaded PDF. The admin sends the message in WhatsApp. No API changes or migration are required.
- Chromium verified the action appears after issue, phone validation, responsive layout, PDF download and chat link, and file handoff to a simulated device share menu.

## Customer phone country codes (2026-12-01)

- Add customer defaults to India (+91) and offers a searchable country calling code picker. Search supports country names, common abbreviations, and calling codes.
- The optional phone field saves new numbers in international format using the pinned libphonenumber-js package. The existing WhatsApp action uses the saved number. No API schema or data migration is required.
- Web lint, typecheck, and tests passed. Chromium verified search, keyboard focus, rejecting mismatched codes, saving international numbers, responsive layout, and the existing WhatsApp flow.

## Share event stock allocations (2026-12-01)

- Event Details → Stock allocation offers Share on WhatsApp. The message starts with the event name in bold and its date in India time, followed by each item with its total allocated quantity. The admin chooses the recipient in WhatsApp.
- The share option appears when the checklist contains items and all pages are loaded. No API changes or migration are required.
- Chromium verified allocation and release updates, full checklist pagination, mobile layout, and the prefilled WhatsApp link using a test fixture.

## Remove a driver from an upcoming event (2026-12-01)

- Admins can remove an assigned driver from Event Details → Drivers after confirming the driver will lose event access. Other assigned drivers retain access.
- The admin-only endpoint checks Upcoming status in the same MongoDB update that removes the assignment. It supports older events whose status is absent and safe retries while the event is Upcoming. Successful requests produce a structured log with the actor, event, driver, and request IDs.
- OpenAPI documents the endpoint. No data migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. An isolated MongoDB check covered legacy records, retries, access revocation, and 16 concurrent removal and activation attempts.
- Chromium verified cancellation, removal, refreshed assignments, and the absence of removal controls on active events at widths from 360px to 1440px. The Windows OneDrive checkout required a temporary copy of the test file for Playwright discovery.

## Require a driver before event activation (2026-12-01)

- Event Details enables Make active after the first driver is assigned and disables it again if the last assignment is removed.
- The activation write checks that the event still has at least one assigned driver. Direct creation as Active returns the same `EVENT_DRIVER_REQUIRED` conflict. OpenAPI documents both responses. Existing Active events can still be edited or closed, and no migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. An isolated MongoDB check covered older records without assignments, activation with one remaining driver, and 20 attempts to activate an event while removing its last driver.
- Ten Chromium checks passed across five viewport widths, covering both driver removal and the activation requirement before assignment, after assignment, and after removal of the last driver.

## Retire Workforce Ledger (2026-12-01)

- Removed the Workforce Ledger navigation, the Workers & earnings event tab, payroll totals and activity from reports, and the worker and deduction endpoints. Removed the associated OpenAPI schemas and the payroll browser journey.
- Historical worker and payroll records remain in MongoDB. A read-only lookup protects events linked to those records from deletion. No data migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Isolated MongoDB verified the history lookup and confirmed that a read leaves a missing collection absent.
- Chromium passed 18 of 24 selected checks, including event activity and driver workflows. Five stock-table checks and one dashboard loading check failed on existing selectors. Both failure types reproduced on the previous revision.

## Clarify event reconciliation stock status (2026-12-01)

- A read-only check found 105 units reserved for Event Four and no recorded load, return, or reconciliation. Reservations hold stock for a later driver load.
- Reconciliation waits for a fresh outstanding-stock response when opened, shows the quantity still to return, and explains why an event with allocations but no recorded trips has an empty reconciliation. Finalization stays disabled during stock refresh. Existing stock rules and API contracts apply without a migration.
- Web lint, typecheck, and unit tests passed, along with 12 stock workflow and reconciliation API tests and five Chromium checks for allocation, loads, returns, and reconciliation.

## Require a completed unload before reconciliation (2026-12-01)

- Event Four was finalized under the earlier rules with no trips. That finalization released its 105 reserved units. The existing reconciliation record was inspected read-only.
- Finalization checks for a recorded unload and blocks while any dispatched units are still due back. A driver can record shortages in an unload for admin review. Rejected attempts roll back without releasing reservations or locking stock movement.
- The Reconciliation tab uses the outstanding-stock response to guide admins and block approval until both conditions are met. OpenAPI documents the unload indicator and conflict responses. No migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Five Chromium scenarios covered stock operations and the new gating. A local MongoDB replica set verified rollback, shortage approval, idempotency, and a concurrent unload and reconciliation.

## First sign-in verification and User Management (2026-12-01)

- A verified Clerk session registers a new app account on first sign-in with no role and pending administrator verification. Invited driver accounts follow the same review. The explicit initial-admin bootstrap still handles the configured administrator IDs.
- User Management shows previously signed-in Clerk profiles and their application access state with search and pagination. Historical sign-ins without a local record appear pending, and admin review creates the record when needed. The directory assumes the configured Clerk instance is dedicated to this application. [Clerk user-list API](https://clerk.com/docs/reference/backend/user/get-user-list)
- Admins verify before assigning roles. Verify, edit role, block or unblock, and activate or deactivate are audited actions in the account menu. Blocking and activation are independent. Existing roles are treated as verified, and old disabled records are presented as blocked. No bulk data migration is required.
- The desktop table and mobile list share the same actions and account details. Driver invitations remain in the Drivers screen, while role assignment is handled in User Management.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Chromium covered verification, role assignment, access controls, and search at five widths. An isolated MongoDB replica set verified concurrent first sign-ins, legacy access, audit history, and concurrent admin changes. A read-only directory check found five existing Clerk sign-ins with matching local records. The live Clerk browser journey requires the isolated E2E configuration.

## Workspace page not found (2026-12-01)

- Unknown URLs show a branded 404 with a page title, heading focus, and a keyboard-accessible link back to the workspace. The page stays visible until the user follows the link or changes the address. [TanStack Router not-found handling](https://tanstack.com/router/latest/docs/guide/not-found-errors)
- Direct links use the existing Cloudflare Pages SPA fallback. [Cloudflare Pages serving behavior](https://developers.cloudflare.com/pages/configuration/serving-pages/)
- Web lint, typecheck, unit tests, and production build passed. Chromium verified direct links, reloads, and keyboard recovery without horizontal overflow at five viewport widths.

## Workspace invitations in User Management (2026-12-01)

- Removed the standalone admin Drivers page. User Management now has Users and Invite users tabs. The event assignment picker continues to use the active driver roster.
- Email uses a Clerk invitation with no workspace role. Existing pending driver invitations remain visible and revocable, and the old invitation API paths remain as deprecated aliases. [Clerk invitations API](https://clerk.com/docs/reference/backend/invitations/create-invitation)
- WhatsApp accepts a mobile number and country code and opens a draft containing the current workspace address. The admin sends the message in WhatsApp. Recipients sign in and go through the same verification and role assignment as other users.
- OpenAPI documents the workspace invitation endpoints. No data migration is required.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Chromium passed 26 targeted checks, including invitation channel selection, email revocation, WhatsApp draft validation at five widths, and the existing driver assignment and customer phone flows.

## Invitation toggle and WhatsApp workspace link (2026-12-01)

- Email is selected by default on the icon-only delivery toggle. The two radio options retain accessible names and keyboard controls. The selected indicator slides between options and respects reduced motion.
- WhatsApp drafts place the workspace HTTPS URL on its own line.
- Web lint, typecheck, tests, and production build passed. Chromium verified the icon toggle, keyboard selection, reduced motion, and the generated HTTPS link at five viewport widths.

## Configured workspace URL and copy action (2026-12-01)

- Set `VITE_PUBLIC_WORKSPACE_URL` in the web environment to share a canonical public HTTPS address. A public HTTPS origin is used when the setting is blank. The WhatsApp form no longer asks for a workspace address. No API changes or data migration are required.
- The animated invitation toggle is 32px tall and defaults to email. The admin sidebar and mobile navigation drawer include Copy site URL with clipboard confirmation.
- Web lint, typecheck and 12 unit tests passed. Chromium passed 11 checks covering invitation delivery, the configured WhatsApp link, and clipboard behavior in the collapsed sidebar and mobile drawer.
- Set the deployment environment variable before rebuilding if the workspace uses a separate canonical domain.

## Event invoice balances and waivers (2026-12-01)

- Operations Overview shows the workspace balance until an event is selected. The event audit includes issued invoice totals across all pages, with payments and waivers deducted. Invoice issuance, payment and waiver updates refresh both balances.
- Billing uses Balance waiver for the existing credit-note workflow, with confirmation, a required reason and the existing idempotent record. Historical waived amounts appear in the overview invoice activity, Billing, event invoices, and print and PDF totals. No migration is required.
- Workspace lint, typecheck and tests passed, including financial summary coverage. OpenAPI validation and four targeted Chromium scenarios passed. The waiver dialog was checked at five viewport widths.
- Deploy the API with the web update to enable event-specific totals.

## Operations overview missing stock (2026-12-01)

- Events and Available stock open their workspace pages. Out on event explains the stock held on events or awaiting close. The event picker sits above Missing items and Invoice balance due.
- Missing items shows driver reports before reconciliation and confirmed shortages minus restorations afterward. The details include item quantities and paginated restoration records with date, reason, and the staff member’s name when available.
- Added the admin-only missing-stock report to OpenAPI. It reads existing reconciliation and stock movement records. No data migration is required. Deploy the API with the web update.
- Workspace lint, typecheck, unit tests, and OpenAPI validation passed. Chromium covered the overview and stock flows, including keyboard navigation and responsive layout at five viewport widths.

## Missing-item history and linked payments (2026-12-01)

- The Missing items dialog lists unload reports, corrections, reconciliation confirmations, and restorations newest first. Each entry shows the item, quantity, time, actor name, and role when available.
- Unload reports and corrections now save the actor’s role. For older records without a saved role, the UI labels any current role it can resolve. No backfill is required.
- Item balances show payments, waivers, and balance due for issued invoices with a linked shortage line. The amounts apply to the whole invoice. The report refreshes after issuance, payment, and waiver.
- Workspace lint, typecheck, tests, and OpenAPI validation passed. Five Chromium scenarios covered the history, invoice status, restore flow, and responsive layout.
- Deploy the API and web together. The updated admin report schema documents history pagination and linked invoice balances.

## Event activity redesign (2026-12-02)

- Stock trips show the recorded item quantities and units, actor and timestamp. Stock updates show allocation, reconciliation, returns released at close, and restorations using plain labels.
- The overview requests the event audit activity view, which filters linked trip and reconciliation movements before pagination. The audit response supplies catalog names and units for the displayed records. No migration is required.
- The activity, invoice, and payment lists use two columns on desktop and stack on small screens. Deploy the API and web together for the new activity view.
- Workspace lint, typecheck, unit tests, and OpenAPI validation passed. Four Chromium checks covered the activity format, pagination, reconciliation, and missing stock. The layout was checked at five viewport widths.

## Compact event activity (2026-12-02)

- Restored bordered cards and use one sentence per item action with quantity, item name, actor, and an inline timestamp. Long entries wrap on smaller screens.
- The activity report resolves trip, stock movement, and reconciliation display names in one lookup. Existing records supply the actor IDs, so no migration is required.
- Workspace lint, typecheck, OpenAPI validation, targeted unit tests, and Chromium checks passed.

## Chef & Dish branding and mobile workspace (2026-12-02)

- Added the supplied JPEG to the workspace, sign-in, access, and recovery screens and the supplied ICO as the favicon. The standalone web app manifest and home-screen icons use the same branding.
- The shared color palette, buttons, forms, and navigation use the logo’s espresso and ivory colors. Existing status colors remain distinct.
- Mobile admins have a bottom navigation bar and a touch-friendly stock list. Drivers use a branded sticky header with one-handed trip controls. No API or migration changes are required.
- Web lint, typecheck, unit tests, and production build passed. Chromium passed 27 checks across five viewport widths, including mobile navigation, brand assets, and driver controls.
- Deploy the web build to expose the updated interface and home-screen assets over HTTPS.

## Shared UI feedback and loading (2026-12-02)

- Added a themed Sonner toaster for successful stock, event, invoice, invitation, access, and driver actions. Form and query errors stay beside the controls that can resolve them.
- Adapted shadcn-style buttons and skeletons to the existing stylesheet. Initial dashboard metrics, event cards, stock and user tables, invoice cards, and driver lists reserve the shape of the loaded content.
- Refresh controls use labelled icon buttons with Radix tooltips and a busy state. Background refreshes keep current data visible. Compact sidebar controls also have hover and keyboard tooltips.
- Web lint, typecheck, 12 unit tests, the production build, and 35 fixture-based Chromium checks passed at five viewport widths.
- This is a web-only update. Deploy the frontend build with the updated dependency lockfile.

## Light and dark appearance (2026-12-02)

- Added an animated theme button to the admin and driver headers, sign-in, workspace access, and recovery screens. The app uses the device setting on first visit and saves an explicit choice in the browser.
- Applied shared appearance tokens to workspace surfaces, status indicators, Clerk components, and Sonner. The switch respects reduced motion and updates the mobile browser theme color. No API or migration changes are required.
- Web lint, typecheck, 12 unit tests, the production build, and 18 fixture-based Chromium checks passed at five viewport widths. Reviewed the 390px and 1440px dark-mode screenshots. Live Clerk dialogs still need visual verification.
- Follow-up uses borderless 16px icons for theme and refresh, with 32px desktop controls and 44px touch targets. Workspace dialogs share an accessible close icon. Web lint, typecheck, unit tests, build, and targeted Chromium checks passed. Reviewed the controls and dialogs at 390px and 1440px.
- The Missing items browser test now checks that the Close control renders as a borderless icon across all five widths and returns focus to the Missing items card when clicked.

## Missing items history formatting (2026-12-02)

- Missing items history shares the Event activity sentence layout, with quantity, item and actor emphasized. It retains roles, timestamps, correction and restoration notes, and linked invoice payment details. It displays generic units when the event activity has no unit for an item.
- Web lint, typecheck, 12 unit tests, and two targeted Chromium tests passed. Reviewed the Missing items dialog at 390px and 1440px. No API or migration changes.

## Missing item balances and billing activity (2026-12-02)

- Each item shows its original shortage, total restored, and pending quantity in three badges, followed by restoration and linked invoice entries. Payment and waiver entries use the recorded actor and timestamp when available.
- The existing missing-stock report adds invoice metadata and batches up to 100 recent payment records and 100 recent waiver records across linked invoices. Any amount outside the detailed entries remains visible in the invoice totals. No data migration is required.
- Web and API lint and typecheck, seven targeted API tests, OpenAPI validation, and two Chromium tests passed. Reviewed the dialog at 390px and 1440px and checked badge alignment across five widths.
- The overview card now shows Total missing, Restored, and Pending restore in an icon-led row. The dialog hides its scrollbar, supports keyboard scrolling, and dismisses on a backdrop click. Web lint, typecheck, 12 unit tests, and seven Chromium tests passed. Reviewed the card at 390px and 1440px.

## Invoice balance shortcut (2026-12-02)

- The overview balance card opens the invoice register with Pending payment selected. It carries over the selected event, or shows pending invoices across the workspace when no event is selected. The normal Customers & billing entry still opens with its default filters.
- Web lint, typecheck, 12 unit tests, and four targeted Chromium tests passed. Reviewed the invoice register at 390px and 1440px. No API or migration changes.
- The balance shortcut now opens the full invoice when one matches the filters. Multiple matches show an invoice picker. The open invoice refreshes by ID so it stays visible after settlement, and Back to invoices restores the prior filters. Chromium covers direct opening, choosing between invoices, and settling a balance while the invoice stays open.
- For a selected event with no pending-payment matches, the shortcut checks all linked invoices. A single settled invoice or draft opens directly. Web lint, typecheck, 12 unit tests, and six targeted Chromium tests passed. No API or migration changes.

## Overview event picker (2026-12-02)

- Replaced the native event select with a searchable picker inspired by shadcn/ui. Results show event name, date, venue, and status. All events clears the filter, and the picker supports keyboard navigation and touch-sized targets.
- Web lint, typecheck, 12 unit tests, and 14 targeted Chromium tests passed. Checked five viewport widths and reviewed the open picker at 390px and 1440px. Existing filters and API contracts are unchanged. No migration is required.
- Simplified the picker to event names and search within a 280px-wide control, with 44px touch targets. Web lint, typecheck, and four Chromium tests passed. Reviewed the compact picker at 390px and 1440px.
- Narrowed the picker to 248px, rounded the field and dropdown corners, and retained 44px touch targets. The picker browser test passed across five viewport widths.

## Events list redesign (2026-12-02)

- Split search and status into separate controls. Event cards open from anywhere on the card and provide labelled icon actions with tooltips. Inline driver assignment remains available through its icon, and deletion still requires confirmation.
- The list requests up to 50 events per server page, with Previous and Next controls using the existing cursor. Search and status changes reset pagination. The Upcoming filter includes legacy events without a stored status. No migration is required.
- Web and API lint and typecheck, 30 targeted unit and API tests, OpenAPI validation, and 20 Chromium checks passed. Reviewed the Events list at 390px and 1440px and checked overflow at five viewport widths.
- Moved search to the left and grouped the icon-only status filter and Add event on the right. Kept the 300ms search debounce and request cancellation, cached identical pages for 15 seconds, and disabled pagination during requests or an unapplied search. Web lint, typecheck, 12 unit tests, and six browser checks passed.
- The status filter now opens a 176px shadcn-style dropdown independent of the icon button width. It marks the selected status and supports arrow keys and Escape. Web lint, typecheck, 12 unit tests, and six Chromium checks passed across five viewport widths.
- Centered the Events empty message and Clear filters action in the results panel. Added skeleton cards matching the event list and respecting reduced motion. Web lint, typecheck, 12 unit tests, and six Chromium checks passed across five widths.
- Added a reset icon to the labelled Clear filters button in the Events empty state.
- Add and Edit Event now use inline Zod errors for the name, local start date and time, and location. Invalid submits focus the first error. A failed save leaves the entered values available for retry. Past dates remain valid, new events start as Upcoming, and edits preserve the event status. Web lint, typecheck, 12 unit tests, and 12 targeted Chromium checks passed. No API or migration changes.
- Checked valid and invalid leap dates and preserved stored start-time precision when an edit leaves the date untouched. Added pending spinners and arrow-and-number pagination. The event list sorts by newest event ID, and a successful creation returns to page 1 with filters cleared. The `AdminEvents` request uses `eventPageSize = 50`. No migration is required.
- Web and API lint and typecheck, 12 web unit tests, 18 Events API tests, and 17 targeted Chromium checks passed.
- New events now reject any start time earlier than the current time in both Add Event and the API. Historical records can still be edited. Create and edit requests trim the name, location, and timestamp at the API boundary. No migration is required.
- Web and API lint and typecheck, 12 web unit tests, 22 Events API tests, six targeted Chromium checks, and OpenAPI validation passed.
- Returned Events pagination to the bottom-right and added direct First and Last page controls. The admin endpoint supports numbered pages and returns a page count for the active filters. Existing cursor requests remain supported. No migration is required.
- Web and API lint and typecheck, 12 web unit tests, 23 Events API tests, 18 targeted Chromium checks, and OpenAPI validation passed.
- Confirmed the local API advertises numbered pagination and added a regression check for the dashboard’s initial `limit=2&page=1` request. The targeted API check and Events browser check passed.

## Event details (2026-12-02)

- Added a top-left breadcrumb with the current event highlighted, a responsive summary with touch-sized actions, and horizontally scrollable section navigation on small screens. Activation uses a play icon and a tooltip, with the assigned-driver requirement shown beside the action.
- The Edit dialog stays on the details page and updates the header after saving. Upcoming events can retain their existing historical start, but a reschedule requires a future start. Active and Closed event details are locked in the UI and API. Updated OpenAPI. No migration is required.
- Web and API lint and typecheck, 12 web unit tests, 27 Events API tests, OpenAPI validation, and 15 targeted Chromium checks passed. Checked five viewport widths and reviewed the page at 390px and 1440px.
- Add and Edit use a DD/MM/YYYY date field with a native calendar button and separate time input. Event dates in the admin list and detail header use the same format. The existing validation and ISO timestamp request contract still apply.
- Boxed the details Edit icon, adapted shadcn's line tabs with section icons and keyboard navigation, and centered the empty states. Web lint, typecheck, 12 unit tests, and 19 Chromium checks passed. No migration is required.

## Event details on phones (2026-12-03)

- Event Details opens at the top of the page. On phones, the summary sits closer to the breadcrumb, with Edit beside the title and the event status action below the date, venue, and driver details.
- Hid the tab scrollbar and the scrollbar on mobile event-detail tables while keeping horizontal scrolling available. No migration is required.
- Web lint, typecheck, 12 unit tests, and nine targeted Chromium tests passed. Checked five widths and visually reviewed the event summary at 390px and 1440px.

## Event overview and section refinements (2026-12-03)

- Added smooth tab scrolling with reduced-motion support. Overview counters reflow for narrow screens, and Closeout explains what to do next and shows when stock was reviewed.
- Redesigned stock allocation and driver assignment. Allocation history uses the existing event audit cursor to show recorded allocation and release times. Driver activity uses compact, keyboard-operable disclosures styled after shadcn's accordion.
- Allocation sharing and event invoice actions use accessible icon buttons with tooltips. Event invoice cards omit the invoice line count and repeated event name. No API or database migration is required.
- Web lint, typecheck, 12 unit tests, and 14 targeted Chromium tests passed. Checked the event tabs across five widths and reviewed the overview and stock allocation at 390px and 1440px.

## Mobile event stock summary (2026-12-03)

- Below 768px, event stock uses an expandable item list with loaded and returned counts and a visible missing-item indicator. Each item expands to show the awaiting-close, reported missing, confirmed missing, and still-to-return counts. The wide layout retains the summary table.
- Used matching loading states and added a retry action for stock lookup errors. The summary uses existing event and inventory data. No API or database migration is required.
- Web lint, typecheck, 12 unit tests, and eight targeted Chromium checks passed. Checked a long item name and all six counts across five widths, and reviewed screenshots at 390px and 1440px.

## Allocation history wording (2026-12-03)

- Allocation and release entries read as sentences with quantity, unit, item, actor when available, and a date and time. The dashboard and allocation history share the same unit formatting.
- Allocated Items labels the reservation quantity as **remaining to load**, or **unused** for read-only allocations. The count comes from the existing reservation data. No API or database migration is required.
- Web lint, typecheck, 12 unit tests, and three Chromium checks passed. Reviewed allocation history at 390px and 1440px.

## Stock allocation editor

- Moved the allocation and release form behind a collapsed-by-default Manage allocation disclosure. Inputs remain available when reopening it. Action and Item use native selects styled with the shadcn pattern while Radix package approval is pending.
- Quantity must be a positive whole number and fit the item's available or reserved stock. The editor shows inline limits and errors. The existing API validation and authoritative stock checks still apply. No migration is required.
- Web lint, typecheck, 12 web unit tests, eight stock workflow tests, and seven targeted Chromium checks passed. Checked the open editor at five widths and reviewed it at 390px and 1440px.
- Manage allocation now animates its height and opacity in both directions. Event detail tabs glide toward the selected tab and settle near tab boundaries after swiping. Reduced-motion settings skip both animations.
- Web lint, typecheck, 12 unit tests, and eight Chromium checks passed. Browser checks measured intermediate heights and scroll positions and verified the reduced-motion behavior.
- Quantity can be entered before choosing an item and is kept when switching actions. Saving still requires an item and applies the item's available or reserved limit.
- Web lint, typecheck, 12 unit tests, and two Chromium checks passed. The allocation check types into Quantity on a 390px viewport before choosing an item.

## Event closeout copy

- Clarified the Event Details Closeout message so it directs admins to the Reconciliation tab before closing an event.
- Targeted lint, web typecheck, and the Closeout browser check passed.

## Driver event details

- Added the shared shadcn-style Events breadcrumb and a responsive summary with the event status, date and time, and venue. Returning to Events restores focus to the event card.
- Driver trip history uses the admin view's compact disclosure rows. Expanding a trip shows item quantities, shortage notes, and the correction action when the driver can use it. No API or database migration is required.
- Web lint, typecheck, 12 unit tests, and eight Chromium checks passed. Verified five widths and reviewed 390px and 1440px screenshots. The live Clerk and Atlas journey requires the dedicated test configuration.
- Closed and Upcoming driver notices place the explanation on a new line below the status title. Targeted lint, web typecheck, 12 unit tests, and a 390px Chromium check passed.

## Driver event order and load checklist

- The driver's Events screen uses the same newest-first event ID order as the Admin Events screen. The API contract and existing permissions are unchanged.
- The Load Checklist uses an expanded-by-default shadcn-style disclosure. It preserves item selections and quantities when folded and reopens if a hidden quantity needs correction. Item progress stays next to the item name, and the quantity stepper uses its own full-width row on phones.
- Web lint, typecheck, 12 unit tests, and seven Chromium checks passed. Checked five viewport widths and reviewed the checklist at 390px and 1440px.

## Driver unload form

- Redesigned unloading with a return status summary and a collapsible item form. The item selector spans the phone layout above side-by-side quantity fields. The shadcn-style Native Select is shared with stock allocation.
- The form validates item selection, duplicate items, whole quantities, and the combined return and missing counts against remaining stock. Missing is optional and defaults to zero. Errors reopen a folded checklist and focus the affected input. Existing API stock guards still apply. No migration is required.
- Web lint, typecheck, 12 unit tests, and seven Chromium checks passed. Verified five viewport widths and reviewed the unload editor at 390px and 1440px.

## Driver trip correction conflicts

- Driver corrections recheck shared trip history before opening. If a newer trip arrives while editing, the form keeps the draft visible, disables saving it, and directs the driver to the refreshed history.
- A latest-trip conflict from the API triggers an immediate history refresh. The existing server rule, transaction handling, and API contract still apply.
- Web lint, typecheck, 12 web unit tests, eight stock workflow tests, and six Chromium checks passed. A browser fixture verified a newer trip arriving both before opening and while saving a correction.

## Driver checklist visibility and correction details

- Unload corrections show the current item quantity still to return alongside the original trip quantities. Empty load and unload checklists are hidden while corrections remain available in Trip History.
- Trip History uses the same shadcn-style disclosure as the checklists. Added the shadcn-first component rule to `AGENTS.md`. No API or database migration is required.
- Web lint, typecheck, 12 unit tests, and eight Chromium checks passed. Checked five screen widths and reviewed the driver layout at 390px and 1440px.

## Event driver assignment picker

- The Event Details Drivers tab uses one shadcn-style searchable picker for names and email addresses. It excludes assigned drivers and keeps the separate Assign driver confirmation. A failed assignment keeps the selection available for retry.
- Reused the searchable picker in the overview event filter. No API, dependency, or database migration changes.
- Web lint, typecheck, 12 unit tests, and 11 targeted Chromium checks passed. A follow-up run verified that search results clear the mobile navigation and covered five screen widths.
- Events list cards now use the same driver assignment form and searchable picker as Event Details. Confirmation and retry behavior are shared, with assignment errors displayed on the relevant card.
- Web lint, typecheck, 12 unit tests, and 11 Chromium checks passed for the shared assignment form. Verified a failed assignment and successful retry at 390px, and visually reviewed the card picker at 390px and 1440px.
- Driver pickers animate open and closed on both screens. The Events list assignment panel also animates, and the forms use less space while keeping 44px mobile touch targets. Motion follows the reduced-motion setting.
- Web lint, typecheck, 12 unit tests, and 11 Chromium checks passed for the motion and sizing update. Checked five widths, including opening and closing on mobile and desktop. No API or database changes.

## Stock management forms and history

- Add item and Update stock use the event modal pattern. The item picker searches loaded names and SKUs, with additional catalog pages available from the form. Update type and restoration event use the workspace Native Select. Desktop rows and mobile items have a pencil action that preselects the item.
- Added field-level Zod feedback and quantity checks for additions, removals, and restorations. Opening stock retries keep the original idempotency key and are available from the item details.
- Item history uses the existing movement cursor with 20 rows per page. The neutral history label reads “No change.” No API, dependency, or migration changes.
- Verified desktop and mobile layouts at five viewport widths. Ran web lint, typecheck, 12 unit tests, and eight targeted Chromium checks with mocked API responses.
- Mobile stock rows show the item name, SKU, and available and missing counts with a separate pencil action. Mobile item details hide the unit, and the Add item form stacks fields on narrow phones. Web lint, typecheck, 12 unit tests, and seven Chromium checks across five widths passed.
- Stock item details share the event breadcrumb pattern. The parent returns to Stock management and the item name is marked as the current page. Web lint, typecheck, 12 unit tests, and nine Chromium checks passed. No API or database changes.

## Customer management and billing controls

- Add customer opens inline. Add and Edit customer share trimmed name, email, address, and international phone validation with field-level feedback. The customer list has a separate edit action, and selecting a customer opens their filtered invoice register.
- Billing uses searchable customer and event pickers, Native Select for balance and payment method, and compact invoice actions. Mobile forms stack on narrow screens.
- `PUT /customers/{customerId}` replaces an unlocked billing profile and clears omitted optional details. The server rejects edits for any existing issued invoice. New issuance locks the profile in the same MongoDB transaction, so concurrent edits cannot rewrite issued billing details. Existing records need no backfill. The OpenAPI contract documents the update and lock status.
- API and web lint and typecheck passed, along with 127 API tests, 12 web unit tests, OpenAPI validation, and 11 Chromium checks with mocked API responses. Checked five viewport widths.

## Billing workspace navigation and validation

- Customers and Invoices have separate tabs. Customer selection shows a scoped invoice list with its own empty state, and breadcrumbs return to the directory or invoice list. Invoices open as compact rows, while draft, payment, and waiver forms expand when needed.
- Customer name and international phone are required when creating or updating a profile. Existing profiles without a phone remain readable. The OpenAPI write contract reflects the requirement. No database backfill is required.
- Billing validates draft quantities, amounts, totals, tax and discounts, and checks payment and waiver amounts against the amount due before submission.
- API and web lint and typecheck passed, along with 128 API tests, 12 web unit tests, OpenAPI validation, and 11 Chromium checks with mocked API responses. Reviewed the empty customer invoice view and checked five viewport widths.
- Billing invoice details put print, PDF, and WhatsApp actions inside a collapsed Invoice documents section. Mobile touch tests verify that selecting an invoice or filter produces zero downloads and explicitly saving the PDF produces one. Checked five viewport widths. No API changes.
- On mobile, Customer, Event, and Balance share an animated Filters disclosure with an active-filter count. Desktop filters remain visible. The disclosure respects reduced-motion preferences. No API changes.
- Invoices and Customers tab panels now fade in over 180 ms. The transition is disabled when reduced motion is enabled. No API changes.
- The Customers and Invoices lists now show one server page at a time with first, previous, current page, and next controls. Changing invoice filters or customer search starts at page one. Customer list search runs on the server across names, email, and phone. The OpenAPI customer list documents the search parameter. No database migration is required.
- Verified pagination and filter changes across five screen widths. API and web lint and typecheck, OpenAPI validation, six customer API tests, 12 web unit tests, and eight Chromium checks passed.

## User Management search and invitations

- The directory uses a search input group, a 300 ms debounce, and an icon refresh at the right edge of the toolbar. Search starts on page one. The directory requests one 25-account server page and keeps the offset for previous pages.
- Search typing stays inside the input component. The directory mounts only the visible table or mobile list, and in-tab queries are disabled while their tab is hidden.
- The invitation form has a compact channel toggle, field-level validation, and larger touch targets on phones. Pending email invitations are shown in groups of ten from the existing pending list. Access-change dialogs validate optional audit reasons. No API or database changes.
- Web lint, typecheck, 12 unit tests, and 12 targeted Chromium checks passed. Checked five viewport widths and verified a single request for rapid typing and no invitation request while the directory is open.
- The email invitation uses a send icon with a tooltip beside the email field. Field and API errors render below the controls so the send action stays aligned on mobile and desktop.
- WhatsApp invitations use a labeled icon beside the country code and mobile number. Invalid numbers keep the action disabled, with feedback below the row.

## Branded invoice documents

- Issued invoices in Billing and Event Details use the same A4 pages for preview, print, PDF download, and WhatsApp sharing. The workspace logo appears on every page, with coordinated billing details, line items, and totals.
- Added an invoice preview and kept the invoice document actions in the existing controls. No invoice amounts, API contracts, or database changes.
- Web lint, typecheck, 12 unit tests, and five Chromium checks passed. Verified the PDF uses the preview page image, browser print produces one page for a short invoice, and the logo appears on every page of a longer invoice.
- Issued invoice documents show Paid and Amount waived only when those values are positive. Total and Balance due are always shown.

## Workspace sign-in and sign-up

- Added branded `/sign-in` and `/sign-up` pages with a compact mobile header, a desktop brand panel, light and dark themes, and touch-sized authentication controls.
- The workspace entry sends signed-out visitors to the appropriate Clerk form and preserves invitation parameters. Signed-in accounts return through the existing verification and role check. No API or database changes.
- Web lint, typecheck, production build, 12 unit tests, and 14 Chromium layout checks passed. The browser suite uses a Clerk fixture and covers five viewport widths, keyboard focus, theme switching, invitation redirects, and accounts awaiting verification.
- Both live Clerk forms rendered without horizontal overflow in the local app. The visual check did not submit credentials or create an account.
- Tightened the form and footer spacing, aligned controls with the form edge, and replaced overlapping control shadows with a single visible focus outline. Web lint, typecheck, 12 unit tests, and 8 targeted browser checks passed. Confirmed the live forms at phone and desktop widths in light and dark themes.

## Operations dashboard

- Kept Operations Overview as the admin dashboard. Added links from task counts to event details and User Management, a seven-day event schedule, and weekly payments and waivers with 4- and 12-week views.
- The dashboard uses India-local calendar days and weeks, reads payment and waiver transactions separately, and applies the existing stock return and reconciliation conditions. The event missing stock dialog shows restored and pending quantities by item with links to its details.
- Added the admin-only `GET /reports/dashboard` contract and date indexes for scheduled events, payments and waivers. Existing data requires no backfill.
- Verification covers the API date boundaries and access checks, and Chromium fixtures cover five viewport widths, chart selection, event navigation, and invoice and missing-stock shortcuts.
- Added a touch-sized help control to each dashboard chart. Help explains the data and bar styles inline and closes by tapping the control again or pressing Escape while it has focus.
- Moved Event Activity below the event selector and metrics and above Needs Attention. Attention rows reuse the workspace disclosure animation and respect reduced-motion preferences.

## Event date filter

- Added a date-range control to the admin Events toolbar. Either boundary can be left blank, and a matching start and end date filters to one day. Applying or clearing dates resets pagination and preserves search and status.
- The Events API validates `from` and `to` and applies inclusive India-local dates before counting and paging results. The existing date index is reused. Operations Overview keeps its chart-specific period controls.
- API and web lint and type checks, OpenAPI validation, 27 targeted API tests, 12 web unit tests, and two browser checks passed. Verified the date control at five viewport widths.
- Operations Overview’s event picker can narrow its existing options to one India-local scheduled date. The compact calendar field has a screen-reader label. Date and name filters work together, and the dashboard keeps its current event until a new choice is made. Web lint, type checking, 12 unit tests, and four browser checks passed, including five picker widths and an India-midnight boundary case.
- Operations Overview now opens the event picker with up to 50 events from the existing cursor endpoint. Scrolling or Load more fetches the next batch. Debounced search and the selected date apply to the server results, including older events, and preserve the event already used by the dashboard.
- The cursor endpoint accepts `searchBy=name` for the picker. The Events list continues to search both event name and venue.
- Lint, type checks, OpenAPI validation, 27 Events API tests, 12 web unit tests, and ten browser checks passed. Picker checks used 1,000 fixture events and covered automatic and manual paging, matches outside loaded pages, and the mobile Load more touch target.

## Workspace push notifications

- Added opt-in Web Push for driver assignment changes, event date or venue changes, and reconciliation readiness. Alerts use generic lock-screen text, and notification links pass through the existing access checks.
- MongoDB stores up to three device subscriptions per user with expiry and removes invalid subscriptions when delivery returns 404 or 410. There is no saved inbox. One flag on eligible events prevents duplicate reconciliation alerts.
- Configured the optional VAPID environment variables and documented setup in `docs/DEPLOYMENT.md`. No data backfill is required.
- Lint, type checks, OpenAPI validation, 150 API tests, 12 web unit tests, and five Chromium checks passed. Verified the TTL index declaration and encrypted push request generation locally. Live delivery still requires configured VAPID keys and an opted-in device.
- Verified that the Event Details Drivers tab uses the push-enabled assignment endpoint. Corrected its atomic status filter and added regression coverage for new assignments, repeats, and an event closing before the write.
- Added a `/notification` entry point for push clicks. Valid event links open the event, links without an accessible target fall back to Events, and notification destinations survive sign-in.
- Push clicks now support both notification URL paths. New push payloads include the title, text, and destination for compatibility with older workers. Opted-in devices refresh the workspace worker on load while keeping their subscription. Verified the replacement and generated notification text in Chromium, along with lint, type checks, nine notification API tests, 12 web unit tests, and six browser checks.
- The workspace bell toggles push notifications for the current device. It shows a spinner during updates, ignores repeated taps until the request completes, and caches the configured public key for five minutes.
- Removed the static stock badge from the driver Events page. The stock refresh and quantity checks still run. In admin Event Details, the assignment form now sits above the assigned-driver list.
- Web lint, type checking, 12 unit tests, and seven Chromium checks passed. Browser coverage includes rapid taps, the bell spinner, device opt-in persistence, and assignment order at five viewport widths.

## Backend security hardening

- Upgraded Mongoose to 9.12.2. The production dependency audit reports zero known advisories.
- Malformed and oversized JSON now return safe errors with request IDs. The API handles these errors before sending details to logs or Sentry.
- Production requires a nonempty list of exact HTTPS workspace origins for CORS and Clerk. No data migration is required.
- Backend lint, type checking, OpenAPI validation, and all 167 API tests passed for request and environment hardening.
- Warehouse-wide stock balances now require admin access. Drivers retain their assigned-event allocations and trip actions. The access change needs no database migration.
- Backend lint, type checking, OpenAPI validation, and all 170 API tests passed, including warehouse access for both roles and assigned-driver loading.
- Added process-local rate limits keyed by verified Clerk user ID for reports, invitation writes, and push subscription writes. The API returns `429 RATE_LIMITED` and `Retry-After` when a quota is exhausted. No data migration is required.
- The API suite and additional route checks passed locally. Coverage includes account isolation, reset timing, invitation aliases, shared report quotas, and push registration and removal.

## Accessible event pagination

- `GET /events` returns up to 50 events per cursor page, newest first. Driver queries retain the assignment filter and use a compound assignment and event ID index. Existing event data requires no backfill.
- Driver event links open through the individual event endpoint, so older assigned events open without loading the list. Billing uses the existing server-side event search and cursor picker. Invoice reads include the linked event name, independently of picker pages.
- Lint, type checking, OpenAPI validation, 191 unit and API tests, and 17 targeted Chromium checks passed. Browser coverage includes an event beyond the first page, removed-assignment links, and billing search for older events.

## Hostinger API build

- Added the root `build:api` script for Hostinger's Build script dropdown. It builds the API workspace. Verified the local build and the compiled entry file.

## Dummy data reset

- Reset the Atlas application data in one transaction with explicit approval. Verified that the selected active, verified admin is the only remaining user and all application data collections are empty. The user access safeguard and database indexes remain in place. Resume the Clerk production sign-in check with the selected account.

## Workspace invitation redirects

- New email invitations sent from the workspace specify a redirect to an allowlisted frontend origin. The frontend continues to route the Clerk invitation ticket to sign-in or sign-up, and Clerk-hosted signup uses the configured Account Portal fallback.
- API lint, type checking, OpenAPI validation, 14 identity route tests, and the browser invitation-parameter check passed locally. Apply the Account Portal fallback in Clerk and verify a fresh invitation after deployment.

## Default role for new accounts

- First sign-in now creates a Driver role with administrator verification pending. Verification enables Driver access for active, unblocked accounts. Existing roles and initial administrator bootstrapping require no migration.
- Workspace lint, type checking, OpenAPI validation, and 18 identity tests passed.

## iPhone event calendar

- The Add and Edit Event dialogs use a directly tappable native date input over the calendar icon. The typed date still uses DD/MM/YYYY and existing validation. No API contract or data migration is required.
- Web lint, type checking, 12 unit tests, and the targeted Chromium Playwright check passed. Verify the native picker on an iPhone after deploying the frontend.

## Installed app back navigation

- Admin sections and Admin and Driver event details now use browser history. In the installed workspace, a rightward swipe starting inside the left edge goes back within the workspace when a previous screen exists.
- Web lint, type checking, 12 unit tests, and targeted Chromium navigation, notification, and trip checks passed.
- No API contract or database changes. Verify the gesture on a physical iPhone after deployment.

## Driver Activity mobile layout

- Admin event trip rows wrap long correction notes, give item names more space, and align quantities on narrow screens. The collapsible layout was checked in Chromium from 360px through 1440px. No API or database changes.

## Closed event controls

- Admins can allocate stock for upcoming and active events until reconciliation is finalized. The allocation tab explains when changes are locked and keeps the history visible.
- Closed events keep the existing edit lock. The list disables deletion and the API returns `409 EVENT_CLOSED`. The database delete condition also protects an event that closes during the delete request.
- Invoices remain visible in event details after close. Drafts, issuance, payments, and waivers remain available in Customers & billing. No migration is required.
- Workspace lint, type checking, OpenAPI validation, 305 unit and API tests, and five targeted Chromium checks passed.
