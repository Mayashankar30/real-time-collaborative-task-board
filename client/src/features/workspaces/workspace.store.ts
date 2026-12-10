import { create } from 'zustand'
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
    set((state) => ({
      workspaces: [workspace, ...state.workspaces],
      activeWorkspaceId: workspace.id,
      error: null,
    }))
    return workspace
  },
  updateWorkspace: async (workspaceId, input) => {
    const workspace = await updateWorkspaceRequest(workspaceId, input)
    set((state) => ({
      workspaces: state.workspaces.map((item) => (item.id === workspace.id ? workspace : item)),
    }))
  },
  deleteWorkspace: async (workspaceId) => {
    await deleteWorkspaceRequest(workspaceId)
    set((state) => {
      const workspaces = state.workspaces.filter((workspace) => workspace.id !== workspaceId)
      const activeWorkspaceId =
        state.activeWorkspaceId === workspaceId
          ? (workspaces[0]?.id ?? null)
          : state.activeWorkspaceId
      return { workspaces, activeWorkspaceId }
    })
  },
}))
