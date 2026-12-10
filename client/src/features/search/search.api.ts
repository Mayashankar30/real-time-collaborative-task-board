import { z } from 'zod'
import type { SearchResponse } from '@syncboard/shared'
import { fetchApi } from '../offline/api-connectivity'

const searchResultSchema = z.object({
  type: z.enum(['workspace', 'board', 'list', 'card']),
  id: z.string(),
  title: z.string(),
  snippet: z.string().nullable(),
  workspace: z.object({ id: z.string(), name: z.string() }),
  board: z.object({ id: z.string(), name: z.string() }).nullable(),
  list: z.object({ id: z.string(), name: z.string() }).nullable(),
  navigationUrl: z.string(),
})

const searchResponseSchema = z.object({
  results: z.array(searchResultSchema),
  nextCursor: z.string().nullable(),
})

export async function searchSyncBoard(input: {
  query: string
  workspaceId?: string
  boardId?: string
  assigneeId?: string
  priority?: string
  cursor?: string
}): Promise<SearchResponse> {
  const params = new URLSearchParams({ q: input.query, limit: '20' })
  if (input.workspaceId) params.set('workspaceId', input.workspaceId)
  if (input.boardId) params.set('boardId', input.boardId)
  if (input.assigneeId) params.set('assigneeId', input.assigneeId)
  if (input.priority) params.set('priority', input.priority)
  if (input.cursor) params.set('cursor', input.cursor)

  const response = await fetchApi(`/api/search?${params.toString()}`, {
    credentials: 'include',
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      typeof payload === 'object' &&
      payload !== null &&
      'error' in payload &&
      typeof payload.error === 'string'
        ? payload.error
        : 'Search could not be completed.'
    throw new Error(message)
  }
  const parsed = searchResponseSchema.safeParse(payload)
  if (!parsed.success) throw new Error('The server returned an invalid search response.')
  return {
    results: parsed.data.results.map((result) => ({
      type: result.type,
      id: result.id,
      title: result.title,
      snippet: result.snippet ?? null,
      workspace: result.workspace,
      board: result.board ?? null,
      list: result.list ?? null,
      navigationUrl: result.navigationUrl,
    })),
    nextCursor: parsed.data.nextCursor ?? null,
  }
}
