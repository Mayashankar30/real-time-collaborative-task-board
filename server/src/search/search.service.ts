import { createHash } from 'node:crypto'
import type { Types } from 'mongoose'
import type { SearchResponse, SearchResult, SearchResultType } from '@syncboard/shared'
import { ApiError } from '../errors/api-error.js'
import { Board } from '../models/board.model.js'
import { Card } from '../models/card.model.js'
import { List } from '../models/list.model.js'
import { Workspace } from '../models/workspace.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { getWorkspaceAccessForUser } from '../services/workspace-access.service.js'
import type { WorkspaceRole } from '../workspaces/workspace.types.js'
import type { SearchQuery } from './search.schemas.js'

const resultTypes: SearchResultType[] = ['workspace', 'board', 'list', 'card']
const objectIdPattern = /^[\da-f]{24}$/i

interface SearchWorkspace {
  _id: Types.ObjectId
  name: string
  description: string
  ownerId: Types.ObjectId
  role: WorkspaceRole
}

interface SearchBoard {
  _id: Types.ObjectId
  name: string
  workspaceId: Types.ObjectId
  description?: string
}

interface SearchList {
  _id: Types.ObjectId
  name: string
  boardId: Types.ObjectId
}

interface SearchCursor {
  version: 1
  type: SearchResultType
  id: string
  filterKey: string
}

function filterKey(userId: string, input: SearchQuery): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        userId,
        query: input.q,
        workspaceId: input.workspaceId ?? null,
        boardId: input.boardId ?? null,
        assigneeId: input.assigneeId ?? null,
        priority: input.priority ?? null,
      }),
    )
    .digest('hex')
}

function encodeCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

function decodeCursor(cursor: string, expectedFilterKey: string): SearchCursor {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      typeof value !== 'object' ||
      value === null ||
      !('version' in value) ||
      value.version !== 1 ||
      !('type' in value) ||
      typeof value.type !== 'string' ||
      !resultTypes.includes(value.type as SearchResultType) ||
      !('id' in value) ||
      typeof value.id !== 'string' ||
      !objectIdPattern.test(value.id) ||
      !('filterKey' in value) ||
      value.filterKey !== expectedFilterKey
    ) {
      throw new Error('Invalid search cursor.')
    }

    return value as SearchCursor
  } catch {
    throw new ApiError(400, 'Invalid search cursor.')
  }
}

function makeSnippet(text: string | null | undefined, query: string): string | null {
  const value = text?.trim()
  if (!value) return null

  const terms = query
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 1)
    .sort((left, right) => right.length - left.length)
  const lowerValue = value.toLocaleLowerCase()
  const matchPosition = terms.reduce((current, term) => {
    const position = lowerValue.indexOf(term.toLocaleLowerCase())
    return position >= 0 && (current < 0 || position < current) ? position : current
  }, -1)
  if (matchPosition < 0) return null
  const start = matchPosition > 60 ? matchPosition - 60 : 0
  const end = Math.min(value.length, start + 180)
  const snippet = `${start > 0 ? '…' : ''}${value.slice(start, end).trim()}${end < value.length ? '…' : ''}`
  return snippet || null
}

function createResult(
  type: SearchResultType,
  id: Types.ObjectId,
  title: string,
  snippet: string | null,
  workspace: { id: string; name: string },
  board: { id: string; name: string } | null,
  list: { id: string; name: string } | null,
  navigationUrl: string,
): SearchResult {
  return {
    type,
    id: id.toString(),
    title,
    snippet,
    workspace,
    board,
    list,
    navigationUrl,
  }
}

async function getAccessibleWorkspaces(
  userId: string,
  requestedWorkspaceId?: string,
): Promise<SearchWorkspace[]> {
  if (requestedWorkspaceId) {
    const access = await getWorkspaceAccessForUser(requestedWorkspaceId, userId)
    if (!access) throw new ApiError(404, 'Workspace not found.')
    const workspace = await Workspace.findById(requestedWorkspaceId)
      .select('_id name description ownerId')
      .lean()
    return workspace ? [{ ...workspace, role: access.role }] : []
  }

  const memberships = await WorkspaceMember.find({ userId, status: 'active' })
    .select('workspaceId role')
    .lean()
  const memberWorkspaceIds = memberships.map((membership) => membership.workspaceId)
  const memberRolesByWorkspaceId = new Map(
    memberships.map((membership) => [membership.workspaceId.toString(), membership.role]),
  )
  const [ownedWorkspaces, memberWorkspaces] = await Promise.all([
    Workspace.find({ ownerId: userId }).select('_id name description ownerId').lean(),
    memberWorkspaceIds.length
      ? Workspace.find({ _id: { $in: memberWorkspaceIds }, ownerId: { $ne: userId } })
          .select('_id name description ownerId')
          .lean()
      : Promise.resolve([]),
  ])
  return [
    ...ownedWorkspaces.map((workspace) => ({ ...workspace, role: 'Owner' as const })),
    ...memberWorkspaces.flatMap((workspace) => {
      const role = memberRolesByWorkspaceId.get(workspace._id.toString())
      return role ? [{ ...workspace, role }] : []
    }),
  ]
}

