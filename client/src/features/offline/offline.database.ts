import type { BoardCard, BoardDetails, BoardSummary } from '../boards/board.api'
import type { Workspace, WorkspaceMember } from '../workspaces/workspace.api'
import type { OfflineCardOperation, OfflineCardOperationDraft } from './offline.types'

const databaseName = 'syncboard-offline'
const databaseVersion = 1
const identityKey = 'last-active-user'

interface OfflineIdentity {
  key: typeof identityKey
  userId: string
  displayName: string
}

interface CachedRecord<T> {
  key: string
  userId: string
  workspaceId?: string
  boardId?: string
  data: T
  cachedAt: string
}

interface MetadataRecord {
  key: string
  userId?: string
  cachedAt: string
}

function requireIndexedDb(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new Error('Offline storage is not available in this browser.')
  }
  return indexedDB
}

function openDatabase(): Promise<IDBDatabase> {
  const factory = requireIndexedDb()
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, databaseVersion)
    request.onupgradeneeded = () => {
      const database = request.result
      database.createObjectStore('identity', { keyPath: 'key' })
      const workspaces = database.createObjectStore('workspaces', { keyPath: 'key' })
      workspaces.createIndex('byUser', 'userId')
      const boards = database.createObjectStore('boards', { keyPath: 'key' })
      boards.createIndex('byUserWorkspace', ['userId', 'workspaceId'])
      const members = database.createObjectStore('members', { keyPath: 'key' })
      members.createIndex('byUserWorkspace', ['userId', 'workspaceId'])
      const operations = database.createObjectStore('operations', { keyPath: 'operationId' })
      operations.createIndex('byUser', 'userId')
      const metadata = database.createObjectStore('metadata', { keyPath: 'key' })
      metadata.createIndex('byUser', 'userId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open offline storage.'))
    request.onblocked = () =>
      reject(new Error('Offline storage upgrade is blocked by another tab.'))
  })
}

function requestValue<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Offline storage request failed.'))
  })
}

function transactionFinished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('Offline storage transaction failed.'))
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Offline storage transaction was aborted.'))
  })
}

