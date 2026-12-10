import { z } from 'zod'
import { getRealtimeSocket } from '../realtime/socket.service'
import { fetchApi, isTransientApiFailure } from '../offline/api-connectivity'
import {
  cacheBoard,
  cacheBoardSummaries,
  getCachedBoard,
  getCachedBoardSummaries,
} from '../offline/offline.database'
import { useAuthStore } from '../auth/auth.store'
import { useOfflineStore } from '../offline/offline.store'

const dateSchema = z.string()

const cardSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  listId: z.string(),
  assigneeId: z.string().nullable(),
  assignee: z.object({ id: z.string(), email: z.string(), displayName: z.string() }).nullable(),
  dueDate: dateSchema.nullable(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']),
  labels: z.array(z.string()),
  position: z.number(),
  version: z.number().int().positive(),
  syncStatus: z.enum(['pending', 'syncing', 'failed', 'conflict']).optional(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const listSchema = z.object({
  id: z.string(),
  title: z.string(),
  boardId: z.string(),
  position: z.number(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const boardSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  position: z.number(),
  createdAt: dateSchema,
  updatedAt: dateSchema,
})

const boardSchema = boardSummarySchema.extend({
  lists: z.array(listSchema.extend({ cards: z.array(cardSchema) })),
})

export type BoardSummary = z.infer<typeof boardSummarySchema>
export type BoardList = z.infer<typeof listSchema> & { cards: BoardCard[] }
export type BoardCard = z.infer<typeof cardSchema>
export type BoardDetails = z.infer<typeof boardSchema>
export type CardPriority = BoardCard['priority']
export interface CardInput {
  title: string
  description: string
  assigneeId: string | null
  dueDate: string | null
  priority: CardPriority
  labels: string[]
}

const errorSchema = z.object({ error: z.string() })
const conflictSchema = z.object({
  error: z.string(),
  currentCard: cardSchema,
})

export class BoardApiError extends Error {
  public readonly status: number
  public readonly currentCard: BoardCard | null

  constructor(message: string, status: number, currentCard: BoardCard | null = null) {
    super(message)
    this.name = 'BoardApiError'
    this.status = status
    this.currentCard = currentCard
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T> | null,
  options: { method?: string; body?: object } = {},
): Promise<T | undefined> {
  const headers: Record<string, string> = {}
  if (options.body) headers['Content-Type'] = 'application/json'
  if (options.method && options.method !== 'GET') {
    const socket = getRealtimeSocket()
    if (socket.connected) headers['X-SyncBoard-Socket-Id'] = socket.id
  }

  const response = await fetchApi(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: Object.keys(headers).length ? headers : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const parsedError = errorSchema.safeParse(payload)
    const conflict = response.status === 409 ? conflictSchema.safeParse(payload) : null
    throw new BoardApiError(
      parsedError.success ? parsedError.data.error : 'The request could not be completed.',
      response.status,
      conflict?.success ? conflict.data.currentCard : null,
    )
  }
  if (!schema) return undefined

  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new BoardApiError('The server returned an unexpected response.', response.status)
  }
  return parsed.data
}

function workspaceBoardsPath(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/boards`
}

function boardPath(workspaceId: string, boardId: string): string {
  return `${workspaceBoardsPath(workspaceId)}/${encodeURIComponent(boardId)}`
}

export async function fetchBoards(workspaceId: string): Promise<BoardSummary[]> {
  const userId = useAuthStore.getState().user?.id
  try {
    const result = await request(
      workspaceBoardsPath(workspaceId),
      z.object({ boards: z.array(boardSummarySchema) }),
    )
    if (userId) {
      try {
        await cacheBoardSummaries(userId, workspaceId, result!.boards)
        useOfflineStore.getState().setStorageError(null)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(error instanceof Error ? error.message : 'Unable to cache boards.')
      }
    }
    return result!.boards
  } catch (error) {
    if (userId && isOfflineApiError(error)) {
      try {
        const cached = await getCachedBoardSummaries(userId, workspaceId)
        if (cached) return cached
      } catch (storageError) {
        useOfflineStore
          .getState()
          .setStorageError(
            storageError instanceof Error ? storageError.message : 'Unable to read cached boards.',
          )
      }
    }
    throw error
  }
}

export async function fetchBoard(workspaceId: string, boardId: string): Promise<BoardDetails> {
  const userId = useAuthStore.getState().user?.id
  try {
    const result = await request(boardPath(workspaceId, boardId), z.object({ board: boardSchema }))
    if (userId) {
      try {
        await cacheBoard(userId, workspaceId, result!.board)
        useOfflineStore.getState().setStorageError(null)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(error instanceof Error ? error.message : 'Unable to cache this board.')
      }
    }
    return result!.board
  } catch (error) {
    if (userId && isOfflineApiError(error)) {
      try {
        const cached = await getCachedBoard(userId, workspaceId, boardId)
        if (cached) return cached
      } catch (storageError) {
        useOfflineStore
          .getState()
          .setStorageError(
            storageError instanceof Error
              ? storageError.message
              : 'Unable to read this cached board.',
          )
      }
    }
    throw error
  }
}

function isOfflineApiError(error: unknown): boolean {
  return isTransientApiFailure(error) || (error instanceof BoardApiError && error.status >= 500)
}

export async function createBoard(
  workspaceId: string,
  input: { title: string; description: string },
): Promise<BoardSummary> {
  const result = await request(
    workspaceBoardsPath(workspaceId),
    z.object({ board: boardSummarySchema }),
    { method: 'POST', body: input },
  )
  return result!.board
}

export async function updateBoard(
  workspaceId: string,
  boardId: string,
  input: { title?: string; description?: string },
): Promise<BoardSummary> {
  const result = await request(
    boardPath(workspaceId, boardId),
    z.object({ board: boardSummarySchema }),
    {
      method: 'PATCH',
      body: input,
    },
  )
  return result!.board
}

export async function deleteBoard(workspaceId: string, boardId: string): Promise<void> {
  await request(boardPath(workspaceId, boardId), null, { method: 'DELETE' })
}

export async function createList(
  workspaceId: string,
  boardId: string,
  title: string,
): Promise<BoardList> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/lists`,
    z.object({ list: listSchema }),
    { method: 'POST', body: { title } },
  )
  return { ...result!.list, cards: [] }
}

export async function updateList(
  workspaceId: string,
  boardId: string,
  listId: string,
  title: string,
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}`, null, {
    method: 'PATCH',
    body: { title },
  })
}

export async function deleteList(
  workspaceId: string,
  boardId: string,
  listId: string,
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}`, null, {
    method: 'DELETE',
  })
}

