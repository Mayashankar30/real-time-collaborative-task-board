import {
  BoardApiError,
  createCard,
  deleteCard,
  fetchBoard,
  moveCard,
  updateCard,
  type BoardCard,
  type BoardDetails,
} from '../boards/board.api'
import { useAuthStore } from '../auth/auth.store'
import { checkApiConnectivity, isTransientApiFailure } from './api-connectivity'
import {
  advanceQueuedCardVersions,
  cacheBoard,
  getCachedBoard,
  getOfflineOperation,
  getOfflineOperations,
  replaceTemporaryCard,
  saveOfflineOperation,
  setLastSyncedAt,
  updateCachedCard,
  updateOfflineOperation,
} from './offline.database'
import { applyOfflineOperations } from './offline.mutations'
import { useOfflineStore } from './offline.store'
import type { OfflineCardOperation } from './offline.types'

let activeSync: Promise<void> | null = null
let activeSyncUserId: string | null = null

function isRetryableError(error: unknown): boolean {
  return (
    isTransientApiFailure(error) ||
    !(error instanceof BoardApiError) ||
    error.status >= 500 ||
    error.status === 429
  )
}

function operationIsSatisfied(operation: OfflineCardOperation, card: BoardCard): boolean {
  if (operation.kind === 'update') {
    return Object.entries(operation.changes).every(([key, value]) => {
      const currentValue = card[key as keyof BoardCard]
      if (Array.isArray(value) && Array.isArray(currentValue)) {
        return (
          value.length === currentValue.length &&
          value.every((item, index) => item === currentValue[index])
        )
      }
      return currentValue === value
    })
  }
  if (operation.kind === 'move') {
    return card.listId === operation.listId && card.position === operation.position
  }
  return false
}

function dispatchBoardUpdate(board: BoardDetails): void {
  window.dispatchEvent(new CustomEvent('syncboard:offline-board-updated', { detail: { board } }))
}

async function setOperationStatus(
  operation: OfflineCardOperation,
  status: OfflineCardOperation['status'],
  details: { error?: string; currentCard?: BoardCard | null; retryable?: boolean } = {},
): Promise<OfflineCardOperation> {
  const updated: OfflineCardOperation = {
    ...operation,
    status,
    error: details.error,
    currentCard: details.currentCard,
    retryable: details.retryable ?? operation.retryable,
    attempts: status === 'syncing' ? operation.attempts + 1 : operation.attempts,
    completedAt:
      status === 'synced' || status === 'discarded' ? new Date().toISOString() : undefined,
  }
  await saveOfflineOperation(updated)
  return updated
}

async function completeOperation(
  operation: OfflineCardOperation,
  updatedCards: BoardCard[],
): Promise<void> {
  await Promise.all(
    updatedCards.map((card) =>
      updateCachedCard(operation.userId, operation.workspaceId, operation.boardId, card, card.id),
    ),
  )
  await advanceQueuedCardVersions(operation.userId, operation.sequence, updatedCards)
  await setOperationStatus(operation, 'synced', { retryable: false })
}

async function reconcileConflict(
  operation: OfflineCardOperation,
  error: BoardApiError,
  expectedCardId: string,
): Promise<boolean> {
  if (error.status !== 409 || !error.currentCard) return false
  const latest = error.currentCard
  await updateCachedCard(
    operation.userId,
    operation.workspaceId,
    operation.boardId,
    latest,
    expectedCardId,
  )
  if (operationIsSatisfied(operation, latest)) {
    await advanceQueuedCardVersions(operation.userId, operation.sequence, [latest])
    await setOperationStatus(operation, 'synced', { retryable: false })
    return true
  }
  await setOperationStatus(operation, 'conflict', {
    error: 'This card changed on the server while this offline change was waiting.',
    currentCard: latest,
    retryable: false,
  })
  return true
}