export async function searchEntities(userId: string, input: SearchQuery): Promise<SearchResponse> {
  const workspaces = await getAccessibleWorkspaces(userId, input.workspaceId)
  const workspaceIds = workspaces.map((workspace) => workspace._id)
  const workspacesById = new Map(
    workspaces.map((workspace) => [
      workspace._id.toString(),
      { id: workspace._id.toString(), name: workspace.name },
    ]),
  )

  if (input.boardId && workspaceIds.length === 0) {
    throw new ApiError(404, 'Board not found.')
  }

  const selectedBoard = input.boardId
    ? await Board.findOne({ _id: input.boardId, workspaceId: { $in: workspaceIds } })
        .select('_id name workspaceId description')
        .lean()
    : null
  if (input.boardId && !selectedBoard) throw new ApiError(404, 'Board not found.')

  const boards: SearchBoard[] = selectedBoard
    ? [selectedBoard]
    : workspaceIds.length
      ? await Board.find({ workspaceId: { $in: workspaceIds } })
          .select('_id name workspaceId description')
          .lean()
      : []
  const boardIds = boards.map((board) => board._id)
  const boardsById = new Map(
    boards.map((board) => [board._id.toString(), { id: board._id.toString(), name: board.name }]),
  )
  const boardRecordsById = new Map(boards.map((board) => [board._id.toString(), board]))
  const lists: SearchList[] = boardIds.length
    ? await List.find({ boardId: { $in: boardIds } })
        .select('_id name boardId')
        .lean()
    : []
  const listRecordsById = new Map(lists.map((list) => [list._id.toString(), list]))
  const listsById = new Map(
    lists.map((list) => [list._id.toString(), { id: list._id.toString(), name: list.name }]),
  )
  const viewerWorkspaceIds = new Set(
    workspaces
      .filter((workspace) => workspace.role === 'Viewer')
      .map((workspace) => workspace._id.toString()),
  )
  const viewerListIds = lists
    .filter((list) =>
      viewerWorkspaceIds.has(
        boardRecordsById.get(list.boardId.toString())?.workspaceId.toString() ?? '',
      ),
    )
    .map((list) => list._id)
  const otherListIds = lists
    .filter(
      (list) =>
        !viewerWorkspaceIds.has(
          boardRecordsById.get(list.boardId.toString())?.workspaceId.toString() ?? '',
        ),
    )
    .map((list) => list._id)

  if (input.assigneeId) {
    const assigneeWorkspaceIds = selectedBoard ? [selectedBoard.workspaceId] : workspaceIds
    const isWorkspaceOwner = workspaces.some((workspace) =>
      assigneeWorkspaceIds.some(
        (workspaceId) =>
          workspaceId.toString() === workspace._id.toString() &&
          workspace.ownerId.toString() === input.assigneeId,
      ),
    )
    const isActiveMember =
      assigneeWorkspaceIds.length > 0 &&
      Boolean(
        await WorkspaceMember.exists({
          workspaceId: { $in: assigneeWorkspaceIds },
          userId: input.assigneeId,
          status: 'active',
        }),
      )
    if (!isWorkspaceOwner && !isActiveMember) {
      throw new ApiError(404, 'Assignee not found in accessible workspaces.')
    }
  }

  const key = filterKey(userId, input)
  const cursor = input.cursor ? decodeCursor(input.cursor, key) : null
  const cursorIndex = cursor ? resultTypes.indexOf(cursor.type) : 0
  const cursorAfter = (type: SearchResultType): Record<string, unknown> => {
    const typeIndex = resultTypes.indexOf(type)
    if (typeIndex === cursorIndex && cursor) return { $and: [{ _id: { $gt: cursor.id } }] }
    return {}
  }
  const textSearch = { $text: { $search: input.q } }
  const parentResultsEnabled = !input.assigneeId && !input.priority
  const cardScopes: Record<string, unknown>[] = []
  if (otherListIds.length) {
    cardScopes.push({
      listId: { $in: otherListIds },
      ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
    })
  }
  if (viewerListIds.length && (!input.assigneeId || input.assigneeId === userId)) {
    cardScopes.push({ listId: { $in: viewerListIds }, assigneeId: userId })
  }
  const [workspaceMatches, boardMatches, listMatches, cardMatches] = await Promise.all([
    parentResultsEnabled && cursorIndex <= 0 && workspaceIds.length
      ? Workspace.find({
          _id: { $in: workspaceIds },
          ...textSearch,
          ...cursorAfter('workspace'),
        })
          .select('_id name description ownerId')
          .sort({ _id: 1 })
          .limit(input.limit + 1)
          .lean()
      : Promise.resolve([]),
    parentResultsEnabled && cursorIndex <= 1 && boardIds.length
      ? Board.find({
          _id: { $in: boardIds },
          ...textSearch,
          ...cursorAfter('board'),
        })
          .select('_id name description workspaceId')
          .sort({ _id: 1 })
          .limit(input.limit + 1)
          .lean()
      : Promise.resolve([]),
    parentResultsEnabled && cursorIndex <= 2 && boardIds.length
      ? List.find({
          boardId: { $in: boardIds },
          ...textSearch,
          ...cursorAfter('list'),
        })
          .select('_id name boardId')
          .sort({ _id: 1 })
          .limit(input.limit + 1)
          .lean()
      : Promise.resolve([]),
    cursorIndex <= 3 && cardScopes.length
      ? Card.find({
          $or: cardScopes,
          ...textSearch,
          ...(input.priority ? { priority: input.priority } : {}),
          ...cursorAfter('card'),
        })
          .select('_id title description labels listId')
          .sort({ _id: 1 })
          .limit(input.limit + 1)
          .lean()
      : Promise.resolve([]),
  ])

  const results: SearchResult[] = []
  for (const workspace of workspaceMatches) {
    const workspaceInfo = workspacesById.get(workspace._id.toString())
    if (!workspaceInfo) continue
    results.push(
      createResult(
        'workspace',
        workspace._id,
        workspace.name,
        makeSnippet(workspace.description, input.q),
        workspaceInfo,
        null,
        null,
        `/workspaces/${workspaceInfo.id}/boards`,
      ),
    )
  }
  for (const board of boardMatches) {
    const workspace = workspacesById.get(board.workspaceId.toString())
    const boardInfo = boardsById.get(board._id.toString())
    if (!workspace || !boardInfo) continue
    results.push(
      createResult(
        'board',
        board._id,
        board.name,
        makeSnippet(board.description, input.q),
        workspace,
        boardInfo,
        null,
        `/workspaces/${workspace.id}/boards/${boardInfo.id}`,
      ),
    )
  }
  for (const list of listMatches) {
    const board = boardsById.get(list.boardId.toString())
    const boardRecord = boardRecordsById.get(list.boardId.toString())
    const workspace = boardRecord
      ? workspacesById.get(boardRecord.workspaceId.toString())
      : undefined
    const listInfo = listsById.get(list._id.toString())
    if (!board || !workspace || !listInfo) continue
    const url = new URLSearchParams({ listId: listInfo.id })
    results.push(
      createResult(
        'list',
        list._id,
        list.name,
        null,
        workspace,
        board,
        listInfo,
        `/workspaces/${workspace.id}/boards/${board.id}?${url.toString()}`,
      ),
    )
  }
  for (const card of cardMatches) {
    const list = listsById.get(card.listId.toString())
    const listRecord = listRecordsById.get(card.listId.toString())
    const board = listRecord ? boardsById.get(listRecord.boardId.toString()) : undefined
    const boardRecord = listRecord ? boardRecordsById.get(listRecord.boardId.toString()) : undefined
    const workspace = boardRecord
      ? workspacesById.get(boardRecord.workspaceId.toString())
      : undefined
    if (!list || !board || !workspace) continue
    const url = new URLSearchParams({ cardId: card._id.toString() })
    results.push(
      createResult(
        'card',
        card._id,
        card.title,
        makeSnippet(card.description, input.q) ?? makeSnippet(card.labels.join(', '), input.q),
        workspace,
        board,
        list,
        `/workspaces/${workspace.id}/boards/${board.id}?${url.toString()}`,
      ),
    )
  }

  const hasMore = results.length > input.limit
  const page = hasMore ? results.slice(0, input.limit) : results
  const lastResult = page.at(-1)
  return {
    results: page,
    nextCursor:
      hasMore && lastResult
        ? encodeCursor({
            version: 1,
            type: lastResult.type,
            id: lastResult.id,
            filterKey: key,
          })
        : null,
  }
}
