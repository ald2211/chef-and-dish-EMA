# Architecture overview

Chef & Dish is a TypeScript pnpm monorepo and a single deployable modular monolith. The web app lives in `apps/web`; the Express API and Awilix composition root live in `apps/api`; reusable API contracts and shared tooling belong in `packages/contracts` and `packages/config` when those are needed. API features are placed under `apps/api/src/modules/<feature>` and separated into domain, application, infrastructure, and presentation layers. Cross-cutting HTTP, configuration, logging, database connections, and container setup live in `shared`, `infrastructure`, and `container`.

The API exposes liveness and database readiness probes, plus Clerk-protected identity and user-access endpoints. Clerk verifies login sessions; application roles (`ADMIN` and `DRIVER`) and active/block status are stored in MongoDB. Admins manage application access through the user-access page. Role changes preserve one active administrator and cannot change the acting admin's own access. Worker records do not have Clerk accounts.

Pino logs request IDs and redacts common credential and personal-data fields. Sentry initializes only when a DSN is configured and disables default PII. OpenAPI is served at `/api/openapi.json`; Swagger UI is available at `/api/docs` only outside production. Central error handling returns stable safe envelopes and logs unexpected failures once.
