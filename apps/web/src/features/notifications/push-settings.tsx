import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent } from '../../shared/api.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button, Spinner } from '../../shared/components/ui.js';

const ownerKey = 'chef-and-dish-push-owner';
const syncedAtKey = 'chef-and-dish-push-synced';
const renewalInterval = 30 * 24 * 60 * 60 * 1000;
const pushConfig = z.object({ data: z.object({ publicKey: z.string().nullable() }) });

function supported() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function localSubscription() {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration?.pushManager.getSubscription();
}

function registerPushWorker() {
  return navigator.serviceWorker.register('/push-worker.js', { scope: '/', updateViaCache: 'none' });
}

export async function clearPushForOtherAccount(currentUserId: string | null) {
  const owner = localStorage.getItem(ownerKey);
  if (!owner || owner === currentUserId || !supported()) return;
  const subscription = await localSubscription();
  await subscription?.unsubscribe();
  if (localStorage.getItem(ownerKey) === owner) {
    localStorage.removeItem(ownerKey);
    localStorage.removeItem(syncedAtKey);
  }
}

function applicationServerKey(publicKey: string): Uint8Array<ArrayBuffer> {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0));
}

function saveSubscription(subscription: PushSubscription, token: string) {
  const { endpoint, keys } = subscription.toJSON();
  return apiRequestNoContent('/notifications/push-subscription', token, {
    method: 'PUT', body: JSON.stringify({ endpoint, keys })
  });
}

export function PushSettings({ userId }: { userId: string }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const [enabled, setEnabled] = useState(() => localStorage.getItem(ownerKey) === userId);
  const [pending, setPending] = useState(false);
  const available = supported();
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!available || localStorage.getItem(ownerKey) !== userId) return;
    let cancelled = false;
    async function refreshSubscription() {
      const worker = await registerPushWorker();
      const subscription = await worker.pushManager.getSubscription();
      if (cancelled || inFlight.current) return;
      setEnabled(Boolean(subscription) && Notification.permission === 'granted');
      if (!subscription || Notification.permission !== 'granted' || Date.now() - Number(localStorage.getItem(syncedAtKey)) < renewalInterval) return;
      const token = await getToken();
      if (cancelled || inFlight.current || !token || localStorage.getItem(ownerKey) !== userId) return;
      inFlight.current = true;
      setPending(true);
      try {
        await saveSubscription(subscription, token);
        if (localStorage.getItem(ownerKey) === userId) localStorage.setItem(syncedAtKey, String(Date.now()));
      } finally {
        inFlight.current = false;
        if (mounted.current) setPending(false);
      }
    }
    void refreshSubscription().catch(() => {
      if (!cancelled) toast.error('Could not refresh notifications. Turn them off and on to retry.', { id: 'push-settings' });
    });
    return () => { cancelled = true; };
  }, [available, getToken, userId]);

  async function toggle() {
    if (inFlight.current) return;
    if (!available) {
      toast.info('Push notifications are unavailable in this browser. On iPhone or iPad, add Chef & Dish to your Home Screen and open it there.', { id: 'push-settings' });
      return;
    }
    inFlight.current = true;
    setPending(true);
    try {
      if (enabled) {
        const subscription = await localSubscription();
        if (subscription) {
          const token = await getToken();
          if (!token) throw new Error('Sign in again to manage notifications.');
          await apiRequestNoContent('/notifications/push-subscription', token, {
            method: 'DELETE', body: JSON.stringify({ endpoint: subscription.endpoint })
          });
          await subscription.unsubscribe();
        }
        localStorage.removeItem(ownerKey);
        localStorage.removeItem(syncedAtKey);
        setEnabled(false);
        toast.success('Notifications turned off on this device.', { id: 'push-settings' });
        return;
      }
      // Request permission directly from the click so browsers recognize the user gesture.
      if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
        toast.info('Allow notifications in your browser or device settings, then try again.', { id: 'push-settings' });
        return;
      }
      const token = await getToken();
      if (!token) throw new Error('Sign in again to manage notifications.');
      const { data: { publicKey } } = await client.fetchQuery<z.infer<typeof pushConfig>>({
        queryKey: ['push-config', userId],
        staleTime: (query) => query.state.data?.data.publicKey ? 5 * 60_000 : 0,
        queryFn: ({ signal }) => apiRequest('/notifications/push-config', token, pushConfig, { signal })
      });
      if (!publicKey) {
        toast.info('Workspace push notifications have not been configured.', { id: 'push-settings' });
        return;
      }
      if (!mounted.current) return;
      await clearPushForOtherAccount(userId);
      await registerPushWorker();
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription()
        ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(publicKey) });
      if (!mounted.current) { await subscription.unsubscribe(); return; }
      await saveSubscription(subscription, token);
      if (!mounted.current) { await subscription.unsubscribe(); return; }
      localStorage.setItem(ownerKey, userId);
      localStorage.setItem(syncedAtKey, String(Date.now()));
      setEnabled(true);
      toast.success('Notifications enabled on this device.', { id: 'push-settings' });
    } catch {
      if (mounted.current) toast.error(enabled ? 'Could not turn off notifications. Try again.' : 'Could not enable notifications. Try again.', { id: 'push-settings' });
    } finally {
      inFlight.current = false;
      if (mounted.current) setPending(false);
    }
  }

  const label = pending ? 'Updating notifications' : enabled ? 'Turn off notifications on this device' : 'Enable notifications on this device';
  return <Tooltip label={label}>
    <Button variant="ghost" size="icon" className="workspace-push-trigger" aria-label="Push notifications"
      aria-pressed={enabled} aria-busy={pending} aria-disabled={pending} onClick={() => void toggle()}>
      {pending ? <Spinner /> : enabled ? <Bell size={17} aria-hidden="true" /> : <BellOff size={17} aria-hidden="true" />}
    </Button>
  </Tooltip>;
}
