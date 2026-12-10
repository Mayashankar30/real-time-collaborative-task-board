import { create } from 'zustand'

export type RealtimeConnectionStatus = 'connected' | 'reconnecting' | 'disconnected'

interface RealtimeState {
  connectionStatus: RealtimeConnectionStatus
  setConnectionStatus: (connectionStatus: RealtimeConnectionStatus) => void
}

export const useRealtimeStore = create<RealtimeState>((set) => ({
  connectionStatus: 'disconnected',
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
}))
