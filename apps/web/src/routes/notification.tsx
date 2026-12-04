import { createRoute, Navigate, useLocation } from '@tanstack/react-router';
import { readNotificationSearch } from '../features/notifications/notification-link.js';
import { Route as rootRoute } from './__root';

export const notificationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notification',
  component: NotificationRedirect
});

export const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  component: NotificationRedirect
});

function NotificationRedirect() {
  const search = useLocation({ select: (location) => location.searchStr });
  return <Navigate to="/" search={readNotificationSearch(search, true)} replace />;
}
