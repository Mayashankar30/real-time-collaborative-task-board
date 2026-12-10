import { z } from 'zod'
import { ApiError } from '../errors/api-error.js'
import { Activity } from '../models/activity.model.js'
import { Notification } from '../models/notification.model.js'

const objectIdPattern = /^[\da-f]{24}$/i
const idSchema = z.string().regex(objectIdPattern)

function activitySummary(activity: {
  _id: { toString(): string }
  workspaceId: { toString(): string }
  boardId?: { toString(): string } | null
  actorId: { toString(): string }
  actorName: string
  action: string
  targetType: string
  targetId?: { toString(): string } | null
  details: string
  createdAt: Date
}) {
  return {
    id: activity._id.toString(),
    workspaceId: activity.workspaceId.toString(),
    boardId: activity.boardId?.toString() ?? null,
    actorId: activity.actorId.toString(),
    actorName: activity.actorName,
    action: activity.action,
    targetType: activity.targetType,
    targetId: activity.targetId?.toString() ?? null,
    details: activity.details,
    createdAt: activity.createdAt.toISOString(),
  }
}

function notificationSummary(notification: {
  _id: { toString(): string }
  workspaceId?: { toString(): string } | null
  type: string
  message: string
  relatedEntityId?: { toString(): string } | null
  readAt?: Date | null
  createdAt: Date
}) {
  return {
    id: notification._id.toString(),
    workspaceId: notification.workspaceId?.toString() ?? null,
    type: notification.type,
    message: notification.message,
    relatedEntityId: notification.relatedEntityId?.toString() ?? null,
    readAt: notification.readAt?.toISOString() ?? null,
    createdAt: notification.createdAt.toISOString(),
  }
}

export async function listWorkspaceActivities(
  workspaceId: string,
  input: { boardId?: string; cursor?: string; limit: number },
) {
  const filter: Record<string, unknown> = { workspaceId }
  if (input.boardId) filter.boardId = input.boardId

  if (input.cursor) {
    if (!idSchema.safeParse(input.cursor).success)
      throw new ApiError(400, 'Invalid activity cursor.')
    const cursorQuery: Record<string, unknown> = { _id: input.cursor, workspaceId }
    if (input.boardId) cursorQuery.boardId = input.boardId
    const cursorActivity = await Activity.findOne(cursorQuery).select('_id createdAt').lean()
    if (!cursorActivity) throw new ApiError(400, 'Invalid activity cursor.')
    filter.$or = [
      { createdAt: { $lt: cursorActivity.createdAt } },
      { createdAt: cursorActivity.createdAt, _id: { $lt: cursorActivity._id } },
    ]
  }

  const activities = await Activity.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(input.limit + 1)
    .lean()
  const hasMore = activities.length > input.limit
  const page = hasMore ? activities.slice(0, input.limit) : activities

  return {
    activities: page.map(activitySummary),
    nextCursor: hasMore ? (page.at(-1)?._id.toString() ?? null) : null,
  }
}

export async function listUserNotifications(
  userId: string,
  input: { cursor?: string; limit: number },
) {
  const filter: Record<string, unknown> = { recipientId: userId }

  if (input.cursor) {
    if (!idSchema.safeParse(input.cursor).success)
      throw new ApiError(400, 'Invalid notification cursor.')
    const cursorNotification = await Notification.findOne({
      _id: input.cursor,
      recipientId: userId,
    })
      .select('_id createdAt')
      .lean()
    if (!cursorNotification) throw new ApiError(400, 'Invalid notification cursor.')
    filter.$or = [
      { createdAt: { $lt: cursorNotification.createdAt } },
      { createdAt: cursorNotification.createdAt, _id: { $lt: cursorNotification._id } },
    ]
  }

  const notifications = await Notification.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(input.limit + 1)
    .lean()
  const hasMore = notifications.length > input.limit
  const page = hasMore ? notifications.slice(0, input.limit) : notifications

  return {
    notifications: page.map(notificationSummary),
    nextCursor: hasMore ? (page.at(-1)?._id.toString() ?? null) : null,
  }
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  return Notification.countDocuments({ recipientId: userId, readAt: null })
}

export async function markUserNotificationRead(userId: string, notificationId: string) {
  if (!idSchema.safeParse(notificationId).success) {
    throw new ApiError(400, 'Invalid notification ID.')
  }
  const notification = await Notification.findOneAndUpdate(
    { _id: notificationId, recipientId: userId, readAt: null },
    { $set: { readAt: new Date() } },
    { returnDocument: 'after' },
  ).lean()
  if (notification) return notificationSummary(notification)

  const existing = await Notification.findOne({ _id: notificationId, recipientId: userId }).lean()
  if (!existing) throw new ApiError(404, 'Notification not found.')
  return notificationSummary(existing)
}

export async function markAllUserNotificationsRead(userId: string): Promise<void> {
  await Notification.updateMany(
    { recipientId: userId, readAt: null },
    { $set: { readAt: new Date() } },
  )
}
