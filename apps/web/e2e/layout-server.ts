import { fileURLToPath } from 'node:url';
import { createServer, mergeConfig } from 'vite';
import appConfig from '../vite.config.js';

// Serve the real frontend with an isolated Clerk adapter and fixture-only API base.
export default async function startLayoutServer() {
  const server = await createServer(mergeConfig(appConfig, {
    configFile: false,
    envDir: false,
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { host: '127.0.0.1', port: 5180, strictPort: true },
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api/v1'),
      'import.meta.env.VITE_PUBLIC_WORKSPACE_URL': JSON.stringify('https://workspace.example.com/'),
      'import.meta.env.VITE_CLERK_PUBLISHABLE_KEY': JSON.stringify('layout-test-only'),
      'import.meta.env.VITE_SENTRY_DSN': JSON.stringify('')
    },
    resolve: {
      alias: {
        '@clerk/react': fileURLToPath(new URL('./fixtures/layout-clerk.tsx', import.meta.url))
      }
    }
  }));
  await server.listen();
  return () => server.close();
}
