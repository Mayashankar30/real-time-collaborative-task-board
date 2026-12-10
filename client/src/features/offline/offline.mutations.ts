import type { BoardCard, BoardDetails, CardInput } from '../boards/board.api'
import type { Workspace, WorkspaceMember } from '../workspaces/workspace.api'
import type {
  OfflineCardOperation,
  OfflineCardOperationDraft,
  OfflineCardChanges,
} from './offline.types'

interface OfflineOperationBaseDraft {
  operationId: string
  userId: string
  workspaceId: string
  boardId: string
  createdAt: string
  status: 'pending'
  attempts: 0
  retryable: true
}

function operationBase(
  userId: string,
  workspaceId: string,
  boardId: string,
  operationId: string = crypto.randomUUID(),
): OfflineOperationBaseDraft {
  return {
    operationId,
    userId,
    workspaceId,
    boardId,
    createdAt: new Date().toISOString(),
    status: 'pending',
    attempts: 0,
    retryable: true,
  }
}

function localAssignee(
  assigneeId: string | null,
  members: WorkspaceMember[],
  workspace: Workspace,
): BoardCard['assignee'] {
  if (!assigneeId) return null
  const member = members.find((candidate) => candidate.userId === assigneeId)
  if (member) {
    return { id: member.userId, email: member.email, displayName: member.displayName }
  }
  if (workspace.ownerId === assigneeId) {
    return { id: assigneeId, email: '', displayName: 'Workspace owner' }
  }
  return null
}

export function createOfflineCard(
  userId: string,
  workspaceId: string,
  board: BoardDetails,
  listId: string,
  input: CardInput,
  members: WorkspaceMember[],
  workspace: Workspace,
  operationId: string = crypto.randomUUID(),
): { operation: OfflineCardOperationDraft; card: BoardCard } {
  const now = new Date().toISOString()
  const tempCardId = `temp:${operationId}`
  const operation: OfflineCardOperationDraft = {
    ...operationBase(userId, workspaceId, board.id, operationId),
    kind: 'create',
    tempCardId,
    listId,
    input,
    assignee: localAssignee(input.assigneeId, members, workspace),
  }
  const list = board.lists.find((candidate) => candidate.id === listId)
  if (!list) throw new Error('Choose a cached list before creating a card offline.')
  const card: BoardCard = {
    id: tempCardId,
    title: input.title,
    description: input.description,
    listId,
    assigneeId: input.assigneeId,
    assignee: localAssignee(input.assigneeId, members, workspace),
    dueDate: input.dueDate,
    priority: input.priority,
    labels: input.labels,
    position: list.cards.length,
    version: 1,
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending',
  }
  return { operation, card }
}

export function createOfflineUpdateOperation(
  userId: string,
  workspaceId: string,
  board: BoardDetails,
  card: BoardCard,
  input: CardInput,
  members: WorkspaceMember[],
  workspace: Workspace,
): { operation: OfflineCardOperationDraft; card: BoardCard } {
  const changes: OfflineCardChanges = {
    title: input.title,
    description: input.description,
    priority: input.priority,
    dueDate: input.dueDate,
    labels: input.labels,
  }
  if (input.assigneeId !== card.assigneeId) changes.assigneeId = input.assigneeId
  const operation: OfflineCardOperationDraft = {
    ...operationBase(userId, workspaceId, board.id),
    kind: 'update',
    cardId: card.id,
    expectedVersion: card.version,
    changes,
    assignee:
      input.assigneeId === card.assigneeId
        ? card.assignee
        : localAssignee(input.assigneeId, members, workspace),
  }
  return {
    operation,
    card: {
      ...card,
      ...changes,
      assignee: operation.assignee,
      updatedAt: operation.createdAt,
      syncStatus: 'pending',
    },
  }
}

export function createOfflineMoveOperation(
  userId: string,
  workspaceId: string,
  board: BoardDetails,
  cardId: string,
  destinationListId: string,
  position: number,
): { operation: OfflineCardOperationDraft; board: BoardDetails } | null {
  const card = board.lists
    .flatMap((list) => list.cards)
    .find((candidate) => candidate.id === cardId)
  if (!card || !board.lists.some((list) => list.id === destinationListId)) return null
  const operation: OfflineCardOperationDraft = {
    ...operationBase(userId, workspaceId, board.id),
    kind: 'move',
    cardId,
    expectedVersion: card.version,
    listId: destinationListId,
    position,
  }
  return {
    operation,
    board: moveCardLocally(board, cardId, destinationListId, position, 'pending'),
  }
}

