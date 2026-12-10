import { create } from 'zustand'
import { useAuthStore } from '../auth/auth.store'
import { cacheWorkspaces, purgeWorkspaceCache } from '../offline/offline.database'
import { useOfflineStore } from '../offline/offline.store'
import {
  createWorkspaceRequest,
  deleteWorkspaceRequest,
  fetchWorkspaces,
  updateWorkspaceRequest,
  type Workspace,
} from './workspace.api'

interface WorkspaceState {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  isLoading: boolean
  error: string | null
  loadWorkspaces: () => Promise<void>
  selectWorkspace: (workspaceId: string) => void
  createWorkspace: (input: { name: string; description: string }) => Promise<Workspace>
  updateWorkspace: (
    workspaceId: string,
    input: { name?: string; description?: string },
  ) => Promise<void>
  deleteWorkspace: (workspaceId: string) => Promise<void>
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  isLoading: true,
  error: null,
  loadWorkspaces: async () => {
    set({ isLoading: true, error: null })
    try {
      const workspaces = await fetchWorkspaces()
      const currentId = get().activeWorkspaceId
      const activeWorkspaceId =
        currentId && workspaces.some((workspace) => workspace.id === currentId)
          ? currentId
          : (workspaces[0]?.id ?? null)
      set({ workspaces, activeWorkspaceId, isLoading: false, error: null })
    } catch (error) {
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Unable to load workspaces.',
      })
    }
  },
  selectWorkspace: (workspaceId) => {
    if (get().workspaces.some((workspace) => workspace.id === workspaceId)) {
      set({ activeWorkspaceId: workspaceId })
    }
  },
  createWorkspace: async (input) => {
    const workspace = await createWorkspaceRequest(input)
    const workspaces = [workspace, ...get().workspaces]
    set({
      workspaces,
      activeWorkspaceId: workspace.id,
      error: null,
    })
    await persistWorkspaces(workspaces)
    return workspace
  },
  updateWorkspace: async (workspaceId, input) => {
    const workspace = await updateWorkspaceRequest(workspaceId, input)
    const workspaces = get().workspaces.map((item) => (item.id === workspace.id ? workspace : item))
    set({ workspaces })
    await persistWorkspaces(workspaces)
  },
  deleteWorkspace: async (workspaceId) => {
    await deleteWorkspaceRequest(workspaceId)
    const userId = useAuthStore.getState().user?.id
    if (userId) {
      try {
        await purgeWorkspaceCache(userId, workspaceId)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(
            error instanceof Error ? error.message : 'Unable to clear the deleted workspace cache.',
          )
      }
    }
    set((state) => {
      const workspaces = state.workspaces.filter((workspace) => workspace.id !== workspaceId)
      const activeWorkspaceId =
        state.activeWorkspaceId === workspaceId
          ? (workspaces[0]?.id ?? null)
          : state.activeWorkspaceId
      return { workspaces, activeWorkspaceId }
    })
    await persistWorkspaces(get().workspaces)
  },
}))

async function persistWorkspaces(workspaces: Workspace[]): Promise<void> {
  const userId = useAuthStore.getState().user?.id
  if (!userId) return
  try {
    await cacheWorkspaces(userId, workspaces)
    useOfflineStore.getState().setStorageError(null)
  } catch (error) {
    useOfflineStore
      .getState()
      .setStorageError(error instanceof Error ? error.message : 'Unable to cache workspaces.')
  }
}