export async function reorderLists(
  workspaceId: string,
  boardId: string,
  listIds: string[],
): Promise<void> {
  await request(`${boardPath(workspaceId, boardId)}/lists/reorder`, null, {
    method: 'PATCH',
    body: { listIds },
  })
}

export async function createCard(
  workspaceId: string,
  boardId: string,
  listId: string,
  input: CardInput,
  clientMutationId?: string,
): Promise<BoardCard> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/lists/${encodeURIComponent(listId)}/cards`,
    z.object({ card: cardSchema }),
    { method: 'POST', body: { ...input, ...(clientMutationId ? { clientMutationId } : {}) } },
  )
  return result!.card
}

export async function updateCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
  input: Partial<CardInput>,
  expectedVersion: number,
): Promise<BoardCard> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}`,
    z.object({ card: cardSchema }),
    {
      method: 'PATCH',
      body: { ...input, expectedVersion },
    },
  )
  return result!.card
}

export async function deleteCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
  expectedVersion: number,
): Promise<BoardCard[]> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}`,
    z.object({ updatedCards: z.array(cardSchema) }),
    { method: 'DELETE', body: { expectedVersion } },
  )
  return result!.updatedCards
}

export async function moveCard(
  workspaceId: string,
  boardId: string,
  cardId: string,
  listId: string,
  position: number,
  expectedVersion: number,
): Promise<BoardCard[]> {
  const result = await request(
    `${boardPath(workspaceId, boardId)}/cards/${encodeURIComponent(cardId)}/move`,
    z.object({ updatedCards: z.array(cardSchema) }),
    { method: 'PATCH', body: { listId, position, expectedVersion } },
  )
  return result!.updatedCards
}

export function getBoardErrorMessage(error: unknown): string {
  return error instanceof BoardApiError
    ? error.message
    : 'Unable to reach SyncBoard. Check your connection and try again.'
}