export function createOfflineDeleteOperation(
  userId: string,
  workspaceId: string,
  board: BoardDetails,
  card: BoardCard,
): { operation: OfflineCardOperationDraft; board: BoardDetails } {
  const operation: OfflineCardOperationDraft = {
    ...operationBase(userId, workspaceId, board.id),
    kind: 'delete',
    cardId: card.id,
    expectedVersion: card.version,
  }
  const lists = board.lists.map((list) => {
    const withoutCard = list.cards.filter((candidate) => candidate.id !== card.id)
    return {
      ...list,
      cards: withoutCard.map((candidate, position) => ({
        ...candidate,
        position,
        ...(candidate.position !== position ? { syncStatus: 'pending' as const } : {}),
      })),
    }
  })
  return { operation, board: { ...board, lists } }
}

export function applyOfflineOperations(
  board: BoardDetails,
  operations: OfflineCardOperation[],
): BoardDetails {
  return operations
    .filter((operation) => operation.boardId === board.id)
    .filter((operation) => operation.status !== 'synced' && operation.status !== 'discarded')
    .sort((left, right) => left.sequence - right.sequence)
    .reduce(applyOfflineOperation, board)
}

function applyOfflineOperation(board: BoardDetails, operation: OfflineCardOperation): BoardDetails {
  if (operation.boardId !== board.id) return board
  if (operation.kind === 'create') {
    const exists = board.lists.some((list) =>
      list.cards.some((card) => card.id === operation.tempCardId),
    )
    if (exists) return board
    const list = board.lists.find((candidate) => candidate.id === operation.listId)
    if (!list) return board
    const now = operation.createdAt
    const card: BoardCard = {
      id: operation.tempCardId,
      title: operation.input.title,
      description: operation.input.description,
      listId: operation.listId,
      assigneeId: operation.input.assigneeId,
      assignee: null,
      dueDate: operation.input.dueDate,
      priority: operation.input.priority,
      labels: operation.input.labels,
      position: list.cards.length,
      version: 1,
      createdAt: now,
      updatedAt: now,
      syncStatus: operationSyncStatus(operation),
    }
    return {
      ...board,
      lists: board.lists.map((candidate) =>
        candidate.id === operation.listId
          ? { ...candidate, cards: [...candidate.cards, card] }
          : candidate,
      ),
    }
  }

  if (operation.kind === 'delete') {
    const syncStatus = operationSyncStatus(operation)
    return {
      ...board,
      lists: board.lists.map((list) => {
        const remaining = list.cards.filter((card) => card.id !== operation.cardId)
        return {
          ...list,
          cards: remaining.map((card, position) => ({
            ...card,
            position,
            ...(card.position !== position && syncStatus ? { syncStatus } : {}),
          })),
        }
      }),
    }
  }

  if (operation.kind === 'move') {
    return moveCardLocally(
      board,
      operation.cardId,
      operation.listId,
      operation.position,
      operationSyncStatus(operation),
    )
  }

  return {
    ...board,
    lists: board.lists.map((list) => ({
      ...list,
      cards: list.cards.map((card) =>
        card.id === operation.cardId
          ? {
              ...card,
              ...operation.changes,
              assignee: operation.assignee,
              syncStatus: operationSyncStatus(operation),
            }
          : card,
      ),
    })),
  }
}

function moveCardLocally(
  board: BoardDetails,
  cardId: string,
  destinationListId: string,
  destinationPosition: number,
  syncStatus: BoardCard['syncStatus'] | null,
): BoardDetails {
  const sourceList = board.lists.find((list) => list.cards.some((card) => card.id === cardId))
  const destinationList = board.lists.find((list) => list.id === destinationListId)
  const movingCard = sourceList?.cards.find((card) => card.id === cardId)
  if (!sourceList || !destinationList || !movingCard) return board

  const sourceCards = sourceList.cards.filter((card) => card.id !== cardId)
  const destinationCards =
    sourceList.id === destinationList.id ? sourceCards : [...destinationList.cards]
  const nextPosition = Math.max(0, Math.min(destinationPosition, destinationCards.length))
  destinationCards.splice(nextPosition, 0, {
    ...movingCard,
    listId: destinationListId,
    ...(syncStatus ? { syncStatus } : {}),
  })

  return {
    ...board,
    lists: board.lists.map((list) => {
      if (list.id === sourceList.id && list.id === destinationList.id) {
        return {
          ...list,
          cards: destinationCards.map((card, position) => ({
            ...card,
            position,
            ...(syncStatus && card.position !== position ? { syncStatus } : {}),
          })),
        }
      }
      if (list.id === sourceList.id) {
        return {
          ...list,
          cards: sourceCards.map((card, position) => ({
            ...card,
            position,
            ...(syncStatus && card.position !== position ? { syncStatus } : {}),
          })),
        }
      }
      if (list.id === destinationList.id) {
        return {
          ...list,
          cards: destinationCards.map((card, position) => ({
            ...card,
            position,
            ...(syncStatus && card.position !== position ? { syncStatus } : {}),
          })),
        }
      }
      return list
    }),
  }
}

function operationSyncStatus(operation: OfflineCardOperation): BoardCard['syncStatus'] | null {
  if (operation.status === 'conflict') return 'conflict'
  if (operation.status === 'failed') return 'failed'
  return 'pending'
}
