import { z } from 'zod'
import { fetchApi } from '../offline/api-connectivity'

const activitySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  boardId: z.string().nullable(),
  actorId: z.string(),
  actorName: z.string(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  details: z.string(),
  createdAt: z.string(),
})

export type ActivityItem = z.infer<typeof activitySchema>

const activityPageSchema = z.object({
  activities: z.array(activitySchema),
  nextCursor: z.string().nullable(),
})

export async function fetchActivity(workspaceId: string, boardId?: string, cursor?: string) {
  const params = new URLSearchParams({ limit: '20' })
  if (boardId) params.set('boardId', boardId)
  if (cursor) params.set('cursor', cursor)
  let response: Response
  try {
    response = await fetchApi(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/activities?${params.toString()}`,
      { credentials: 'include' },
    )
  } catch {
    throw new Error('Activity history is unavailable while offline.')
  }
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof payload.error === 'string'
        ? payload.error
        : 'Unable to load activity history.'
    throw new Error(message)
  }
  const result = activityPageSchema.safeParse(payload)
  if (!result.success) throw new Error('The server returned an invalid activity response.')
  return result.data
}
