import { parse as parseCookies } from 'cookie'
import type { Server as HttpServer } from 'node:http'
import type { Request as ExpressRequest } from 'express'
import { Server, type Socket } from 'socket.io'
import { z } from 'zod'
import type {
  ClientToServerEvents,
  RealtimeActivity,
  RealtimeNotification,
  ServerToClientEvents,
} from '@syncboard/shared'
import { AUTH_COOKIE_NAME } from '../auth/auth.constants.js'
import { verifyAuthToken } from '../auth/auth.token.js'
import { corsAllowedHeaders, corsMethods, isAllowedOrigin } from '../config/cors.js'
import { Board } from '../models/board.model.js'
import { getAuthenticatedUser } from '../services/auth.service.js'
import { getWorkspaceAccessForUser } from '../services/workspace-access.service.js'
import { hasWorkspacePermission } from '../workspaces/workspace.permissions.js'
import type { WorkspaceRole } from '../workspaces/workspace.types.js'

type InterServerEvents = Record<string, never>

interface SocketData {
  userId: string
  tokenExpiresAt: number
}

type SyncBoardSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>
type SyncBoardIo = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
export type RealtimeEmission = {
  [Event in keyof ServerToClientEvents]: {
    event: Event
    payload: Parameters<ServerToClientEvents[Event]>[0]
  }
}[keyof ServerToClientEvents]

const objectIdSchema = z.string().regex(/^[\da-f]{24}$/i)
const workspaceJoinSchema = z.object({ workspaceId: objectIdSchema }).strict()
const boardJoinSchema = z.object({ workspaceId: objectIdSchema, boardId: objectIdSchema }).strict()

const workspaceRoom = (workspaceId: string) => `workspace:${workspaceId}`
const activityRoom = (workspaceId: string) => `workspace:${workspaceId}:activity`
const boardRoom = (workspaceId: string, boardId: string) => `board:${workspaceId}:${boardId}`
const viewerBoardRoom = (workspaceId: string, boardId: string) =>
  `${boardRoom(workspaceId, boardId)}:viewers`
const viewerCardRoom = (workspaceId: string, boardId: string, userId: string) =>
  `${boardRoom(workspaceId, boardId)}:viewer:${userId}`
const userRoom = (userId: string) => `user:${userId}`

let realtimeServer: SyncBoardIo | null = null

function isRoomJoinAcknowledgement(
  acknowledge: unknown,
): acknowledge is (result: { ok: boolean; error?: string }) => void {
  return typeof acknowledge === 'function'
}

function rejectRoomJoin(acknowledge: unknown, error: string): void {
  if (isRoomJoinAcknowledgement(acknowledge)) {
    acknowledge({ ok: false, error })
  }
}

async function joinWorkspace(
  socket: SyncBoardSocket,
  input: unknown,
  acknowledge: unknown,
): Promise<void> {
  const parsed = workspaceJoinSchema.safeParse(input)
  if (!parsed.success) {
    rejectRoomJoin(acknowledge, 'Invalid workspace ID.')
    return
  }

  const { workspaceId } = parsed.data
  const access = await getWorkspaceAccessForUser(workspaceId, socket.data.userId)
  if (!access) {
    rejectRoomJoin(acknowledge, 'Workspace access denied.')
    return
  }

  await setWorkspaceRole(socket, workspaceId, access.role)
  await socket.join(workspaceRoom(workspaceId))
  if (isRoomJoinAcknowledgement(acknowledge)) acknowledge({ ok: true })
}

async function setWorkspaceRole(
  socket: Pick<SyncBoardSocket, 'join' | 'leave' | 'rooms' | 'data'>,
  workspaceId: string,
  role: WorkspaceRole,
): Promise<void> {
  if (hasWorkspacePermission(role, 'viewActivity')) {
    await socket.join(activityRoom(workspaceId))
  } else {
    await socket.leave(activityRoom(workspaceId))
  }

  const boardPrefix = `board:${workspaceId}:`
  const joinedBoardIds = [...socket.rooms]
    .map((room) => (room.startsWith(boardPrefix) ? room.slice(boardPrefix.length) : ''))
    .filter((boardId) => objectIdSchema.safeParse(boardId).success)
  await Promise.all(
    joinedBoardIds.flatMap((boardId) => {
      const viewerRooms = [
        viewerBoardRoom(workspaceId, boardId),
        viewerCardRoom(workspaceId, boardId, socket.data.userId),
      ]
      return viewerRooms.map((room) => (role === 'Viewer' ? socket.join(room) : socket.leave(room)))
    }),
  )
}

