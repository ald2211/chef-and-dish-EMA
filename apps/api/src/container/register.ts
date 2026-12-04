import { createContainer, asClass, asFunction } from 'awilix';
import { databaseReady } from '../infrastructure/database/mongoose.js';
import { logger } from '../shared/logging/logger.js';
import { MongooseStockUnitOfWork } from '../modules/inventory/infrastructure/mongoose-stock-unit-of-work.js';
import { MongooseEventRepository } from '../modules/events/infrastructure/mongoose-event-repository.js';
import { MongooseUserRepository } from '../modules/identity/infrastructure/mongoose-user-repository.js';
import { MongooseInvoiceRepository } from '../modules/billing/infrastructure/mongoose-invoice-repository.js';
import { env } from '../shared/config/env.js';
import { WorkspacePush } from '../modules/notifications/application/workspace-push.js';
import { MongoosePushSubscriptionRepository } from '../modules/notifications/infrastructure/mongoose-push-subscriptions.js';
import { createBrowserPush } from '../modules/notifications/infrastructure/browser-push.js';

export const container = createContainer();
container.register({
  logger: asFunction(() => logger).singleton(),
  databaseReady: asFunction(() => databaseReady).singleton(),
  stockUnitOfWork: asFunction(() => new MongooseStockUnitOfWork()).singleton(),
  eventRepository: asClass(MongooseEventRepository).singleton(),
  userRepository: asClass(MongooseUserRepository).singleton(),
  invoiceRepository: asClass(MongooseInvoiceRepository).singleton(),
  pushSubscriptions: asClass(MongoosePushSubscriptionRepository).singleton(),
  workspacePush: asFunction(() => new WorkspacePush(
    env.webPushConfigured ? createBrowserPush({
      subject: env.WEB_PUSH_SUBJECT, publicKey: env.WEB_PUSH_PUBLIC_KEY, privateKey: env.WEB_PUSH_PRIVATE_KEY
    }) : undefined,
    container.resolve('pushSubscriptions'),
    container.resolve('userRepository'),
    (requestId, errorName) => logger.warn({ requestId, errorName }, 'Workspace push delivery failed')
  )).singleton()
});
