import type { Request, RequestHandler, Response } from 'express'
import { z } from 'zod'
import { ApiError } from '../errors/api-error.js'
import {
  getUnreadNotificationCount,
  listUserNotifications,
  listWorkspaceActivities,
  markAllUserNotificationsRead,
  markUserNotificationRead,
} from '../services/activity.service.js'
import { broadcastUnreadNotificationCount } from '../realtime/socket.server.js'

const listQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
const activityQuerySchema = listQuerySchema.extend({
  boardId: z
    .string()
    .regex(/^[\da-f]{24}$/i)
    .optional(),
})

function controller(
  action: (request: Request, response: Response) => Promise<void>,
): RequestHandler {
  return (request, response, next) => {
    void action(request, response).catch(next)
  }
}

function authenticatedUserId(request: Request): string {
  if (!request.authUser) throw new ApiError(401, 'Authentication required.')
  return request.authUser.id
}

export const listWorkspaceActivitiesController: RequestHandler = controller(
  async (request, response) => {
    const access = request.workspaceAccess
    if (!access) throw new ApiError(500, 'Workspace access was not initialized.')
    const query = activityQuerySchema.safeParse(request.query)
    if (!query.success) throw new ApiError(400, 'Invalid activity query.')
    response.status(200).json({
      ...(await listWorkspaceActivities(access.workspaceId, query.data)),
    })
  },
)

export const listNotificationsController: RequestHandler = controller(async (request, response) => {
  const query = listQuerySchema.safeParse(request.query)
  if (!query.success) throw new ApiError(400, 'Invalid notification query.')
  response.status(200).json(await listUserNotifications(authenticatedUserId(request), query.data))
})

export const unreadNotificationCountController: RequestHandler = controller(
  async (request, response) => {
    const unreadCount = await getUnreadNotificationCount(authenticatedUserId(request))
    response.status(200).json({ unreadCount })
  },
)

export const markNotificationReadController: RequestHandler = controller(
  async (request, response) => {
    const userId = authenticatedUserId(request)
    const notificationId = request.params.notificationId
    if (typeof notificationId !== 'string') throw new ApiError(400, 'Invalid notification ID.')
    const notification = await markUserNotificationRead(userId, notificationId)
    const unreadCount = await getUnreadNotificationCount(userId)
    broadcastUnreadNotificationCount(userId, unreadCount)
    response.status(200).json({ notification, unreadCount })
  },
)

export const markAllNotificationsReadController: RequestHandler = controller(
  async (request, response) => {
    const userId = authenticatedUserId(request)
    await markAllUserNotificationsRead(userId)
    broadcastUnreadNotificationCount(userId, 0)
    response.status(200).json({ unreadCount: 0 })
  },
)
