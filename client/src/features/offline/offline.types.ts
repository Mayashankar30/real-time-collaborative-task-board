import type { BoardCard, CardInput } from '../boards/board.api'

export type OfflineOperationStatus =
  'pending' | 'syncing' | 'synced' | 'failed' | 'conflict' | 'discarded'

interface OfflineOperationBase {
  operationId: string
  userId: string
  workspaceId: string
  boardId: string
  sequence: number
  createdAt: string
  status: OfflineOperationStatus
  attempts: number
  retryable: boolean
  error?: string
  currentCard?: BoardCard | null
  completedAt?: string
}

export interface OfflineCardChanges {
  title?: string
  description?: string
  priority?: BoardCard['priority']
  dueDate?: string | null
  assigneeId?: string | null
  labels?: string[]
}

export type OfflineCardOperation =
  | (OfflineOperationBase & {
      kind: 'create'
      tempCardId: string
      listId: string
      input: CardInput
      assignee: BoardCard['assignee']
    })
  | (OfflineOperationBase & {
      kind: 'update'
      cardId: string
      expectedVersion: number
      changes: OfflineCardChanges
      assignee: BoardCard['assignee']
    })
  | (OfflineOperationBase & {
      kind: 'move'
      cardId: string
      expectedVersion: number
      listId: string
      position: number
    })
  | (OfflineOperationBase & {
      kind: 'delete'
      cardId: string
      expectedVersion: number
    })

export type OfflineCardOperationDraft = OfflineCardOperation extends infer Operation
  ? Operation extends OfflineCardOperation
    ? Omit<Operation, 'sequence'>
    : never
  : never
