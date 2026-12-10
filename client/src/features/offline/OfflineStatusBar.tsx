import { lazy, Suspense } from 'react'
import { useAuthStore } from '../auth/auth.store'
import { getPendingOfflineCount, useOfflineStore } from './offline.store'
import {
  discardFailedOfflineOperation,
  resolveOfflineConflict,
  retryOfflineOperations,
} from './offline.sync'
import { NotificationBell } from '../notifications/NotificationBell'

const GlobalSearch = lazy(() =>
  import('../search/GlobalSearch').then((module) => ({ default: module.GlobalSearch })),
)

function formatSyncTime(value: string | null): string {
  if (!value) return 'Not synced yet'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not synced yet' : `Last synced ${date.toLocaleString()}`
}

export function OfflineStatusBar() {
  const user = useAuthStore((state) => state.user)
  const status = useOfflineStore((state) => state.connectionStatus)
  const operations = useOfflineStore((state) => state.operations)
  const lastSyncedAt = useOfflineStore((state) => state.lastSyncedAt)
  const isSyncing = useOfflineStore((state) => state.isSyncing)
  const progress = useOfflineStore((state) => state.syncProgress)
  const syncError = useOfflineStore((state) => state.syncError)
  const storageError = useOfflineStore((state) => state.storageError)
  const pendingCount = getPendingOfflineCount(operations)
  const conflicts = operations.filter((operation) => operation.status === 'conflict')
  const failed = operations.filter((operation) => operation.status === 'failed')
  const firstUnresolved = [...operations]
    .sort((left, right) => left.sequence - right.sequence)
    .find((operation) => ['pending', 'syncing', 'failed', 'conflict'].includes(operation.status))
  const canSync = firstUnresolved?.status !== 'conflict'
  const label =
    status === 'online' ? 'Online' : status === 'offline' ? 'Offline' : 'Checking connection'

  if (!user) return null

  async function resolve(operationId: string, resolution: 'use-server' | 'reapply-local') {
    try {
      await resolveOfflineConflict(operationId, resolution)
    } catch (error) {
      useOfflineStore
        .getState()
        .setSyncError(error instanceof Error ? error.message : 'Unable to resolve this conflict.')
    }
  }

  async function discardFailed(operationId: string) {
    try {
      await discardFailedOfflineOperation(operationId)
    } catch (error) {
      useOfflineStore
        .getState()
        .setSyncError(error instanceof Error ? error.message : 'Unable to discard this change.')
    }
  }

  return (
    <aside className="border-b border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-300 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span
            className={`rounded-full px-2.5 py-1 font-semibold ${
              status === 'online'
                ? 'bg-emerald-950 text-emerald-200'
                : status === 'offline'
                  ? 'bg-amber-950 text-amber-200'
                  : 'bg-slate-800 text-slate-300'
            }`}
            role="status"
          >
            {label}
          </span>
          <span>
            {pendingCount} pending change{pendingCount === 1 ? '' : 's'}
          </span>
          {isSyncing && (
            <span>Syncing{progress ? ` ${progress.completed}/${progress.total}` : '…'}</span>
          )}
          <span className="text-slate-500">{formatSyncTime(lastSyncedAt)}</span>
          {pendingCount > 0 && (
            <button
              type="button"
              className="rounded border border-slate-700 px-2.5 py-1 font-medium text-cyan-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!user || status !== 'online' || isSyncing || !canSync}
              onClick={() => user && void retryOfflineOperations(user.id)}
            >
              {isSyncing ? 'Syncing…' : 'Sync now'}
            </button>
          )}
          {storageError && <span className="text-rose-300">Offline storage: {storageError}</span>}
          {syncError && <span className="text-rose-300">Sync: {syncError}</span>}
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          <Suspense fallback={<div className="h-9 w-40 rounded-lg bg-slate-800 sm:w-64" />}>
            <GlobalSearch key={user.id} />
          </Suspense>
          <NotificationBell />
        </div>
      </div>
      {failed.length > 0 && (
        <div className="mt-2 space-y-2" role="alert">
          {failed.map((operation) => (
            <div
              key={operation.operationId}
              className="flex flex-wrap items-center gap-2 text-rose-300"
            >
              <span className="mr-auto">
                Change failed: {operation.error ?? 'The server rejected this change.'}
              </span>
              <button
                type="button"
                className="rounded border border-rose-800 px-2 py-1 hover:bg-rose-950/50 disabled:opacity-50"
                disabled={status !== 'online' || isSyncing}
                onClick={() => void discardFailed(operation.operationId)}
              >
                Discard change
              </button>
            </div>
          ))}
        </div>
      )}
      {conflicts.map((operation) => (
        <div
          key={operation.operationId}
          className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-800/70 bg-amber-950/30 p-2"
          role="alert"
        >
          <span className="mr-auto text-amber-100">
            {operation.currentCard
              ? `“${operation.currentCard.title}” changed elsewhere. Your offline change was not saved.`
              : 'A card changed or was removed elsewhere. Your offline change was not saved.'}
          </span>
          <button
            type="button"
            className="rounded border border-slate-600 px-2 py-1 hover:bg-slate-800"
            onClick={() => void resolve(operation.operationId, 'use-server')}
          >
            Use server version
          </button>
          {operation.currentCard && (
            <button
              type="button"
              className="rounded border border-amber-700 px-2 py-1 text-amber-100 hover:bg-amber-900/50"
              onClick={() => void resolve(operation.operationId, 'reapply-local')}
            >
              Reapply my change
            </button>
          )}
        </div>
      ))}
    </aside>
  )
}
