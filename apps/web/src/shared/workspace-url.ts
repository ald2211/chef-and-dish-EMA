import { z } from 'zod';

const workspaceUrlSchema = z.url();

export function getPublicWorkspaceUrl(origin: string, configured: string | undefined = import.meta.env.VITE_PUBLIC_WORKSPACE_URL): string | null {
  const parsed = workspaceUrlSchema.safeParse(configured?.trim() || origin);
  if (!parsed.success) return null;
  const url = new URL(parsed.data);
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password ||
      !/\.[a-z][a-z0-9-]*$/.test(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return null;
  return new URL('/', url.origin).href;
}