async function processOperation(operation: OfflineCardOperation): Promise<'complete' | 'blocked'> {
  const syncing = await setOperationStatus(operation, 'syncing')
  try {
    if (syncing.kind === 'create') {
      const card = await createCard(
        syncing.workspaceId,
        syncing.boardId,
        syncing.listId,
        syncing.input,
        syncing.operationId,
      )
      await replaceTemporaryCard(
        syncing.userId,
        syncing.workspaceId,
        syncing.boardId,
        syncing.tempCardId,
        card,
        syncing.operationId,
      )
      await advanceQueuedCardVersions(syncing.userId, syncing.sequence, [card])
      return 'complete'
    }

    if (syncing.kind === 'update') {
      const card = await updateCard(
        syncing.workspaceId,
        syncing.boardId,
        syncing.cardId,
        syncing.changes,
        syncing.expectedVersion,
      )
      await completeOperation(syncing, [card])
      return 'complete'
    }

    if (syncing.kind === 'move') {
      const cards = await moveCard(
        syncing.workspaceId,
        syncing.boardId,
        syncing.cardId,
        syncing.listId,
        syncing.position,
        syncing.expectedVersion,
      )
      await completeOperation(syncing, cards)
      return 'complete'
    }

    const cards = await deleteCard(
      syncing.workspaceId,
      syncing.boardId,
      syncing.cardId,
      syncing.expectedVersion,
    )
    await updateCachedCard(
      syncing.userId,
      syncing.workspaceId,
      syncing.boardId,
      null,
      syncing.cardId,
    )
    await Promise.all(
      cards.map((card) =>
        updateCachedCard(syncing.userId, syncing.workspaceId, syncing.boardId, card, card.id),
      ),
    )
    await advanceQueuedCardVersions(syncing.userId, syncing.sequence, cards)
    await setOperationStatus(syncing, 'synced', { retryable: false })
    return 'complete'
  } catch (error) {
    if (error instanceof BoardApiError) {
      if (syncing.kind === 'delete' && error.status === 404) {
        await updateCachedCard(
          syncing.userId,
          syncing.workspaceId,
          syncing.boardId,
          null,
          syncing.cardId,
        )
        await setOperationStatus(syncing, 'synced', { retryable: false })
        return 'complete'
      }

      if (syncing.kind !== 'create' && error.status === 409) {
        if (await reconcileConflict(syncing, error, syncing.cardId)) {
          return error.currentCard && operationIsSatisfied(syncing, error.currentCard)
            ? 'complete'
            : 'blocked'
        }
      }
    }

    if (isRetryableError(error)) {
      await setOperationStatus(syncing, 'pending', {
        error: 'Sync paused because the server is temporarily unavailable.',
        retryable: true,
      })
      return 'blocked'
    }

    await setOperationStatus(syncing, 'failed', {
      error: error instanceof Error ? error.message : 'This change could not be synchronized.',
      retryable: false,
    })
    return 'blocked'
  }
}

async function refreshAffectedBoards(userId: string): Promise<void> {
  const operations = await getOfflineOperations(userId)
  const scopes = new Map<string, { workspaceId: string; boardId: string }>()
  for (const queuedOperation of operations) {
    if (useAuthStore.getState().user?.id !== userId) break
    const operation = await getOfflineOperation(queuedOperation.operationId)
    if (!operation) continue
    if (operation.status === 'synced' || operation.status === 'discarded') continue
    scopes.set(`${operation.workspaceId}:${operation.boardId}`, {
      workspaceId: operation.workspaceId,
      boardId: operation.boardId,
    })
  }

  for (const { workspaceId, boardId } of scopes.values()) {
    let board: BoardDetails | null = null
    if (useOfflineStore.getState().connectionStatus === 'online') {
      try {
        board = await fetchBoard(workspaceId, boardId)
      } catch {
        board = null
      }
    }
    if (!board) board = await getCachedBoard(userId, workspaceId, boardId)
    if (!board) continue
    const activeOperations = operations.filter(
      (operation) =>
        operation.workspaceId === workspaceId &&
        operation.boardId === boardId &&
        operation.status !== 'synced' &&
        operation.status !== 'discarded',
    )
    const merged = applyOfflineOperations(board, activeOperations)
    await cacheBoard(userId, workspaceId, merged)
    dispatchBoardUpdate(merged)
  }
}

