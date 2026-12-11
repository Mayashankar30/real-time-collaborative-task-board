import { io, type Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  RoomJoinAcknowledgement,
  ServerToClientEvents,
} from '@syncboard/shared'
import { useRealtimeStore } from './realtime.store'

export type SyncBoardSocket = Socket<ServerToClientEvents, ClientToServerEvents>

let socket: SyncBoardSocket | null = null

function getOrCreateSocket(): SyncBoardSocket {
  if (socket) return socket

  const socketUrl = import.meta.env.DEV
    ? window.location.origin
    : import.meta.env.VITE_API_URL || window.location.origin

  socket = io(socketUrl, {
    autoConnect: false,
    withCredentials: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
  })

  socket.on('connect', () => {
    useRealtimeStore.getState().setConnectionStatus('connected')
  })
  socket.on('disconnect', () => {
    useRealtimeStore
      .getState()
      .setConnectionStatus(socket?.active ? 'reconnecting' : 'disconnected')
  })
  socket.on('connect_error', () => {
    useRealtimeStore
      .getState()
      .setConnectionStatus(socket?.active ? 'reconnecting' : 'disconnected')
  })
  socket.io.on('reconnect_attempt', () => {
    useRealtimeStore.getState().setConnectionStatus('reconnecting')
  })
  socket.io.on('reconnect_failed', () => {
    useRealtimeStore.getState().setConnectionStatus('disconnected')
  })

  return socket
}

export function getRealtimeSocket(): SyncBoardSocket {
  return getOrCreateSocket()
}

export function connectRealtimeSocket(): SyncBoardSocket {
  const realtimeSocket = getOrCreateSocket()
  if (!realtimeSocket.connected) {
    useRealtimeStore.getState().setConnectionStatus('reconnecting')
    realtimeSocket.connect()
  }
  return realtimeSocket
}

export function disconnectRealtimeSocket(): void {
  if (socket?.connected || socket?.active) socket.disconnect()
  useRealtimeStore.getState().setConnectionStatus('disconnected')
}

export async function joinWorkspaceRoom(
  realtimeSocket: SyncBoardSocket,
  workspaceId: string,
): Promise<RoomJoinAcknowledgement> {
  return realtimeSocket.timeout(5000).emitWithAck('workspace:join', { workspaceId })
}

export async function joinBoardRoom(
  realtimeSocket: SyncBoardSocket,
  workspaceId: string,
  boardId: string,
): Promise<RoomJoinAcknowledgement> {
  return realtimeSocket.timeout(5000).emitWithAck('board:join', { workspaceId, boardId })
}
