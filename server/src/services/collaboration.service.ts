import { Activity } from '../models/activity.model.js'
import { Notification } from '../models/notification.model.js'
import {
  broadcastActivity,
  broadcastUnreadNotificationCount,
  deliverNotification,
} from '../realtime/socket.server.js'
import type { RealtimeActivity, RealtimeNotification } from '@syncboard/shared'

export type CollaborationAction =
  | 'board.created'
  | 'board.updated'
  | 'board.deleted'
  | 'list.created'
  | 'list.updated'
  | 'list.reordered'
  | 'list.deleted'
  | 'card.created'
  | 'card.updated'
  | 'card.moved'
  | 'card.deleted'
  | 'card.assigned'
  | 'card.unassigned'
  | 'workspace.member_invited'
  | 'workspace.member_removed'
  | 'workspace.role_changed'

export type NotificationType =
  'card.assigned' | 'card.updated' | 'workspace.invitation' | 'workspace.role_changed'

interface ActivityInput {
  eventKey: string
  workspaceId: string
  boardId?: string | null
  actorId: string
  actorName: string
  action: CollaborationAction
  targetType: 'workspace' | 'board' | 'list' | 'card' | 'member'
  targetId?: string | null
  details: string
  notifications?: Array<{
    recipientId: string
    type: NotificationType
    message: string
    relatedEntityId?: string | null
  }>
}

function activityPayload(activity: {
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
}): RealtimeActivity {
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

function notificationPayload(notification: {
  _id: { toString(): string }
  workspaceId?: { toString(): string } | null
  type: NotificationType
  message: string
  relatedEntityId?: { toString(): string } | null
  readAt?: Date | null
  createdAt: Date
}): RealtimeNotification {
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

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000
}

async function persistActivity(
  input: ActivityInput,
): Promise<{ activity: RealtimeActivity; created: boolean }> {
  try {
    const [activity] = await Activity.create([
      {
        eventKey: input.eventKey,
        workspaceId: input.workspaceId,
        boardId: input.boardId ?? null,
        actorId: input.actorId,
        actorName: input.actorName,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        details: input.details,
      },
    ])
    return { activity: activityPayload(activity), created: true }
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error
    const existing = await Activity.findOne({ eventKey: input.eventKey }).lean()
    if (!existing) throw error
    return { activity: activityPayload(existing), created: false }
  }
}

async function persistNotification(
  activity: RealtimeActivity,
  input: NonNullable<ActivityInput['notifications']>[number],
  eventKey: string,
): Promise<void> {
  try {
    const [notification] = await Notification.create([
      {
        eventKey,
        recipientId: input.recipientId,
        workspaceId: activity.workspaceId,
        type: input.type,
        message: input.message.slice(0, 300),
        relatedEntityId: input.relatedEntityId ?? activity.targetId,
      },
    ])
    const unreadCount = await Notification.countDocuments({
      recipientId: input.recipientId,
      readAt: null,
    })
    deliverNotification(input.recipientId, notificationPayload(notification), unreadCount)
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      console.error(
        `Could not persist collaboration notification (${error instanceof Error ? error.name : 'unknown error'}).`,
      )
      return
    }

    try {
      const notification = await Notification.findOne({
        eventKey,
        recipientId: input.recipientId,
      }).lean()
      if (!notification) return
      const unreadCount = await Notification.countDocuments({
        recipientId: input.recipientId,
        readAt: null,
      })
      broadcastUnreadNotificationCount(input.recipientId, unreadCount)
    } catch (lookupError) {
      console.error(
        `Could not refresh notification count (${lookupError instanceof Error ? lookupError.name : 'unknown error'}).`,
      )
    }
  }
}

export async function publishCollaborationActivity(input: ActivityInput): Promise<void> {
  try {
    const { activity, created } = await persistActivity(input)
    if (created) broadcastActivity(input.workspaceId, activity)
    const recipients = new Map(
      (input.notifications ?? [])
        .filter((notification) => notification.recipientId !== input.actorId)
        .map((notification) => [notification.recipientId, notification]),
    )
    await Promise.all(
      [...recipients.entries()].map(([recipientId, notification]) =>
        persistNotification(activity, notification, `${input.eventKey}:${recipientId}`),
      ),
    )
  } catch (error) {
    console.error(
      `Could not persist collaboration activity (${error instanceof Error ? error.name : 'unknown error'}).`,
    )
  }
}