export async function syncOfflineOperations(userId: string): Promise<void> {
  if (activeSync) {
    if (activeSyncUserId === userId) return activeSync
    await activeSync
    return syncOfflineOperations(userId)
  }
  activeSyncUserId = userId
  activeSync = (async () => {
    if (useAuthStore.getState().user?.id !== userId) return
    if (!(await checkApiConnectivity())) return

    const operations = await getOfflineOperations(userId)
    const eligible = operations.filter(
      (operation) =>
        operation.status === 'pending' ||
        operation.status === 'syncing' ||
        (operation.status === 'failed' && operation.retryable),
    )
    if (!eligible.length) {
      await refreshAffectedBoards(userId)
      return
    }

    useOfflineStore.getState().setSyncError(null)
    useOfflineStore.getState().setSyncing(true, { completed: 0, total: eligible.length })
    let completed = 0
    try {
      for (const operation of operations) {
        if (operation.status === 'synced' || operation.status === 'discarded') continue
        if (
          operation.status === 'conflict' ||
          (operation.status === 'failed' && !operation.retryable)
        ) {
          break
        }
        if (useOfflineStore.getState().connectionStatus !== 'online') break
        const result = await processOperation(operation)
        if (result === 'blocked') break
        completed += 1
        useOfflineStore.getState().setSyncing(true, { completed, total: eligible.length })
      }
      const latest = await getOfflineOperations(userId)
      if (
        !latest.some(
          (operation) => operation.status === 'pending' || operation.status === 'syncing',
        )
      ) {
        const now = new Date().toISOString()
        await setLastSyncedAt(userId, now)
        useOfflineStore.getState().recordSync(now)
      }
      await refreshAffectedBoards(userId)
    } finally {
      useOfflineStore.getState().setSyncing(false)
      await useOfflineStore.getState().refreshQueue(userId)
    }
  })()
    .catch((error: unknown) => {
      useOfflineStore
        .getState()
        .setSyncError(
          error instanceof Error ? error.message : 'Unable to synchronize offline changes.',
        )
    })
    .finally(() => {
      activeSync = null
      activeSyncUserId = null
    })
  return activeSync
}

export async function resolveOfflineConflict(
  operationId: string,
  resolution: 'use-server' | 'reapply-local',
): Promise<void> {
  const operation = await getOfflineOperation(operationId)
  if (!operation || operation.status !== 'conflict' || operation.kind === 'create') return

  if (resolution === 'use-server') {
    await setOperationStatus(operation, 'discarded', { retryable: false })
    if (operation.currentCard) {
      await advanceQueuedCardVersions(operation.userId, operation.sequence, [operation.currentCard])
    }
    await updateCachedCard(
      operation.userId,
      operation.workspaceId,
      operation.boardId,
      operation.currentCard ?? null,
      operation.cardId,
    )
    const board = await getCachedBoard(operation.userId, operation.workspaceId, operation.boardId)
    if (board) dispatchBoardUpdate(board)
  } else {
    if (!operation.currentCard) return
    const rebased = {
      ...operation,
      status: 'pending' as const,
      expectedVersion: operation.currentCard.version,
      error: undefined,
      currentCard: undefined,
      retryable: true,
    }
    await updateOfflineOperation(rebased)
    await updateCachedCard(
      operation.userId,
      operation.workspaceId,
      operation.boardId,
      operation.currentCard,
      operation.cardId,
    )
  }

  await useOfflineStore.getState().refreshQueue(operation.userId)
  if (resolution === 'reapply-local') await syncOfflineOperations(operation.userId)
}

export async function retryOfflineOperations(userId: string): Promise<void> {
  const operations = await getOfflineOperations(userId)
  await Promise.all(
    operations
      .filter((operation) => operation.status === 'failed')
      .map((operation) =>
        updateOfflineOperation({
          ...operation,
          status: 'pending',
          retryable: true,
          error: undefined,
        }),
      ),
  )
  await useOfflineStore.getState().refreshQueue(userId)
  await syncOfflineOperations(userId)
}

export async function discardFailedOfflineOperation(operationId: string): Promise<void> {
  const operation = await getOfflineOperation(operationId)
  if (!operation || operation.status !== 'failed') return
  if (!(await checkApiConnectivity())) {
    throw new Error('Reconnect to SyncBoard before discarding a failed change.')
  }

  const serverBoard = await fetchBoard(operation.workspaceId, operation.boardId)
  await setOperationStatus(operation, 'discarded', { retryable: false })
  const remaining = await getOfflineOperations(operation.userId)
  const active = remaining.filter(
    (candidate) =>
      candidate.workspaceId === operation.workspaceId &&
      candidate.boardId === operation.boardId &&
      candidate.status !== 'synced' &&
      candidate.status !== 'discarded',
  )
  const merged = applyOfflineOperations(serverBoard, active)
  await cacheBoard(operation.userId, operation.workspaceId, merged)
  dispatchBoardUpdate(merged)
  await useOfflineStore.getState().refreshQueue(operation.userId)
}
