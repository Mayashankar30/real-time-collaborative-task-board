import { Router } from 'express'
import { requireAuthentication } from '../middleware/auth.middleware.js'
import {
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
  unreadNotificationCountController,
} from '../controllers/activity.controller.js'
import { requireTrustedOrigin } from '../middleware/trusted-origin.middleware.js'

export const notificationsRouter = Router()

notificationsRouter.use(requireAuthentication)
notificationsRouter.get('/', listNotificationsController)
notificationsRouter.get('/unread-count', unreadNotificationCountController)
notificationsRouter.patch('/read-all', requireTrustedOrigin, markAllNotificationsReadController)
notificationsRouter.patch(
  '/:notificationId/read',
  requireTrustedOrigin,
  markNotificationReadController,
)
