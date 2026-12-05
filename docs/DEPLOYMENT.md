# Deployment readiness

This repository has no production deployment configured. Do not deploy until the API host, production Clerk instance/domain, and production API URL are selected and the checks below are completed.

## Temporary frontend preview on Cloudflare Pages

For a GitHub-connected Pages project, keep the repository root and the build settings below. Set `NODE_VERSION=24`, `PNPM_VERSION=10.27.0`, `VITE_FRONTEND_PREVIEW=true`, `VITE_API_BASE_URL=/api/v1`, and `VITE_CLERK_PUBLISHABLE_KEY` to a Clerk development publishable key in the Pages build environment.

Use a Clerk development publishable key in the root `.env`. From the repository root in PowerShell, build the preview with:

```powershell
$env:VITE_FRONTEND_PREVIEW = 'true'
$env:VITE_API_BASE_URL = '/api/v1'
pnpm --filter @chef-and-dish/web build
```

Upload `apps/web/dist` to a Cloudflare Pages Direct Upload project. The preview displays the sign-in screen and explains that workspace features are pending while the API is disconnected. For a connected preview, remove `VITE_FRONTEND_PREVIEW`, set `VITE_API_BASE_URL` to the hosted API URL, and rebuild. Allow the exact Pages origin in the API before testing sign-in and workspace access.

## Web on Cloudflare Pages

Configure the Pages project with the repository root as its root directory so the workspace manifest and lockfile are available.

- Build command: `pnpm --filter @chef-and-dish/web build`
- Build output directory: `apps/web/dist`
- Required build variables: `VITE_CLERK_PUBLISHABLE_KEY` and `VITE_API_BASE_URL`, set to the production Clerk publishable key and `https://<api-host>/api/v1` respectively.
- Optional build variable: `VITE_SENTRY_DSN` for frontend error reporting.
- Set `VITE_PUBLIC_WORKSPACE_URL` to the public HTTPS web app address when sharing links from a local environment or using a canonical domain. The app uses this address for WhatsApp invitations and the sidebar copy action. If the variable is empty, a public HTTPS page uses its current origin. Vite loads this value at startup or build time. [Vite environment variables](https://vite.dev/guide/env-and-mode)
- Use Node.js 24 and the repository's pinned pnpm version (`pnpm@10.27.0`).

The static build includes `apps/web/public/_headers` for basic browser security headers. A Content Security Policy is intentionally not included yet: the exact Clerk Frontend API hostname and API origin are not known, and an incomplete policy can break authentication or API calls. Before launch, create a production CSP for the actual Clerk instance and API origin. Clerk's current requirements include Clerk's Frontend API and protection hosts in the relevant script, connect, and frame directives, Clerk's image host, workers, and inline styles. See [Clerk CSP guidance](https://clerk.com/docs/guides/secure/best-practices/csp-headers).

Cloudflare Pages documents React/Vite output as `dist`; this monorepo uses the web workspace's output path, `apps/web/dist`. See [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/).

## API on Node.js hosting

The API has no provider-specific deployment adapter or container configuration. Use a Node-compatible managed host that supports a long-running Express process and outbound TLS connections to MongoDB Atlas, Clerk, and Sentry.

- Keep the repository root selected. If Hostinger shows a **Build script** dropdown, select `build:api`. If it asks for a build command, use `pnpm run build:api`.
- The compiled API entry file is `apps/api/dist/server.js` relative to the repository root.
- Start command from the repository root: `pnpm --filter @chef-and-dish/api start`
- Runtime: Node.js 24 with the repository's pinned pnpm version.
- Set `MONGODB_URI`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `INITIAL_ADMIN_CLERK_USER_IDS`, `API_CORS_ORIGINS`, and `SENTRY_DSN` in the host's secret/environment manager.
- `API_PORT` overrides the host-provided `PORT`; if neither is set, the API uses 3000.
- Set `API_CORS_ORIGINS` to the exact production web origin, for example `https://workspace.example.com`. Separate multiple origins with commas. Each value must be an HTTPS origin without a trailing slash, path, query, or fragment. The API validates this list at production startup and uses it for CORS and Clerk's authorized parties.
- Confirm `/api/v1/health/live` and `/api/v1/health/ready` are reachable through the host's health-check configuration. Readiness must remain unhealthy until MongoDB connects.
- Production disables Swagger UI and `/api/openapi.json`.
- Per signed-in account and one-minute window, the API allows 60 report requests, 10 invitation sends or revocations, and 20 push subscription changes. Each group shares its limit across its routes. A limit returns `429 RATE_LIMITED` with `Retry-After` in seconds. Counters are held in memory per API process, so use a shared limiter or gateway policy if running multiple instances. Apply public traffic limits at the host or gateway and verify its proxy behavior before relying on client IPs.

The application depends on MongoDB transactions for stock, invoice issuance, and payments. Confirm the production Atlas connection is a replica set and verify transaction behavior before launch. Backups and a restore exercise are also still required.

## Release checks still requiring production values

- Add the deployed web origin to the production Clerk instance's allowed origins/redirect configuration and verify sign-in, token refresh, and sign-out.
- In Clerk Production, set the Account Portal sign-up and sign-in fallback redirects to the frontend's HTTPS URL. Workspace email invitations redirect to the request's allowlisted frontend origin or the first origin in `API_CORS_ORIGINS`.
- Verify the configured CSP in a browser with Clerk login, bot protection, and API calls; collect browser CSP reports and tighten directives based on observed legitimate resources.
- Confirm Atlas transaction support, least-privilege credentials, backups, and restore procedures.
- Confirm the selected API host's Node 24 support, port handling, health-check behavior, logs, TLS egress, and graceful shutdown expectations.
- Configure Sentry DSNs and alerts for sustained API 5xx errors, uncaught exceptions, and failed critical stock/financial operations.
- Run the full CI checks and critical browser journeys locally before deployment. On the hosted Cloudflare Pages frontend and Hostinger API, verify HTTPS, sign-in, and role access before opening the workspace to users.
- Deploy the paginated Events API and its web client from the same revision. The driver list uses the API's `pagination.nextCursor` to request older assignments.
## Browser push

Generate a VAPID key pair with `pnpm --filter @chef-and-dish/api exec web-push generate-vapid-keys`. Set the API variables `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT` using a monitored `mailto:` address. Keep the private key in the hosting provider’s secret configuration. The app serves `/push-worker.js` from the HTTPS web origin.

The `push_devices` collection caps subscriptions at three devices per account. Devices expire after 90 days and are renewed during workspace use at most every 30 days. MongoDB removes expired account documents through a TTL index. Users can turn push off on each device. Push alerts are delivered best effort, use the system notification tray, and have no in-app history.

Check delivery from a test admin account to an opted-in test driver. On iPhone and iPad, install the workspace from Add to Home Screen before enabling alerts. Confirm that turning alerts off removes the device subscription and that stale notification links return to Events.
