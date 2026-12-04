interface NotificationSearch {
  notificationEvent?: string;
  notificationTab?: 'reconciliation';
  notice?: 'assignment-removed' | 'notification-opened';
}

export function readNotificationSearch(search: string, notificationPage = false): NotificationSearch {
  const params = new URLSearchParams(search);
  const notice = params.get('notice');
  if (notice === 'assignment-removed') return { notice };
  const id = params.get('notificationEvent') ?? (notificationPage ? params.get('eventId') : null);
  if (id && /^[0-9a-f]{24}$/i.test(id)) {
    const tab = params.get('notificationTab') ?? (notificationPage ? params.get('tab') : null);
    return { notificationEvent: id.toLowerCase(), ...(tab === 'reconciliation' && { notificationTab: tab }) };
  }
  return notificationPage || notice === 'notification-opened' ? { notice: 'notification-opened' } : {};
}
