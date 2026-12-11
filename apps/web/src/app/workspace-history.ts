import { useEffect, useSyncExternalStore } from 'react';
import { useRouter } from '@tanstack/react-router';
import type { AdminSection } from '../features/admin/dashboard.js';
import type { DashboardEventTab } from '../features/admin/events.js';

export type WorkspaceView =
  | { role: 'ADMIN'; section: AdminSection; invoiceEventId?: string;
      eventEntry?: { id: string; tab: DashboardEventTab; source: 'list' | 'dashboard' | 'notification' } }
  | { role: 'DRIVER'; eventId: string };

declare module '@tanstack/react-router' {
  interface HistoryState {
    workspaceView?: WorkspaceView;
    workspaceHasPrevious?: boolean;
  }
}

export function useWorkspaceHistory() {
  const { history } = useRouter();
  const state = useSyncExternalStore(history.subscribe, () => history.location.state);
  const canGoBack = Boolean(state.workspaceHasPrevious && history.canGoBack());

  function open(view: WorkspaceView, replace = false) {
    const { href, state } = history.location;
    if (replace) history.replace(href, { workspaceView: view, workspaceHasPrevious: state.workspaceHasPrevious });
    else history.push(href, { workspaceView: view, workspaceHasPrevious: true });
  }

  return { view: state.workspaceView, canGoBack, open, back: history.back };
}

export function useInstalledBackSwipe(enabled: boolean, onBack: () => void) {
  useEffect(() => {
    const installed = window.matchMedia('(display-mode: standalone)').matches ||
      ('standalone' in navigator && navigator.standalone === true);
    const main = document.getElementById('workspace-main');
    if (!installed || !enabled || !main) return;

    let start: { id: number; x: number; y: number } | undefined;
    const blocked = () => document.querySelector('dialog[open], [aria-modal="true"], #workspace-main form[aria-busy="true"]');
    function begin(event: TouchEvent) {
      start = undefined;
      if (event.touches.length !== 1 || blocked()) return;
      const touch = event.touches[0];
      // Leave the physical edge to the operating system.
      if (!touch || touch.clientX < 16 || touch.clientX > 44) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="tablist"], .table-scroll, .inventory-table-wrap')) return;
      start = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    }
    function move(event: TouchEvent) {
      if (!start) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch?.identifier !== start.id) {
        start = undefined;
        return;
      }
      const dx = touch.clientX - start.x;
      const dy = Math.abs(touch.clientY - start.y);
      if (dx < -12 || dy > 16 && dy >= dx) start = undefined;
      else if (dx > 16 && dx > dy * 1.5 && event.cancelable) event.preventDefault();
    }
    function finish(event: TouchEvent) {
      const origin = start;
      start = undefined;
      if (!origin || blocked()) return;
      const touch = event.changedTouches[0];
      if (touch?.identifier !== origin.id) return;
      const dx = touch.clientX - origin.x;
      if (dx < 72 || dx < Math.abs(touch.clientY - origin.y) * 1.5) return;
      if (event.cancelable) event.preventDefault();
      onBack();
    }
    function cancel() { start = undefined; }
    main.addEventListener('touchstart', begin, { passive: true });
    main.addEventListener('touchmove', move, { passive: false });
    main.addEventListener('touchend', finish);
    main.addEventListener('touchcancel', cancel);
    return () => {
      main.removeEventListener('touchstart', begin);
      main.removeEventListener('touchmove', move);
      main.removeEventListener('touchend', finish);
      main.removeEventListener('touchcancel', cancel);
    };
  }, [enabled, onBack]);
}
