import { z } from 'zod'
import { fetchApi } from '../offline/api-connectivity'

const notificationSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullable(),
  type: z.enum(['card.assigned', 'card.updated', 'workspace.invitation', 'workspace.role_changed']),
  message: z.string(),
  relatedEntityId: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
})

const notificationsResponseSchema = z.object({
  notifications: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
})

export type NotificationItem = z.infer<typeof notificationSchema>

async function request<T>(path: string, schema: z.ZodType<T>, method = 'GET'): Promise<T> {
  const response = await fetchApi(path, {
    method,
    credentials: 'include',
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'PATCH' ? '{}' : undefined,
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof payload.error === 'string'
        ? payload.error
        : 'Unable to load notifications.'
    throw new Error(error)
  }
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new Error('The server returned an invalid notifications response.')
  return parsed.data
}

export async function fetchNotifications(cursor?: string) {
  const params = new URLSearchParams({ limit: '20' })
  if (cursor) params.set('cursor', cursor)
  return request(`/api/notifications?${params.toString()}`, notificationsResponseSchema)
}

export async function fetchUnreadNotificationCount(): Promise<number> {
  const result = await request(
    '/api/notifications/unread-count',
    z.object({ unreadCount: z.number().int().nonnegative() }),
  )
  return result.unreadCount
}

export async function markNotificationReadRequest(id: string) {
  return request(
    `/api/notifications/${encodeURIComponent(id)}/read`,
    z.object({ notification: notificationSchema, unreadCount: z.number().int().nonnegative() }),
    'PATCH',
  )
}

export async function markAllNotificationsReadRequest() {
  return request('/api/notifications/read-all', z.object({ unreadCount: z.literal(0) }), 'PATCH')
}
