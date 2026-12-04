import { Route as rootRoute } from './routes/__root';
import { Route as indexRoute } from './routes/index';
import { signInRoute, signUpRoute } from './routes/auth';
import { notificationRoute, notificationsRoute } from './routes/notification';

export const routeTree = rootRoute.addChildren([indexRoute, signInRoute, signUpRoute, notificationRoute, notificationsRoute]);
