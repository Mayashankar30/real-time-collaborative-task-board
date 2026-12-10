export interface HealthResponse {
  status: 'ok'
  timestamp: string
}

export interface DatabaseHealthResponse {
  status: 'ok' | 'unavailable'
  database: 'mongodb'
  timestamp: string
}

export type SearchResultType = 'workspace' | 'board' | 'list' | 'card'

export interface SearchResult {
  type: SearchResultType
  id: string
  title: string
  snippet: string | null
  workspace: { id: string; name: string }
  board: { id: string; name: string } | null
  list: { id: string; name: string } | null
  navigationUrl: string
}

export interface SearchResponse {
  results: SearchResult[]
  nextCursor: string | null
}

export type RealtimeWorkspaceRole = 'Owner' | 'Admin' | 'Member' | 'Viewer'

export interface RealtimeBoardSummary {
  id: string
  title: string
  description: string
  position: number
  createdAt: string
  updatedAt: string
}

export interface RealtimeListSummary {
  id: string
  title: string
  boardId: string
  position: number
  createdAt: string
  updatedAt: string
}

export interface RealtimeCardSummary {
  id: string
  title: string
  description: string
  listId: string
  assigneeId: string | null
  assignee: { id: string; email: string; displayName: string } | null
  dueDate: string | null
  priority: 'Low' | 'Medium' | 'High' | 'Urgent'
  labels: string[]
  position: number
  version: number
  createdAt: string
  updatedAt: string
}

export interface BoardRealtimeEvent<T = undefined> {
  workspaceId: string
  boardId: string
  entityId: string
  data?: T
  sourceListId?: string
}

export interface WorkspaceRealtimeEvent {
  workspaceId: string
}

export interface RealtimeActivity {
  id: string
  workspaceId: string
  boardId: string | null
  actorId: string
  actorName: string
  action: string
  targetType: string
  targetId: string | null
  details: string
  createdAt: string
}

export interface RealtimeNotification {
  id: string
  workspaceId: string | null
  type: 'card.assigned' | 'card.updated' | 'workspace.invitation' | 'workspace.role_changed'
  message: string
  relatedEntityId: string | null
  readAt: string | null
  createdAt: string
}

export interface RoomJoinAcknowledgement {
  ok: boolean
  error?: string
}

export interface ClientToServerEvents {
  'workspace:join': (
    input: { workspaceId: string },
    acknowledge: (result: RoomJoinAcknowledgement) => void,
  ) => void
  'workspace:leave': (input: { workspaceId: string }) => void
  'board:join': (
    input: { workspaceId: string; boardId: string },
    acknowledge: (result: RoomJoinAcknowledgement) => void,
  ) => void
  'board:leave': (input: { workspaceId: string; boardId: string }) => void
}

export interface ServerToClientEvents {
  'board:created': (event: BoardRealtimeEvent<RealtimeBoardSummary>) => void
  'board:updated': (event: BoardRealtimeEvent<RealtimeBoardSummary>) => void
  'board:deleted': (event: BoardRealtimeEvent) => void
  'list:created': (event: BoardRealtimeEvent<RealtimeListSummary>) => void
  'list:updated': (event: BoardRealtimeEvent<RealtimeListSummary>) => void
  'list:deleted': (event: BoardRealtimeEvent) => void
  'list:reordered': (event: BoardRealtimeEvent<RealtimeListSummary[]>) => void
  'card:created': (event: BoardRealtimeEvent<RealtimeCardSummary>) => void
  'card:updated': (event: BoardRealtimeEvent<RealtimeCardSummary>) => void
  'card:deleted': (event: BoardRealtimeEvent) => void
  'card:moved': (event: BoardRealtimeEvent<RealtimeCardSummary>) => void
  'card:reordered': (event: BoardRealtimeEvent<RealtimeCardSummary>) => void
  'workspace:access-revoked': (event: WorkspaceRealtimeEvent) => void
  'workspace:role-changed': (
    event: WorkspaceRealtimeEvent & { role: RealtimeWorkspaceRole },
  ) => void
  'activity:created': (event: RealtimeActivity) => void
  'notification:created': (event: {
    notification: RealtimeNotification
    unreadCount: number
  }) => void
  'notifications:unread-count': (event: { unreadCount: number }) => void
}