async function runTransaction<Result>(
  stores: string[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => Promise<Result>,
): Promise<Result> {
  const database = await openDatabase()
  const transaction = database.transaction(stores, mode)
  const finished = transactionFinished(transaction)
  try {
    const result = await operation(transaction)
    await finished
    return result
  } catch (error) {
    try {
      transaction.abort()
    } catch {
      // The transaction may have already aborted after the failing request.
    }
    await finished.catch(() => undefined)
    throw error
  } finally {
    database.close()
  }
}

function scopeKey(userId: string, workspaceId: string): string {
  return `${userId}:${workspaceId}`
}

function boardKey(userId: string, workspaceId: string, boardId: string): string {
  return `${userId}:${workspaceId}:${boardId}`
}

function cacheMetadataKey(kind: string, userId: string, workspaceId = ''): string {
  return `cache:${kind}:${userId}:${workspaceId}`
}

function toCachedRecord<T>(
  key: string,
  userId: string,
  data: T,
  workspaceId?: string,
  boardId?: string,
): CachedRecord<T> {
  return { key, userId, workspaceId, boardId, data, cachedAt: new Date().toISOString() }
}

export async function cacheIdentity(identity: Pick<OfflineIdentity, 'userId' | 'displayName'>) {
  await runTransaction(['identity'], 'readwrite', async (transaction) => {
    transaction.objectStore('identity').put({ key: identityKey, ...identity })
  })
}

export async function getCachedIdentity(): Promise<Pick<
  OfflineIdentity,
  'userId' | 'displayName'
> | null> {
  return runTransaction(['identity'], 'readonly', async (transaction) => {
    const identity = await requestValue<OfflineIdentity | undefined>(
      transaction.objectStore('identity').get(identityKey),
    )
    return identity ? { userId: identity.userId, displayName: identity.displayName } : null
  })
}

export async function clearCachedIdentity(): Promise<void> {
  await runTransaction(['identity'], 'readwrite', async (transaction) => {
    transaction.objectStore('identity').delete(identityKey)
  })
}

export async function cacheWorkspaces(userId: string, workspaces: Workspace[]): Promise<void> {
  await runTransaction(['workspaces', 'metadata'], 'readwrite', async (transaction) => {
    const store = transaction.objectStore('workspaces')
    const existing = await requestValue<CachedRecord<Workspace>[]>(
      store.index('byUser').getAll(userId),
    )
    for (const record of existing) store.delete(record.key)
    for (const workspace of workspaces) {
      store.put(toCachedRecord(scopeKey(userId, workspace.id), userId, workspace))
    }
    transaction.objectStore('metadata').put({
      key: cacheMetadataKey('workspaces', userId),
      userId,
      cachedAt: new Date().toISOString(),
    } satisfies MetadataRecord)
  })
}

export async function getCachedWorkspaces(userId: string): Promise<Workspace[] | null> {
  return runTransaction(['workspaces', 'metadata'], 'readonly', async (transaction) => {
    const metadata = await requestValue<MetadataRecord | undefined>(
      transaction.objectStore('metadata').get(cacheMetadataKey('workspaces', userId)),
    )
    if (!metadata) return null
    const records = await requestValue<CachedRecord<Workspace>[]>(
      transaction.objectStore('workspaces').index('byUser').getAll(userId),
    )
    return records.map((record) => record.data)
  })
}

export async function cacheBoardSummaries(
  userId: string,
  workspaceId: string,
  boards: BoardSummary[],
): Promise<void> {
  await runTransaction(['boards', 'metadata'], 'readwrite', async (transaction) => {
    const store = transaction.objectStore('boards')
    const records = await requestValue<CachedRecord<BoardSummary | BoardDetails>[]>(
      store.index('byUserWorkspace').getAll([userId, workspaceId]),
    )
    const boardIds = new Set(boards.map((board) => board.id))
    for (const record of records) {
      if (!record.boardId || !boardIds.has(record.boardId)) store.delete(record.key)
    }
    for (const board of boards) {
      store.put(toCachedRecord(scopeKey(userId, board.id), userId, board, workspaceId))
    }
    transaction.objectStore('metadata').put({
      key: cacheMetadataKey('boards', userId, workspaceId),
      userId,
      cachedAt: new Date().toISOString(),
    } satisfies MetadataRecord)
  })
}

export async function getCachedBoardSummaries(
  userId: string,
  workspaceId: string,
): Promise<BoardSummary[] | null> {
  return runTransaction(['boards', 'metadata'], 'readonly', async (transaction) => {
    const metadata = await requestValue<MetadataRecord | undefined>(
      transaction.objectStore('metadata').get(cacheMetadataKey('boards', userId, workspaceId)),
    )
    if (!metadata) return null
    const records = await requestValue<CachedRecord<BoardSummary | BoardDetails>[]>(
      transaction.objectStore('boards').index('byUserWorkspace').getAll([userId, workspaceId]),
    )
    return records.filter((record) => !record.boardId).map((record) => record.data as BoardSummary)
  })
}

export async function cacheBoard(
  userId: string,
  workspaceId: string,
  board: BoardDetails,
): Promise<void> {
  await runTransaction(['boards'], 'readwrite', async (transaction) => {
    transaction
      .objectStore('boards')
      .put(
        toCachedRecord(
          boardKey(userId, workspaceId, board.id),
          userId,
          board,
          workspaceId,
          board.id,
        ),
      )
  })
}

export async function getCachedBoard(
  userId: string,
  workspaceId: string,
  boardId: string,
): Promise<BoardDetails | null> {
  return runTransaction(['boards'], 'readonly', async (transaction) => {
    const record = await requestValue<CachedRecord<BoardDetails> | undefined>(
      transaction.objectStore('boards').get(boardKey(userId, workspaceId, boardId)),
    )
    return record?.data ?? null
  })
}

export async function cacheWorkspaceMembers(
  userId: string,
  workspaceId: string,
  members: WorkspaceMember[],
): Promise<void> {
  await runTransaction(['members', 'metadata'], 'readwrite', async (transaction) => {
    const store = transaction.objectStore('members')
    const existing = await requestValue<CachedRecord<WorkspaceMember>[]>(
      store.index('byUserWorkspace').getAll([userId, workspaceId]),
    )
    for (const record of existing) store.delete(record.key)
    for (const member of members) {
      store.put(
        toCachedRecord(`${userId}:${workspaceId}:${member.userId}`, userId, member, workspaceId),
      )
    }
    transaction.objectStore('metadata').put({
      key: cacheMetadataKey('members', userId, workspaceId),
      userId,
      cachedAt: new Date().toISOString(),
    } satisfies MetadataRecord)
  })
}

export async function getCachedWorkspaceMembers(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceMember[] | null> {
  return runTransaction(['members', 'metadata'], 'readonly', async (transaction) => {
    const metadata = await requestValue<MetadataRecord | undefined>(
      transaction.objectStore('metadata').get(cacheMetadataKey('members', userId, workspaceId)),
    )
    if (!metadata) return null
    const records = await requestValue<CachedRecord<WorkspaceMember>[]>(
      transaction.objectStore('members').index('byUserWorkspace').getAll([userId, workspaceId]),
    )
    return records.map((record) => record.data)
  })
}

export async function saveOfflineOperation(operation: OfflineCardOperation): Promise<void> {
  await runTransaction(['operations'], 'readwrite', async (transaction) => {
    transaction.objectStore('operations').put(operation)
  })
}

export async function enqueueOfflineOperation(
  operation: OfflineCardOperationDraft,
): Promise<OfflineCardOperation> {
  return runTransaction(['operations', 'metadata'], 'readwrite', async (transaction) => {
    const operationStore = transaction.objectStore('operations')
    const existing = await requestValue<OfflineCardOperation | undefined>(
      operationStore.get(operation.operationId),
    )
    if (existing) return existing

    const metadata = transaction.objectStore('metadata')
    const sequenceKey = `operation-sequence:${operation.userId}`
    const current = await requestValue<(MetadataRecord & { sequence?: number }) | undefined>(
      metadata.get(sequenceKey),
    )
    const sequence = (current?.sequence ?? 0) + 1
    const nextOperation = { ...operation, sequence } as OfflineCardOperation
    operationStore.put(nextOperation)
    metadata.put({
      key: sequenceKey,
      userId: operation.userId,
      cachedAt: new Date().toISOString(),
      sequence,
    })
    return nextOperation
  })
}

export async function getOfflineOperations(userId: string): Promise<OfflineCardOperation[]> {
  return runTransaction(['operations'], 'readonly', async (transaction) => {
    const operations = await requestValue<OfflineCardOperation[]>(
      transaction.objectStore('operations').index('byUser').getAll(userId),
    )
    return operations.sort((left, right) => left.sequence - right.sequence)
  })
}

export async function getOfflineOperation(
  operationId: string,
): Promise<OfflineCardOperation | null> {
  return runTransaction(['operations'], 'readonly', async (transaction) => {
    const operation = await requestValue<OfflineCardOperation | undefined>(
      transaction.objectStore('operations').get(operationId),
    )
    return operation ?? null
  })
}

export async function updateOfflineOperation(operation: OfflineCardOperation): Promise<void> {
  await saveOfflineOperation(operation)
}

export async function advanceQueuedCardVersions(
  userId: string,
  afterSequence: number,
  cards: BoardCard[],
): Promise<void> {
  const versions = new Map(cards.map((card) => [card.id, card.version]))
  if (!versions.size) return
  await runTransaction(['operations'], 'readwrite', async (transaction) => {
    const store = transaction.objectStore('operations')
    const operations = await requestValue<OfflineCardOperation[]>(
      store.index('byUser').getAll(userId),
    )
    for (const operation of operations) {
      if (
        operation.sequence > afterSequence &&
        operation.kind !== 'create' &&
        operation.status !== 'synced' &&
        operation.status !== 'discarded'
      ) {
        const version = versions.get(operation.cardId)
        if (version !== undefined) store.put({ ...operation, expectedVersion: version })
      }
    }
  })
}

export async function getLastSyncedAt(userId: string): Promise<string | null> {
  return runTransaction(['metadata'], 'readonly', async (transaction) => {
    const record = await requestValue<MetadataRecord | undefined>(
      transaction.objectStore('metadata').get(`last-sync:${userId}`),
    )
    return record?.cachedAt ?? null
  })
}

export async function setLastSyncedAt(
  userId: string,
  syncedAt = new Date().toISOString(),
): Promise<void> {
  await runTransaction(['metadata'], 'readwrite', async (transaction) => {
    transaction.objectStore('metadata').put({
      key: `last-sync:${userId}`,
      userId,
      cachedAt: syncedAt,
    } satisfies MetadataRecord)
  })
}

export async function replaceTemporaryCard(
  userId: string,
  workspaceId: string,
  boardId: string,
  tempCardId: string,
  serverCard: BoardCard,
  completedOperationId: string,
): Promise<void> {
  await runTransaction(['boards', 'operations'], 'readwrite', async (transaction) => {
    const boards = transaction.objectStore('boards')
    const boardRecord = await requestValue<CachedRecord<BoardDetails> | undefined>(
      boards.get(boardKey(userId, workspaceId, boardId)),
    )
    if (boardRecord) {
      const board = boardRecord.data
      let foundTemporaryCard = false
      board.lists = board.lists.map((list) => {
        let cards = list.cards.map((card) => {
          if (card.id !== tempCardId) return card
          foundTemporaryCard = true
          return { ...serverCard, syncStatus: undefined }
        })
        if (
          list.id === serverCard.listId &&
          !cards.some((card) => card.id === serverCard.id) &&
          !foundTemporaryCard
        ) {
          cards = [...cards, { ...serverCard, syncStatus: undefined }]
        }
        return {
          ...list,
          cards: cards.sort((left, right) => left.position - right.position),
        }
      })
      boards.put({ ...boardRecord, data: board, cachedAt: new Date().toISOString() })
    }

    const operations = transaction.objectStore('operations')
    const allForUser = await requestValue<OfflineCardOperation[]>(
      operations.index('byUser').getAll(userId),
    )
    for (const operation of allForUser) {
      if (operation.operationId === completedOperationId) {
        operations.put({
          ...operation,
          status: 'synced',
          retryable: false,
          completedAt: new Date().toISOString(),
          error: undefined,
        })
      } else if (operation.kind !== 'create' && operation.cardId === tempCardId) {
        operations.put({
          ...operation,
          cardId: serverCard.id,
          expectedVersion: serverCard.version,
        })
      }
    }
  })
}

export async function updateCachedCard(
  userId: string,
  workspaceId: string,
  boardId: string,
  card: BoardCard | null,
  cardId: string,
): Promise<void> {
  await runTransaction(['boards'], 'readwrite', async (transaction) => {
    const store = transaction.objectStore('boards')
    const record = await requestValue<CachedRecord<BoardDetails> | undefined>(
      store.get(boardKey(userId, workspaceId, boardId)),
    )
    if (!record) return
    const currentBoard = record.data
    currentBoard.lists = currentBoard.lists.map((list) => {
      const cards = list.cards.filter((existing) => existing.id !== cardId)
      if (card?.listId === list.id) cards.push(card)
      return {
        ...list,
        cards: cards.sort((left, right) => left.position - right.position),
      }
    })
    store.put({ ...record, data: currentBoard, cachedAt: new Date().toISOString() })
  })
}

export async function purgeWorkspaceCache(userId: string, workspaceId: string): Promise<void> {
  await runTransaction(
    ['workspaces', 'boards', 'members', 'metadata'],
    'readwrite',
    async (transaction) => {
      const workspaceKey = scopeKey(userId, workspaceId)
      transaction.objectStore('workspaces').delete(workspaceKey)
      const boards = transaction.objectStore('boards')
      const boardRecords = await requestValue<CachedRecord<BoardSummary | BoardDetails>[]>(
        boards.index('byUserWorkspace').getAll([userId, workspaceId]),
      )
      for (const record of boardRecords) boards.delete(record.key)
      const members = transaction.objectStore('members')
      const memberRecords = await requestValue<CachedRecord<WorkspaceMember>[]>(
        members.index('byUserWorkspace').getAll([userId, workspaceId]),
      )
      for (const record of memberRecords) members.delete(record.key)
      const metadata = transaction.objectStore('metadata')
      metadata.delete(cacheMetadataKey('boards', userId, workspaceId))
      metadata.delete(cacheMetadataKey('members', userId, workspaceId))
    },
  )
}