async function joinBoard(
  socket: SyncBoardSocket,
  input: unknown,
  acknowledge: unknown,
): Promise<void> {
  const parsed = boardJoinSchema.safeParse(input)
  if (!parsed.success) {
    rejectRoomJoin(acknowledge, 'Invalid workspace or board ID.')
    return
  }

  const { workspaceId, boardId } = parsed.data
  if (!socket.rooms.has(workspaceRoom(workspaceId))) {
    rejectRoomJoin(acknowledge, 'Join the workspace before joining a board.')
    return
  }

  const access = await getWorkspaceAccessForUser(workspaceId, socket.data.userId)
  if (!access) {
    await leaveWorkspaceRooms(socket, workspaceId)
    rejectRoomJoin(acknowledge, 'Workspace access denied.')
    return
  }

  const board = await Board.exists({ _id: boardId, workspaceId })
  if (!board) {
    rejectRoomJoin(acknowledge, 'Board access denied.')
    return
  }

  await socket.join(boardRoom(workspaceId, boardId))
  await setWorkspaceRole(socket, workspaceId, access.role)
  if (isRoomJoinAcknowledgement(acknowledge)) acknowledge({ ok: true })
}

async function leaveWorkspaceRooms(
  socket: Pick<SyncBoardSocket, 'rooms' | 'leave'>,
  workspaceId: string,
): Promise<void> {
  await socket.leave(workspaceRoom(workspaceId))
  await socket.leave(activityRoom(workspaceId))
  const boardPrefix = `board:${workspaceId}:`
  await Promise.all(
    [...socket.rooms]
      .filter((room) => room.startsWith(boardPrefix))
      .map((room) => socket.leave(room)),
  )
}

export function attachSocketServer(httpServer: HttpServer): SyncBoardIo {
  if (realtimeServer) {
    throw new Error('Socket.IO is already attached to an HTTP server.')
  }

  const io: SyncBoardIo = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
      credentials: true,
      methods: corsMethods,
      allowedHeaders: corsAllowedHeaders,
    },
    allowRequest: (request, callback) => {
      const origin = request.headers.origin
      callback(null, origin === undefined || isAllowedOrigin(origin))
    },
  })

  io.use(async (socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie
      const token =
        typeof cookieHeader === 'string' ? parseCookies(cookieHeader)[AUTH_COOKIE_NAME] : undefined
      if (!token) {
        next(new Error('Authentication required.'))
        return
      }

      const { payload } = await verifyAuthToken(token)
      if (
        typeof payload.sub !== 'string' ||
        !objectIdSchema.safeParse(payload.sub).success ||
        typeof payload.exp !== 'number'
      ) {
        next(new Error('Authentication required.'))
        return
      }

      const user = await getAuthenticatedUser(payload.sub)
      if (!user) {
        next(new Error('Authentication required.'))
        return
      }

      socket.data.userId = user.id
      socket.data.tokenExpiresAt = payload.exp * 1000
      next()
    } catch {
      next(new Error('Authentication required.'))
    }
  })

  io.on('connection', (socket) => {
    socket.join(userRoom(socket.data.userId))
    const expiresIn = Math.max(0, socket.data.tokenExpiresAt - Date.now())
    const expiryTimer = setTimeout(() => socket.disconnect(true), expiresIn)
    expiryTimer.unref()

    socket.on('workspace:join', (input, acknowledge) => {
      void joinWorkspace(socket, input, acknowledge).catch(() =>
        rejectRoomJoin(acknowledge, 'Unable to verify workspace access.'),
      )
    })
    socket.on('workspace:leave', (input) => {
      const parsed = workspaceJoinSchema.safeParse(input)
      if (parsed.success) void leaveWorkspaceRooms(socket, parsed.data.workspaceId)
    })
    socket.on('board:join', (input, acknowledge) => {
      void joinBoard(socket, input, acknowledge).catch(() =>
        rejectRoomJoin(acknowledge, 'Unable to verify board access.'),
      )
    })
    socket.on('board:leave', (input) => {
      const parsed = boardJoinSchema.safeParse(input)
      if (!parsed.success) return
      const { workspaceId, boardId } = parsed.data
      void Promise.all([
        socket.leave(boardRoom(workspaceId, boardId)),
        socket.leave(viewerBoardRoom(workspaceId, boardId)),
        socket.leave(viewerCardRoom(workspaceId, boardId, socket.data.userId)),
      ])
    })
    socket.on('disconnect', () => clearTimeout(expiryTimer))
  })

  realtimeServer = io
  return io
}

