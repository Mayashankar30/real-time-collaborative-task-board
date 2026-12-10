import { create } from 'zustand'
import { getLastSyncedAt, getOfflineOperations } from './offline.database'
import type { OfflineCardOperation } from './offline.types'

export type ConnectivityStatus = 'checking' | 'online' | 'offline'

interface OfflineState {
  connectionStatus: ConnectivityStatus
  operations: OfflineCardOperation[]
  lastSyncedAt: string | null
  isSyncing: boolean
  syncProgress: { completed: number; total: number } | null
  syncError: string | null
  storageError: string | null
  setConnectionStatus: (status: ConnectivityStatus) => void
  setOperations: (operations: OfflineCardOperation[]) => void
  setSyncing: (
    isSyncing: boolean,
    syncProgress?: { completed: number; total: number } | null,
  ) => void
  setSyncError: (syncError: string | null) => void
  setStorageError: (storageError: string | null) => void
  refreshQueue: (userId: string) => Promise<void>
  recordSync: (syncedAt: string) => void
}

export const useOfflineStore = create<OfflineState>((set) => ({
  connectionStatus: 'checking',
  operations: [],
  lastSyncedAt: null,
  isSyncing: false,
  syncProgress: null,
  syncError: null,
  storageError: null,
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  setOperations: (operations) => set({ operations }),
  setSyncing: (isSyncing, syncProgress = null) => set({ isSyncing, syncProgress }),
  setSyncError: (syncError) => set({ syncError }),
  setStorageError: (storageError) => set({ storageError }),
  refreshQueue: async (userId) => {
    try {
      const [operations, lastSyncedAt] = await Promise.all([
        getOfflineOperations(userId),
        getLastSyncedAt(userId),
      ])
      set({ operations, lastSyncedAt, storageError: null })
    } catch (error) {
      set({
        storageError: error instanceof Error ? error.message : 'Unable to read offline changes.',
      })
    }
  },
  recordSync: (lastSyncedAt) => set({ lastSyncedAt }),
}))

export function getPendingOfflineCount(operations: OfflineCardOperation[]): number {
  return operations.filter(
    (operation) =>
      operation.status === 'pending' ||
      operation.status === 'syncing' ||
      operation.status === 'failed' ||
      operation.status === 'conflict',
  ).length
}