function initiatingSocketId(request: ExpressRequest, room: string): string | undefined {
  const socketId = request.get('x-syncboard-socket-id')
  const actorId = request.authUser?.id
  if (!socketId || !actorId || !realtimeServer) return undefined

  const socket = realtimeServer.sockets.sockets.get(socketId)
  if (socket?.data.userId === actorId && socket.rooms.has(room)) {
    return socketId
  }
  return undefined
}

export function broadcastWorkspaceEvent(
  request: ExpressRequest,
  workspaceId: string,
  emission: RealtimeEmission,
): void {
  if (!realtimeServer) return
  const room = workspaceRoom(workspaceId)
  let broadcast = realtimeServer.to(room)
  const excludedSocketId = initiatingSocketId(request, room)
  if (excludedSocketId) broadcast = broadcast.except(excludedSocketId)
  emitRealtimeEvent(broadcast, emission)
}

export function broadcastActivity(workspaceId: string, activity: RealtimeActivity): void {
  realtimeServer?.to(activityRoom(workspaceId)).emit('activity:created', activity)
}

export function deliverNotification(
  userId: string,
  notification: RealtimeNotification,
  unreadCount: number,
): void {
  if (!realtimeServer) return
  const room = userRoom(userId)
  realtimeServer.to(room).emit('notification:created', { notification, unreadCount })
}

export function broadcastUnreadNotificationCount(userId: string, unreadCount: number): void {
  realtimeServer?.to(userRoom(userId)).emit('notifications:unread-count', { unreadCount })
}

export function broadcastBoardEvent(
  request: ExpressRequest,
  workspaceId: string,
  boardId: string,
  emission: RealtimeEmission,
  viewerRecipientIds?: string[],
): void {
  if (!realtimeServer) return
  const room = boardRoom(workspaceId, boardId)
  let broadcast = realtimeServer.to(room).except(viewerBoardRoom(workspaceId, boardId))
  const excludedSocketId = initiatingSocketId(request, room)
  if (excludedSocketId) broadcast = broadcast.except(excludedSocketId)
  emitRealtimeEvent(broadcast, emission)

  if (viewerRecipientIds !== undefined) {
    for (const userId of new Set(viewerRecipientIds)) {
      emitRealtimeEvent(realtimeServer.to(viewerCardRoom(workspaceId, boardId, userId)), emission)
    }
  }
}

function emitRealtimeEvent(
  broadcast: ReturnType<SyncBoardIo['to']>,
  emission: RealtimeEmission,
): void {
  switch (emission.event) {
    case 'board:created':
    case 'board:updated':
      broadcast.emit(emission.event, emission.payload)
      break
    case 'board:deleted':
    case 'list:deleted':
    case 'card:deleted':
      broadcast.emit(emission.event, emission.payload)
      break
    case 'list:created':
    case 'list:updated':
      broadcast.emit(emission.event, emission.payload)
      break
    case 'list:reordered':
      broadcast.emit(emission.event, emission.payload)
      break
    case 'card:created':
    case 'card:updated':
    case 'card:moved':
    case 'card:reordered':
      broadcast.emit(emission.event, emission.payload)
      break
    case 'workspace:access-revoked':
    case 'workspace:role-changed':
      broadcast.emit(emission.event, emission.payload)
      break
  }
}

async function fetchSockets(room: string) {
  return realtimeServer ? realtimeServer.in(room).fetchSockets() : []
}

export async function revokeWorkspaceAccess(workspaceId: string, userId: string): Promise<void> {
  const sockets = await fetchSockets(userRoom(userId))
  await Promise.all(
    sockets
      .filter((socket) => socket.rooms.has(workspaceRoom(workspaceId)))
      .map(async (socket) => {
        await leaveWorkspaceRooms(socket, workspaceId)
        socket.emit('workspace:access-revoked', { workspaceId })
      }),
  )
}

export async function notifyWorkspaceRoleChanged(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  const sockets = await fetchSockets(userRoom(userId))
  await Promise.all(
    sockets.map(async (socket) => {
      if (socket.rooms.has(workspaceRoom(workspaceId))) {
        await setWorkspaceRole(socket, workspaceId, role)
      }
      socket.emit('workspace:role-changed', { workspaceId, role })
    }),
  )
}

export async function revokeWorkspaceAccessForAll(workspaceId: string): Promise<void> {
  const sockets = await fetchSockets(workspaceRoom(workspaceId))
  await Promise.all(
    sockets.map(async (socket) => {
      await leaveWorkspaceRooms(socket, workspaceId)
      socket.emit('workspace:access-revoked', { workspaceId })
    }),
  )
}

export async function closeSocketServer(): Promise<void> {
  const io = realtimeServer
  realtimeServer = null
  if (!io) return
  await new Promise<void>((resolve) => io.close(() => resolve()))
}
