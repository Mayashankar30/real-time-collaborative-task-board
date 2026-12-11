import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AuthError } from '../components/AuthError'
import type {
  RealtimeBoardSummary,
  RealtimeCardSummary,
  RealtimeListSummary,
} from '@syncboard/shared'
import {
  getRealtimeSocket,
  joinBoardRoom,
  joinWorkspaceRoom,
} from '../features/realtime/socket.service'
import { useRealtimeStore } from '../features/realtime/realtime.store'
import {
  createBoard,
  createCard,
  createList,
  deleteBoard,
  deleteCard,
  deleteList,
  fetchBoard,
  fetchBoards,
  BoardApiError,
  getBoardErrorMessage,
  moveCard,
  reorderLists,
  updateBoard,
  updateCard,
  updateList,
  type BoardCard,
  type BoardDetails,
  type BoardList,
  type BoardSummary,
  type CardInput,
  type CardPriority,
} from '../features/boards/board.api'
import { fetchWorkspaceMembers, type WorkspaceMember } from '../features/workspaces/workspace.api'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { useAuthStore } from '../features/auth/auth.store'
import { isTransientApiFailure } from '../features/offline/api-connectivity'
import {
  cacheBoard,
  enqueueOfflineOperation,
  getOfflineOperations,
} from '../features/offline/offline.database'
import {
  createOfflineCard,
  createOfflineDeleteOperation,
  createOfflineMoveOperation,
  createOfflineUpdateOperation,
  applyOfflineOperations,
} from '../features/offline/offline.mutations'
import { useOfflineStore } from '../features/offline/offline.store'
import { ActivityFeed } from '../features/activities/ActivityFeed'
import { boardVisibleToRole } from '../features/boards/board-visibility'

const fieldClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-400'
const secondaryButton =
  'rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50'
const primaryButton =
  'rounded-lg bg-cyan-400 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50'
const dangerButton =
  'rounded-lg border border-rose-900/70 px-3 py-2 text-sm font-medium text-rose-300 hover:bg-rose-950/50'

function rolePermissions(role: string | undefined) {
  return {
    manageBoards: role === 'Owner' || role === 'Admin',
    manageLists: role === 'Owner' || role === 'Admin',
    manageCards: role === 'Owner' || role === 'Admin' || role === 'Member',
  }
}

function BoardHeader({ workspaceName }: { workspaceName: string }) {
  const connectionStatus = useRealtimeStore((state) => state.connectionStatus)
  const statusLabel =
    connectionStatus === 'connected'
      ? 'Connected'
      : connectionStatus === 'reconnecting'
        ? 'Reconnecting'
        : 'Disconnected'
  const statusColor =
    connectionStatus === 'connected'
      ? 'text-emerald-300'
      : connectionStatus === 'reconnecting'
        ? 'text-amber-300'
        : 'text-slate-400'

  return (
    <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4 sm:px-8">
      <Link to="/" className="text-lg font-semibold tracking-tight">
        SyncBoard
      </Link>
      <div className="flex items-center gap-3">
        <span className="hidden max-w-[35vw] truncate text-sm text-slate-400 sm:inline">
          {workspaceName}
        </span>
        <span
          className={`flex items-center gap-1.5 text-xs ${statusColor}`}
          role="status"
          aria-live="polite"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              connectionStatus === 'connected'
                ? 'bg-emerald-400'
                : connectionStatus === 'reconnecting'
                  ? 'animate-pulse bg-amber-400'
                  : 'bg-slate-500'
            }`}
          />
          {statusLabel}
        </span>
      </div>
    </header>
  )
}

export function BoardsPage() {
  const { workspaceId = '' } = useParams()
  const navigate = useNavigate()
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const isLoadingWorkspaces = useWorkspaceStore((state) => state.isLoading)
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const workspace = workspaces.find((item) => item.id === workspaceId)
  const permissions = rolePermissions(workspace?.role)
  const [boards, setBoards] = useState<BoardSummary[]>([])
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState('')
  const isLoading = loadedWorkspaceId !== workspaceId
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [editingDescription, setEditingDescription] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    void loadWorkspaces()
  }, [loadWorkspaces])

  useEffect(() => {
    if (!workspaceId) return
    let active = true
    void fetchBoards(workspaceId)
      .then((nextBoards) => {
        if (active) {
          setBoards(nextBoards)
          setError(null)
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(getBoardErrorMessage(cause))
      })
      .finally(() => {
        if (active) setLoadedWorkspaceId(workspaceId)
      })
    return () => {
      active = false
    }
  }, [workspaceId])

  useEffect(() => {
    const socket = getRealtimeSocket()
    let joining = false
    let joined = false
    const joinRoom = async () => {
      if (!socket.connected || joining || joined) return
      joining = true
      try {
        const result = await joinWorkspaceRoom(socket, workspaceId)
        if (!result.ok) {
          setError(result.error ?? 'Workspace live updates are unavailable.')
          return
        }
        joined = true
      } catch {
        setError('Unable to join live workspace updates. Reconnecting…')
      } finally {
        joining = false
      }
    }
    const handleConnect = () => {
      joined = false
      void joinRoom()
    }
    const handleDisconnect = () => {
      joined = false
    }
    const handleBoardCreated = (event: { workspaceId: string; data?: RealtimeBoardSummary }) => {
      if (event.workspaceId !== workspaceId || !event.data) return
      setBoards((current) =>
        current.some((board) => board.id === event.data!.id)
          ? current
          : [...current, event.data!].sort((a, b) => a.position - b.position),
      )
    }
    const handleBoardUpdated = (event: { workspaceId: string; data?: RealtimeBoardSummary }) => {
      if (event.workspaceId !== workspaceId || !event.data) return
      setBoards((current) =>
        current.map((board) => (board.id === event.data!.id ? event.data! : board)),
      )
    }
    const handleBoardDeleted = (event: { workspaceId: string; entityId: string }) => {
      if (event.workspaceId !== workspaceId) return
      setBoards((current) => current.filter((board) => board.id !== event.entityId))
    }

    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)
    socket.on('board:created', handleBoardCreated)
    socket.on('board:updated', handleBoardUpdated)
    socket.on('board:deleted', handleBoardDeleted)
    if (socket.connected) void joinRoom()

    return () => {
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('board:created', handleBoardCreated)
      socket.off('board:updated', handleBoardUpdated)
      socket.off('board:deleted', handleBoardDeleted)
      socket.emit('workspace:leave', { workspaceId })
    }
  }, [workspaceId])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!permissions.manageBoards) return
    if (!title.trim()) return
    setIsCreating(true)
    setError(null)
    try {
      const board = await createBoard(workspaceId, {
        title: title.trim(),
        description: description.trim(),
      })
      setBoards((current) => [...current, board])
      setTitle('')
      setDescription('')
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    } finally {
      setIsCreating(false)
    }
  }

  async function handleRename(board: BoardSummary) {
    if (!permissions.manageBoards) return
    const nextTitle = editingTitle.trim()
    if (!nextTitle || !editingBoardId) return
    setIsSaving(true)
    setError(null)
    try {
      const updated = await updateBoard(workspaceId, board.id, {
        title: nextTitle,
        description: editingDescription.trim(),
      })
      setBoards((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      setEditingBoardId(null)
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete(board: BoardSummary) {
    if (!permissions.manageBoards) return
    if (!window.confirm(`Delete "${board.title}" and all of its lists and cards?`)) return
    setError(null)
    try {
      await deleteBoard(workspaceId, board.id)
      setBoards((current) => current.filter((item) => item.id !== board.id))
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    }
  }

  if (!workspace && !isLoadingWorkspaces) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100">
        <BoardHeader workspaceName="Workspace" />
        <div className="mx-auto max-w-3xl px-5 py-12">
          <AuthError message="Workspace not found or you do not have access." />
          <Link className="mt-5 inline-block text-sm text-cyan-300 hover:text-cyan-200" to="/">
            Return to workspaces
          </Link>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <BoardHeader workspaceName={workspace?.name ?? 'Loading workspace…'} />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
        <Link to="/" className="text-sm text-slate-400 hover:text-cyan-300">
          ← Workspaces
        </Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-300">
              {workspace?.role === 'Viewer'
                ? 'Workspace boards'
                : `${workspace?.role ?? 'Workspace'} boards`}
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Boards</h1>
            <p className="mt-2 text-sm text-slate-400">
              Organize your team’s work into focused, flexible boards.
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-6">
            <AuthError message={error} />
          </div>
        )}

        {permissions.manageBoards && (
          <form
            className="mt-7 grid gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"
            onSubmit={(event) => void handleCreate(event)}
          >
            <label className="block text-xs font-medium text-slate-300">
              Board title
              <input
                className={`${fieldClass} mt-2`}
                value={title}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Product roadmap"
                required
              />
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Description
              <input
                className={`${fieldClass} mt-2`}
                value={description}
                maxLength={1000}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What this board is for"
              />
            </label>
            <button type="submit" className={primaryButton} disabled={isCreating}>
              {isCreating ? 'Creating…' : '＋ Create board'}
            </button>
          </form>
        )}

        {isLoading ? (
          <p role="status" className="mt-8 text-sm text-slate-400">
            Loading boards…
          </p>
        ) : boards.length ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {boards.map((board) => (
              <article
                key={board.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-600"
              >
                {permissions.manageBoards && editingBoardId === board.id ? (
                  <div className="space-y-3">
                    <input
                      className={fieldClass}
                      aria-label="Board title"
                      value={editingTitle}
                      maxLength={120}
                      onChange={(event) => setEditingTitle(event.target.value)}
                    />
                    <textarea
                      className={fieldClass}
                      aria-label="Board description"
                      rows={2}
                      maxLength={1000}
                      value={editingDescription}
                      onChange={(event) => setEditingDescription(event.target.value)}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={primaryButton}
                        disabled={isSaving}
                        onClick={() => void handleRename(board)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => setEditingBoardId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="block w-full text-left"
                      onClick={() => navigate(`/workspaces/${workspaceId}/boards/${board.id}`)}
                    >
                      <span className="block text-lg font-semibold">{board.title}</span>
                      <span className="mt-2 line-clamp-2 block min-h-10 text-sm leading-5 text-slate-400">
                        {board.description || 'No description'}
                      </span>
                    </button>
                    <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
                      <button
                        type="button"
                        className="text-sm font-medium text-cyan-300 hover:text-cyan-200"
                        onClick={() => navigate(`/workspaces/${workspaceId}/boards/${board.id}`)}
                      >
                        Open board →
                      </button>
                      {permissions.manageBoards && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className="text-xs text-slate-300 hover:text-white"
                            onClick={() => {
                              setEditingBoardId(board.id)
                              setEditingTitle(board.title)
                              setEditingDescription(board.description)
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="text-xs text-rose-300 hover:text-rose-200"
                            onClick={() => void handleDelete(board)}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 px-6 py-16 text-center">
            <p className="text-sm font-medium text-cyan-300">A clear view of what’s next</p>
            <h2 className="mt-2 text-xl font-semibold">No boards yet</h2>
            <p className="mt-2 text-sm text-slate-400">
              {permissions.manageBoards
                ? 'Create a board to start planning work with your team.'
                : 'A workspace administrator can create the first board.'}
            </p>
          </div>
        )}
        {workspaceId && <ActivityFeed workspaceId={workspaceId} />}
      </div>
    </main>
  )
}

function toLocalDateTime(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function fromLocalDateTime(value: string): string | null {
  return value ? new Date(value).toISOString() : null
}

function optimisticMove(
  board: BoardDetails,
  cardId: string,
  destinationListId: string,
  destinationPosition: number,
): BoardDetails {
  const sourceList = board.lists.find((list) => list.cards.some((card) => card.id === cardId))
  const destinationList = board.lists.find((list) => list.id === destinationListId)
  if (!sourceList || !destinationList) return board
  const card = sourceList.cards.find((item) => item.id === cardId)
  if (!card) return board

  const sourceCards = sourceList.cards.filter((item) => item.id !== cardId)
  const targetCards =
    sourceList.id === destinationList.id ? sourceCards : [...destinationList.cards]
  const nextPosition = Math.max(0, Math.min(destinationPosition, targetCards.length))
  const movedCard = { ...card, listId: destinationListId }
  targetCards.splice(nextPosition, 0, movedCard)

  return {
    ...board,
    lists: board.lists.map((list) => {
      if (list.id === sourceList.id && list.id === destinationList.id) {
        return { ...list, cards: targetCards.map((item, position) => ({ ...item, position })) }
      }
      if (list.id === sourceList.id) {
        return { ...list, cards: sourceCards.map((item, position) => ({ ...item, position })) }
      }
      if (list.id === destinationList.id) {
        return { ...list, cards: targetCards.map((item, position) => ({ ...item, position })) }
      }
      return list
    }),
  }
}

function upsertRealtimeCard(
  board: BoardDetails,
  card: BoardCard | RealtimeCardSummary,
  force = false,
): BoardDetails {
  const normalizedCard: BoardCard = {
    ...card,
    assigneeId: card.assigneeId ?? null,
    assignee: card.assignee ?? null,
    dueDate: card.dueDate ?? null,
  }
  const existingCard = board.lists
    .flatMap((list) => list.cards)
    .find((existing) => existing.id === normalizedCard.id)
  if (
    existingCard &&
    (existingCard.version >= normalizedCard.version ||
      (!force && (existingCard.syncStatus === 'pending' || existingCard.syncStatus === 'conflict')))
  ) {
    return board
  }

  const lists = board.lists.map((list) => ({
    ...list,
    cards: list.cards.filter((existing) => existing.id !== normalizedCard.id),
  }))
  const destination = lists.find((list) => list.id === normalizedCard.listId)
  if (!destination) return board
  destination.cards.push(normalizedCard)

  return {
    ...board,
    lists: lists.map((list) => ({
      ...list,
      cards: [...list.cards]
        .sort((left, right) => left.position - right.position)
        .map((item, position) => ({ ...item, position })),
    })),
  }
}

interface CardDialogProps {
  card: BoardCard | null
  listTitle: string
  members: WorkspaceMember[]
  canEdit: boolean
  isSaving: boolean
  conflictCard: BoardCard | null
  onClose: () => void
  onSave: (input: CardInput) => Promise<void>
  onDelete: () => Promise<void>
  onReloadLatest: () => void
}

function CardDialog({
  card,
  listTitle,
  members,
  canEdit,
  isSaving,
  conflictCard,
  onClose,
  onSave,
  onDelete,
  onReloadLatest,
}: CardDialogProps) {
  const [title, setTitle] = useState(card?.title ?? '')
  const [description, setDescription] = useState(card?.description ?? '')
  const [assigneeId, setAssigneeId] = useState(card?.assigneeId ?? '')
  const [dueDate, setDueDate] = useState(toLocalDateTime(card?.dueDate ?? null))
  const [priority, setPriority] = useState<CardPriority>(card?.priority ?? 'Medium')
  const [labels, setLabels] = useState(card?.labels.join(', ') ?? '')
  const [validationError, setValidationError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextLabels = labels
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean)
    if (!title.trim()) {
      setValidationError('A card title is required.')
      return
    }
    if (nextLabels.length > 20 || nextLabels.some((label) => label.length > 32)) {
      setValidationError('Use up to 20 labels, each 32 characters or fewer.')
      return
    }
    if (new Set(nextLabels.map((label) => label.toLowerCase())).size !== nextLabels.length) {
      setValidationError('Labels must be unique.')
      return
    }
    setValidationError(null)
    await onSave({
      title: title.trim(),
      description: description.trim(),
      assigneeId: assigneeId || null,
      dueDate: fromLocalDateTime(dueDate),
      priority,
      labels: nextLabels,
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-dialog-title"
        className="my-auto w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-cyan-300">{listTitle}</p>
            <h2 id="card-dialog-title" className="mt-1 text-xl font-semibold">
              {card ? 'Card details' : 'Create card'}
            </h2>
          </div>
          <button
            type="button"
            className={secondaryButton}
            onClick={onClose}
            aria-label="Close card details"
          >
            ✕
          </button>
        </div>
        {conflictCard && (
          <div
            role="alert"
            className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-800/70 bg-amber-950/30 p-3"
          >
            <p className="text-sm text-amber-200">
              This card was updated by another user. Your changes were not saved.
            </p>
            <button type="button" className={secondaryButton} onClick={onReloadLatest}>
              Reload latest card
            </button>
          </div>
        )}
        <form className="mt-6 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <label className="block text-xs font-medium text-slate-300">
            Title
            <input
              autoFocus
              className={`${fieldClass} mt-2`}
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={!canEdit}
            />
          </label>
          <label className="block text-xs font-medium text-slate-300">
            Description
            <textarea
              className={`${fieldClass} mt-2`}
              rows={4}
              maxLength={5000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={!canEdit}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-300">
              Assignee
              <select
                className={`${fieldClass} mt-2`}
                value={assigneeId}
                onChange={(event) => setAssigneeId(event.target.value)}
                disabled={!canEdit}
              >
                <option value="">Unassigned</option>
                {members.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Due date
              <input
                type="datetime-local"
                className={`${fieldClass} mt-2`}
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                disabled={!canEdit}
              />
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Priority
              <select
                className={`${fieldClass} mt-2`}
                value={priority}
                onChange={(event) => setPriority(event.target.value as CardPriority)}
                disabled={!canEdit}
              >
                {(['Low', 'Medium', 'High', 'Urgent'] as const).map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Labels <span className="font-normal text-slate-500">(comma-separated)</span>
              <input
                className={`${fieldClass} mt-2`}
                value={labels}
                onChange={(event) => setLabels(event.target.value)}
                placeholder="design, launch"
                disabled={!canEdit}
              />
            </label>
          </div>
          {validationError && <p className="text-sm text-rose-300">{validationError}</p>}
          <div className="flex flex-wrap justify-between gap-3 border-t border-slate-800 pt-4">
            <div>
              {card && canEdit && (
                <button type="button" className={dangerButton} onClick={() => void onDelete()}>
                  Delete card
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" className={secondaryButton} onClick={onClose}>
                Close
              </button>
              {canEdit && (
                <button type="submit" className={primaryButton} disabled={isSaving}>
                  {isSaving ? 'Saving…' : card ? 'Save changes' : 'Create card'}
                </button>
              )}
            </div>
          </div>
        </form>
      </section>
    </div>
  )
}

export function BoardDetailPage() {
  const { workspaceId = '', boardId = '' } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const searchCardId = searchParams.get('cardId')
  const searchListId = searchParams.get('listId')
  const focusedListKey = useRef('')
  const user = useAuthStore((state) => state.user)
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const workspace = workspaces.find((item) => item.id === workspaceId)
  const connectionStatus = useOfflineStore((state) => state.connectionStatus)
  const permissions = rolePermissions(workspace?.role)
  const [board, setBoard] = useState<BoardDetails | null>(null)
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [boardSource, setBoardSource] = useState<'live' | 'cached'>('live')
  const [loadedBoardKey, setLoadedBoardKey] = useState('')
  const requestKey = `${workspaceId}:${boardId}`
  const isLoading = loadedBoardKey !== requestKey
  const [error, setError] = useState<string | null>(null)
  const [isCreatingList, setIsCreatingList] = useState(false)
  const [newListTitle, setNewListTitle] = useState('')
  const [editingListId, setEditingListId] = useState<string | null>(null)
  const [editingListTitle, setEditingListTitle] = useState('')
  const [modalListId, setModalListId] = useState<string | null>(null)
  const [activeCard, setActiveCard] = useState<BoardCard | null>(null)
  const [conflictCard, setConflictCard] = useState<BoardCard | null>(null)
  const [isSavingCard, setIsSavingCard] = useState(false)
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null)
  const [draggedListId, setDraggedListId] = useState<string | null>(null)
  const visibleBoard = useMemo(
    () => (board ? boardVisibleToRole(board, workspace?.role, user?.id) : null),
    [board, user?.id, workspace?.role],
  )
  const selectedCard =
    activeCard && visibleBoard
      ? (visibleBoard.lists
          .flatMap((list) => list.cards)
          .find((card) => card.id === activeCard.id) ??
        (workspace?.role === 'Viewer' ? null : activeCard))
      : workspace?.role === 'Viewer'
        ? null
        : activeCard

  useEffect(() => {
    void loadWorkspaces()
  }, [loadWorkspaces])

  useEffect(() => {
    if (!workspaceId || !boardId) return
    let active = true
    void Promise.all([
      fetchBoard(workspaceId, boardId),
      fetchWorkspaceMembers(workspaceId).catch(() => []),
      user ? getOfflineOperations(user.id) : Promise.resolve([]),
    ])
      .then(([nextBoard, nextMembers, operations]) => {
        if (!active) return
        const mergedBoard =
          workspace && workspace.role !== 'Viewer'
            ? applyOfflineOperations(nextBoard, operations)
            : nextBoard
        setBoard(boardVisibleToRole(mergedBoard, workspace?.role, user?.id))
        setMembers(nextMembers)
        setBoardSource(useOfflineStore.getState().connectionStatus === 'online' ? 'live' : 'cached')
        setError(null)
      })
      .catch((cause: unknown) => {
        if (active) setError(getBoardErrorMessage(cause))
      })
      .finally(() => {
        if (active) setLoadedBoardKey(requestKey)
      })
    return () => {
      active = false
    }
  }, [workspaceId, boardId, requestKey, user, workspace])

  useEffect(() => {
    if (!visibleBoard || !user) return
    void cacheBoard(user.id, workspaceId, visibleBoard).catch((cause: unknown) => {
      useOfflineStore
        .getState()
        .setStorageError(cause instanceof Error ? cause.message : 'Unable to cache this board.')
    })
  }, [visibleBoard, user, workspaceId])

  useEffect(() => {
    if (!visibleBoard) return
    if (searchCardId) {
      const card = visibleBoard.lists
        .flatMap((list) => list.cards)
        .find((item) => item.id === searchCardId)
      if (!card || activeCard?.id === card.id) return
      const frame = window.requestAnimationFrame(() => {
        setModalListId(card.listId)
        setActiveCard(card)
      })
      return () => window.cancelAnimationFrame(frame)
    }
    if (searchListId) {
      const focusKey = `${boardId}:${searchListId}`
      if (focusedListKey.current === focusKey) return
      const frame = window.requestAnimationFrame(() => {
        const element = document.getElementById(`board-list-${searchListId}`)
        if (!element) return
        element.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
        focusedListKey.current = focusKey
      })
      return () => window.cancelAnimationFrame(frame)
    }
  }, [activeCard?.id, visibleBoard, boardId, searchCardId, searchListId])

  useEffect(() => {
    if (!user) return
    const handleOfflineBoardUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ board: BoardDetails }>).detail
      if (detail?.board.id !== boardId) return
      if (workspace?.role === 'Viewer') return
      setBoard(boardVisibleToRole(detail.board, workspace?.role, user.id))
      setBoardSource(useOfflineStore.getState().connectionStatus === 'online' ? 'live' : 'cached')
      if (
        activeCard &&
        !detail.board.lists.flatMap((list) => list.cards).some((card) => card.id === activeCard.id)
      ) {
        setActiveCard(null)
        setModalListId(null)
      }
    }
    window.addEventListener('syncboard:offline-board-updated', handleOfflineBoardUpdate)
    return () =>
      window.removeEventListener('syncboard:offline-board-updated', handleOfflineBoardUpdate)
  }, [activeCard, boardId, user, workspace])

  useEffect(() => {
    const socket = getRealtimeSocket()
    let joining = false
    let joined = false
    const joinRooms = async () => {
      if (!socket.connected || joining || joined) return
      joining = true
      try {
        const workspaceResult = await joinWorkspaceRoom(socket, workspaceId)
        if (!workspaceResult.ok) {
          setError(workspaceResult.error ?? 'Workspace live updates are unavailable.')
          return
        }
        const boardResult = await joinBoardRoom(socket, workspaceId, boardId)
        if (!boardResult.ok) {
          setError(boardResult.error ?? 'Board live updates are unavailable.')
          return
        }
        joined = true
        const [latestBoard, operations] = await Promise.all([
          fetchBoard(workspaceId, boardId),
          user ? getOfflineOperations(user.id) : Promise.resolve([]),
        ])
        const mergedBoard =
          workspace && workspace.role !== 'Viewer'
            ? applyOfflineOperations(latestBoard, operations)
            : latestBoard
        setBoard(boardVisibleToRole(mergedBoard, workspace?.role, user?.id))
        setBoardSource('live')
      } catch {
        setError('Unable to refresh live board data. Reconnecting…')
      } finally {
        joining = false
      }
    }
    const handleConnect = () => {
      joined = false
      void joinRooms()
    }
    const handleDisconnect = () => {
      joined = false
    }
    const matchesBoard = (event: { workspaceId: string; boardId: string }) =>
      event.workspaceId === workspaceId && event.boardId === boardId
    const handleBoardUpdated = (event: {
      workspaceId: string
      boardId: string
      data?: RealtimeBoardSummary
    }) => {
      if (!matchesBoard(event) || !event.data) return
      setBoard((current) => (current ? { ...current, ...event.data } : current))
    }
    const handleBoardDeleted = (event: {
      workspaceId: string
      boardId: string
      entityId: string
    }) => {
      if (matchesBoard(event)) navigate(`/workspaces/${workspaceId}/boards`)
    }
    const handleListCreated = (event: {
      workspaceId: string
      boardId: string
      data?: RealtimeListSummary
    }) => {
      if (!matchesBoard(event) || !event.data) return
      setBoard((current) => {
        if (!current || current.lists.some((list) => list.id === event.data!.id)) return current
        const list: BoardList = { ...event.data!, cards: [] }
        return {
          ...current,
          lists: [...current.lists, list].sort((left, right) => left.position - right.position),
        }
      })
    }
    const handleListUpdated = (event: {
      workspaceId: string
      boardId: string
      data?: RealtimeListSummary
    }) => {
      if (!matchesBoard(event) || !event.data) return
      setBoard((current) =>
        current
          ? {
              ...current,
              lists: current.lists.map((list) =>
                list.id === event.data!.id ? { ...list, ...event.data } : list,
              ),
            }
          : current,
      )
    }
    const handleListDeleted = (event: {
      workspaceId: string
      boardId: string
      entityId: string
    }) => {
      if (!matchesBoard(event)) return
      setBoard((current) =>
        current
          ? {
              ...current,
              lists: current.lists
                .filter((list) => list.id !== event.entityId)
                .map((list, position) => ({ ...list, position })),
            }
          : current,
      )
      setModalListId((current) => (current === event.entityId ? null : current))
      setActiveCard((current) => (current?.listId === event.entityId ? null : current))
    }
    const handleListsReordered = (event: {
      workspaceId: string
      boardId: string
      data?: RealtimeListSummary[]
    }) => {
      if (!matchesBoard(event) || !event.data) return
      setBoard((current) => {
        if (!current) return current
        const listsById = new Map(current.lists.map((list) => [list.id, list]))
        return {
          ...current,
          lists: event.data!.flatMap((summary) => {
            const existing = listsById.get(summary.id)
            return existing ? [{ ...existing, ...summary }] : []
          }),
        }
      })
    }
    const handleCardCreated = (event: {
      workspaceId: string
      boardId: string
      data?: RealtimeCardSummary
    }) => {
      if (!matchesBoard(event) || !event.data) return
      setBoard((current) => (current ? upsertRealtimeCard(current, event.data!) : current))
    }
    const handleCardUpdated = handleCardCreated
    const handleCardMoved = handleCardCreated
    const handleCardReordered = handleCardCreated
    const handleCardDeleted = (event: {
      workspaceId: string
      boardId: string
      entityId: string
    }) => {
      if (!matchesBoard(event)) return
      setBoard((current) =>
        current
          ? {
              ...current,
              lists: current.lists.map((list) => ({
                ...list,
                cards: list.cards
                  .filter(
                    (card) =>
                      card.id !== event.entityId ||
                      card.syncStatus === 'pending' ||
                      card.syncStatus === 'conflict',
                  )
                  .map((card, position) => ({ ...card, position })),
              })),
            }
          : current,
      )
      setActiveCard((current) =>
        current?.id === event.entityId &&
        current.syncStatus !== 'pending' &&
        current.syncStatus !== 'conflict'
          ? null
          : current,
      )
    }

    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)
    socket.on('board:updated', handleBoardUpdated)
    socket.on('board:deleted', handleBoardDeleted)
    socket.on('list:created', handleListCreated)
    socket.on('list:updated', handleListUpdated)
    socket.on('list:deleted', handleListDeleted)
    socket.on('list:reordered', handleListsReordered)
    socket.on('card:created', handleCardCreated)
    socket.on('card:updated', handleCardUpdated)
    socket.on('card:deleted', handleCardDeleted)
    socket.on('card:moved', handleCardMoved)
    socket.on('card:reordered', handleCardReordered)
    if (socket.connected) void joinRooms()

    return () => {
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('board:updated', handleBoardUpdated)
      socket.off('board:deleted', handleBoardDeleted)
      socket.off('list:created', handleListCreated)
      socket.off('list:updated', handleListUpdated)
      socket.off('list:deleted', handleListDeleted)
      socket.off('list:reordered', handleListsReordered)
      socket.off('card:created', handleCardCreated)
      socket.off('card:updated', handleCardUpdated)
      socket.off('card:deleted', handleCardDeleted)
      socket.off('card:moved', handleCardMoved)
      socket.off('card:reordered', handleCardReordered)
      socket.emit('board:leave', { workspaceId, boardId })
      socket.emit('workspace:leave', { workspaceId })
    }
  }, [workspaceId, boardId, navigate, user, workspace])

  function isDefinitelyOffline(): boolean {
    return (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      useOfflineStore.getState().connectionStatus === 'offline'
    )
  }

  async function saveCardOffline(input: CardInput, createOperationId?: string): Promise<void> {
    if (!board || !user || !workspace) {
      throw new Error('Offline card changes require a cached workspace and board.')
    }

    if (selectedCard) {
      const currentCard = board.lists
        .flatMap((list) => list.cards)
        .find((card) => card.id === selectedCard.id)
      if (!currentCard) throw new Error('This card is no longer available in the cached board.')
      if (
        input.assigneeId &&
        input.assigneeId !== currentCard.assigneeId &&
        input.assigneeId !== workspace.ownerId &&
        !members.some((member) => member.userId === input.assigneeId)
      ) {
        throw new Error('Assignee information is not available offline. Reconnect and try again.')
      }
      const result = createOfflineUpdateOperation(
        user.id,
        workspaceId,
        board,
        currentCard,
        input,
        members,
        workspace,
      )
      await enqueueOfflineOperation(result.operation)
      setBoard((current) => (current ? upsertRealtimeCard(current, result.card, true) : current))
      setActiveCard(result.card)
    } else {
      if (
        input.assigneeId &&
        input.assigneeId !== workspace.ownerId &&
        !members.some((member) => member.userId === input.assigneeId)
      ) {
        throw new Error('Assignee information is not available offline. Reconnect and try again.')
      }
      if (!modalListId) throw new Error('Choose a list before creating a card.')
      const result = createOfflineCard(
        user.id,
        workspaceId,
        board,
        modalListId,
        input,
        members,
        workspace,
        createOperationId,
      )
      await enqueueOfflineOperation(result.operation)
      setBoard((current) =>
        current
          ? {
              ...current,
              lists: current.lists.map((list) =>
                list.id === modalListId ? { ...list, cards: [...list.cards, result.card] } : list,
              ),
            }
          : current,
      )
      setActiveCard(result.card)
    }

    setBoardSource('cached')
    setError(null)
    if (user) void useOfflineStore.getState().refreshQueue(user.id)
  }

  async function handleAddList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!permissions.manageLists) return
    if (!newListTitle.trim() || !board) return
    setError(null)
    try {
      const list = await createList(workspaceId, boardId, newListTitle.trim())
      setBoard((current) => (current ? { ...current, lists: [...current.lists, list] } : current))
      setNewListTitle('')
      setIsCreatingList(false)
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    }
  }

  async function handleRenameList(list: BoardList) {
    if (!permissions.manageLists) return
    if (!editingListTitle.trim()) return
    setError(null)
    try {
      await updateList(workspaceId, boardId, list.id, editingListTitle.trim())
      setBoard((current) =>
        current
          ? {
              ...current,
              lists: current.lists.map((item) =>
                item.id === list.id ? { ...item, title: editingListTitle.trim() } : item,
              ),
            }
          : current,
      )
      setEditingListId(null)
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    }
  }

  async function handleDeleteList(list: BoardList) {
    if (!permissions.manageLists) return
    if (!window.confirm(`Delete "${list.title}" and its cards?`)) return
    setError(null)
    try {
      await deleteList(workspaceId, boardId, list.id)
      setBoard((current) =>
        current
          ? { ...current, lists: current.lists.filter((item) => item.id !== list.id) }
          : current,
      )
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    }
  }

  async function handleSaveCard(input: CardInput) {
    if (!permissions.manageCards) return
    if (!board || !modalListId) return
    setIsSavingCard(true)
    setError(null)
    setConflictCard(null)
    const createOperationId = selectedCard ? undefined : crypto.randomUUID()
    try {
      if (isDefinitelyOffline()) {
        await saveCardOffline(input, createOperationId)
        return
      }

      if (selectedCard) {
        const updated = await updateCard(
          workspaceId,
          boardId,
          selectedCard.id,
          input,
          selectedCard.version,
        )
        setBoard((current) => (current ? upsertRealtimeCard(current, updated, true) : current))
        setActiveCard(updated)
      } else {
        const created = await createCard(
          workspaceId,
          boardId,
          modalListId,
          input,
          createOperationId,
        )
        setBoard((current) =>
          current
            ? {
                ...current,
                lists: current.lists.map((list) =>
                  list.id === modalListId
                    ? {
                        ...list,
                        cards: [...list.cards, created].sort((a, b) => a.position - b.position),
                      }
                    : list,
                ),
              }
            : current,
        )
        setActiveCard(created)
      }
    } catch (cause) {
      if (cause instanceof BoardApiError && cause.status === 409 && cause.currentCard) {
        setConflictCard(cause.currentCard)
      } else if (isTransientApiFailure(cause)) {
        try {
          await saveCardOffline(input, createOperationId)
        } catch (offlineError) {
          setError(getBoardErrorMessage(offlineError))
        }
      } else {
        setError(getBoardErrorMessage(cause))
      }
    } finally {
      setIsSavingCard(false)
    }
  }

  async function handleDeleteCard() {
    if (!permissions.manageCards) return
    if (!selectedCard || !window.confirm(`Delete "${selectedCard.title}"?`)) return
    setError(null)
    setConflictCard(null)

    const queueDelete = async () => {
      if (!board || !user) throw new Error('Offline card changes require a cached board.')
      const currentCard = board?.lists
        .flatMap((list) => list.cards)
        .find((card) => card.id === selectedCard.id)
      if (!currentCard) throw new Error('This card is no longer available in the cached board.')
      const result = createOfflineDeleteOperation(user.id, workspaceId, board, currentCard)
      await enqueueOfflineOperation(result.operation)
      setBoard(result.board)
      setBoardSource('cached')
      setActiveCard(null)
      setModalListId(null)
      void useOfflineStore.getState().refreshQueue(user.id)
    }

    try {
      if (isDefinitelyOffline()) {
        await queueDelete()
        return
      }

      const updatedCards = await deleteCard(
        workspaceId,
        boardId,
        selectedCard.id,
        selectedCard.version,
      )
      setBoard((current) => {
        if (!current) return current
        const withoutDeleted = {
          ...current,
          lists: current.lists.map((list) => ({
            ...list,
            cards: list.cards.filter((card) => card.id !== selectedCard.id),
          })),
        }
        return updatedCards.reduce(
          (nextBoard, card) => upsertRealtimeCard(nextBoard, card),
          withoutDeleted,
        )
      })
      setActiveCard(null)
      setModalListId(null)
    } catch (cause) {
      if (cause instanceof BoardApiError && cause.status === 409 && cause.currentCard) {
        setConflictCard(cause.currentCard)
      } else if (isTransientApiFailure(cause)) {
        try {
          await queueDelete()
        } catch (offlineError) {
          setError(getBoardErrorMessage(offlineError))
        }
      } else {
        setError(getBoardErrorMessage(cause))
      }
    }
  }

  async function handleCardDrop(
    event: DragEvent<HTMLElement>,
    listId: string,
    targetCardId?: string,
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (!draggedCardId || !board || !permissions.manageCards) return
    const snapshot = board
    const targetList = board.lists.find((list) => list.id === listId)
    const sourceList = board.lists.find((list) =>
      list.cards.some((card) => card.id === draggedCardId),
    )
    if (!targetList || !sourceList) return
    const draggedCard = sourceList.cards.find((card) => card.id === draggedCardId)
    if (!draggedCard) return
    const remaining = targetList.cards.filter((card) => card.id !== draggedCardId)
    let position = targetCardId
      ? remaining.findIndex((card) => card.id === targetCardId)
      : remaining.length
    if (position < 0) position = remaining.length
    const next = optimisticMove(board, draggedCardId, listId, position)
    setBoard(next)
    setDraggedCardId(null)
    setError(null)
    setConflictCard(null)

    const queueMove = async () => {
      if (!user) throw new Error('Offline card changes require an active local session.')
      const result = createOfflineMoveOperation(
        user.id,
        workspaceId,
        snapshot,
        draggedCardId,
        listId,
        position,
      )
      if (!result) throw new Error('This card is no longer available in the cached board.')
      await enqueueOfflineOperation(result.operation)
      setBoard(result.board)
      setBoardSource('cached')
      void useOfflineStore.getState().refreshQueue(user.id)
    }

    try {
      if (isDefinitelyOffline()) {
        await queueMove()
        return
      }

      const updatedCards = await moveCard(
        workspaceId,
        boardId,
        draggedCardId,
        listId,
        position,
        draggedCard.version,
      )
      setBoard((current) =>
        current
          ? updatedCards.reduce(
              (nextBoard, card) => upsertRealtimeCard(nextBoard, card, true),
              current,
            )
          : current,
      )
    } catch (cause) {
      if (cause instanceof BoardApiError && cause.status === 409 && cause.currentCard) {
        const latestCard = cause.currentCard
        setBoard((current) => (current ? upsertRealtimeCard(current, latestCard, true) : snapshot))
        setConflictCard(latestCard)
      } else if (isTransientApiFailure(cause)) {
        try {
          await queueMove()
        } catch (offlineError) {
          setBoard(snapshot)
          setError(getBoardErrorMessage(offlineError))
        }
      } else {
        setBoard(snapshot)
        setError(getBoardErrorMessage(cause))
      }
    }
  }

  async function handleReloadLatestCard() {
    if (!conflictCard) return
    setError(null)
    try {
      const latestBoard = await fetchBoard(workspaceId, boardId)
      setBoard(latestBoard)
      if (selectedCard?.id === conflictCard.id) {
        const latestCard =
          latestBoard.lists
            .flatMap((list) => list.cards)
            .find((card) => card.id === conflictCard.id) ?? null
        setActiveCard(latestCard)
        setModalListId(latestCard?.listId ?? null)
      }
      setConflictCard(null)
    } catch (cause) {
      setError(getBoardErrorMessage(cause))
    }
  }

  function handleListDragStart(event: DragEvent<HTMLElement>, listId: string) {
    if (!permissions.manageLists) return
    setDraggedListId(listId)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', listId)
  }

  async function handleListDrop(event: DragEvent<HTMLElement>, targetListId: string) {
    event.preventDefault()
    event.stopPropagation()
    if (!permissions.manageLists || !draggedListId || !board || draggedListId === targetListId) {
      return
    }
    const snapshot = board
    const lists = [...board.lists]
    const sourceIndex = lists.findIndex((list) => list.id === draggedListId)
    const targetIndex = lists.findIndex((list) => list.id === targetListId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const [dragged] = lists.splice(sourceIndex, 1)
    lists.splice(targetIndex, 0, dragged)
    setBoard({ ...board, lists: lists.map((list, position) => ({ ...list, position })) })
    setDraggedListId(null)
    setError(null)
    try {
      await reorderLists(
        workspaceId,
        boardId,
        lists.map((list) => list.id),
      )
    } catch (cause) {
      setBoard(snapshot)
      setError(getBoardErrorMessage(cause))
    }
  }

  if (isLoading) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100">
        <BoardHeader workspaceName={workspace?.name ?? 'Workspace'} />
        <p role="status" className="mx-auto max-w-6xl px-5 py-12 text-sm text-slate-400">
          Loading board…
        </p>
      </main>
    )
  }

  if (!visibleBoard) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100">
        <BoardHeader workspaceName={workspace?.name ?? 'Workspace'} />
        <div className="mx-auto max-w-3xl px-5 py-12">
          <AuthError message={error ?? 'Board not found or you do not have access.'} />
          <Link
            className="mt-5 inline-block text-sm text-cyan-300 hover:text-cyan-200"
            to={`/workspaces/${workspaceId}/boards`}
          >
            Return to boards
          </Link>
        </div>
      </main>
    )
  }

  const displayBoard = visibleBoard
  const cardForModal = selectedCard
  const modalListTitle = displayBoard.lists.find((list) => list.id === modalListId)?.title ?? 'Card'

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <BoardHeader workspaceName={workspace?.name ?? 'Workspace'} />
      <div className="px-4 py-6 sm:px-8">
        <Link
          to={`/workspaces/${workspaceId}/boards`}
          className="text-sm text-slate-400 hover:text-cyan-300"
        >
          ← All boards
        </Link>
        <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-words text-3xl font-semibold tracking-tight">
                {displayBoard.title}
              </h1>
              {workspace && workspace.role !== 'Viewer' && (
                <span className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-400">
                  {workspace.role}
                </span>
              )}
            </div>
            <p className="mt-2 max-w-3xl text-sm text-slate-400">
              {displayBoard.description || 'Plan, prioritize, and move work forward.'}
            </p>
            {(boardSource === 'cached' || connectionStatus === 'offline') && (
              <p
                role="status"
                className="mt-3 inline-flex rounded-full border border-amber-800/70 bg-amber-950/30 px-3 py-1 text-xs text-amber-200"
              >
                {permissions.manageCards
                  ? 'Cached board · offline changes will sync when connected'
                  : 'Cached board · read-only'}
              </p>
            )}
          </div>
          {permissions.manageLists && (
            <button
              type="button"
              className={primaryButton}
              onClick={() => setIsCreatingList((current) => !current)}
            >
              ＋ Add list
            </button>
          )}
        </div>
        {error && (
          <div className="mt-5 max-w-3xl">
            <AuthError message={error} />
          </div>
        )}
        {permissions.manageCards && conflictCard && !selectedCard && (
          <div
            role="alert"
            className="mt-5 flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-800/70 bg-amber-950/30 p-3"
          >
            <p className="text-sm text-amber-200">
              This card was updated by another user. Your changes were not saved.
            </p>
            <button type="button" className={secondaryButton} onClick={handleReloadLatestCard}>
              Reload latest card
            </button>
          </div>
        )}
        {permissions.manageLists && isCreatingList && (
          <form
            className="mt-5 flex max-w-xl flex-wrap gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3"
            onSubmit={(event) => void handleAddList(event)}
          >
            <input
              autoFocus
              className={`${fieldClass} min-w-48 flex-1`}
              value={newListTitle}
              maxLength={100}
              onChange={(event) => setNewListTitle(event.target.value)}
              placeholder="List name"
              required
            />
            <button className={primaryButton} type="submit">
              Add list
            </button>
            <button
              className={secondaryButton}
              type="button"
              onClick={() => setIsCreatingList(false)}
            >
              Cancel
            </button>
          </form>
        )}
        {displayBoard.lists.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 px-6 py-16 text-center">
            <p className="text-lg font-semibold">Start with a list</p>
            <p className="mt-2 text-sm text-slate-400">
              {permissions.manageLists
                ? 'Add a list to define the stages of your workflow.'
                : 'A workspace administrator can add lists to this board.'}
            </p>
          </div>
        ) : (
          <div className="mt-7 flex min-h-[55vh] items-start gap-4 overflow-x-auto pb-5">
            {displayBoard.lists.map((list) => (
              <section
                key={list.id}
                id={`board-list-${list.id}`}
                className="w-[min(86vw,340px)] shrink-0 rounded-2xl border border-slate-800 bg-slate-900/60 p-3 sm:w-[320px]"
                onDragOver={(event) => {
                  if (permissions.manageCards || permissions.manageLists) event.preventDefault()
                }}
                onDrop={(event) => {
                  if (draggedListId) void handleListDrop(event, list.id)
                  else void handleCardDrop(event, list.id)
                }}
              >
                <div
                  className="flex items-center gap-2 px-1 pb-3"
                  draggable={permissions.manageLists}
                  onDragStart={(event) => handleListDragStart(event, list.id)}
                  onDragEnd={() => setDraggedListId(null)}
                >
                  {permissions.manageLists && editingListId === list.id ? (
                    <form
                      className="flex min-w-0 flex-1 gap-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void handleRenameList(list)
                      }}
                    >
                      <input
                        autoFocus
                        className={`${fieldClass} min-w-0`}
                        value={editingListTitle}
                        maxLength={100}
                        onChange={(event) => setEditingListTitle(event.target.value)}
                      />
                      <button type="submit" className="text-sm text-cyan-300">
                        Save
                      </button>
                    </form>
                  ) : (
                    <h2 className="min-w-0 flex-1 truncate font-semibold">{list.title}</h2>
                  )}
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-400">
                    {list.cards.length}
                  </span>
                  {permissions.manageLists && editingListId !== list.id && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className="rounded px-1.5 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
                        aria-label={`Rename ${list.title}`}
                        onClick={() => {
                          setEditingListId(list.id)
                          setEditingListTitle(list.title)
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="rounded px-1.5 py-1 text-xs text-rose-300 hover:bg-rose-950/50"
                        aria-label={`Delete ${list.title}`}
                        onClick={() => void handleDeleteList(list)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </div>
                <div
                  className="min-h-12 space-y-2 rounded-xl"
                  onDragOver={(event) => {
                    if (permissions.manageCards) event.preventDefault()
                  }}
                  onDrop={(event) => {
                    if (draggedCardId) void handleCardDrop(event, list.id)
                  }}
                >
                  {list.cards.map((card) => (
                    <article
                      key={card.id}
                      draggable={permissions.manageCards}
                      onDragStart={(event) => {
                        if (!permissions.manageCards) return
                        event.stopPropagation()
                        setDraggedCardId(card.id)
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', card.id)
                      }}
                      onDragEnd={() => setDraggedCardId(null)}
                      onDragOver={(event) => {
                        if (permissions.manageCards) event.preventDefault()
                      }}
                      onDrop={(event) => void handleCardDrop(event, list.id, card.id)}
                      className={`group rounded-xl border border-slate-700/80 bg-slate-950/80 p-3.5 shadow-sm transition hover:border-slate-600 ${
                        draggedCardId === card.id ? 'opacity-40' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="block w-full text-left"
                        onClick={() => {
                          setModalListId(list.id)
                          setActiveCard(card)
                        }}
                      >
                        <span className="block font-medium leading-5">{card.title}</span>
                        {card.syncStatus && (
                          <span
                            className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] ${
                              card.syncStatus === 'conflict'
                                ? 'bg-rose-950/70 text-rose-200'
                                : card.syncStatus === 'failed'
                                  ? 'bg-rose-950/70 text-rose-200'
                                  : 'bg-amber-950/70 text-amber-200'
                            }`}
                          >
                            {card.syncStatus === 'conflict'
                              ? 'Conflict'
                              : card.syncStatus === 'failed'
                                ? 'Sync failed'
                                : 'Pending sync'}
                          </span>
                        )}
                        {card.description && (
                          <span className="mt-2 line-clamp-2 block text-xs leading-5 text-slate-400">
                            {card.description}
                          </span>
                        )}
                        <span className="mt-3 flex flex-wrap gap-1.5">
                          <span className="rounded-full bg-cyan-950/70 px-2 py-1 text-[10px] font-medium text-cyan-200">
                            {card.priority}
                          </span>
                          {card.labels.map((label) => (
                            <span
                              key={label}
                              className="rounded-full bg-slate-800 px-2 py-1 text-[10px] text-slate-300"
                            >
                              {label}
                            </span>
                          ))}
                        </span>
                        {(card.assignee || card.dueDate) && (
                          <span className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                            {card.assignee && <span>{card.assignee.displayName}</span>}
                            {card.dueDate && (
                              <span>{new Date(card.dueDate).toLocaleDateString()}</span>
                            )}
                          </span>
                        )}
                      </button>
                    </article>
                  ))}
                  {list.cards.length === 0 && (
                    <p className="px-2 py-3 text-center text-xs text-slate-500">
                      {workspace?.role === 'Viewer' ? 'No assigned cards' : 'Drop a card here'}
                    </p>
                  )}
                </div>
                {permissions.manageCards && (
                  <button
                    type="button"
                    className="mt-3 w-full rounded-lg px-3 py-2 text-left text-sm text-slate-400 transition hover:bg-slate-800 hover:text-cyan-200"
                    onClick={() => {
                      setModalListId(list.id)
                      setActiveCard(null)
                    }}
                  >
                    ＋ Add a card
                  </button>
                )}
              </section>
            ))}
          </div>
        )}
        <ActivityFeed workspaceId={workspaceId} boardId={boardId} />
      </div>

      {modalListId && (selectedCard || permissions.manageCards) && (
        <CardDialog
          key={`${selectedCard?.id ?? `new-${modalListId}`}:${selectedCard?.version ?? 'new'}`}
          card={cardForModal}
          listTitle={modalListTitle}
          members={members}
          canEdit={permissions.manageCards}
          isSaving={isSavingCard}
          conflictCard={conflictCard}
          onClose={() => {
            setModalListId(null)
            setActiveCard(null)
            if (searchParams.has('cardId')) {
              const nextParams = new URLSearchParams(searchParams)
              nextParams.delete('cardId')
              setSearchParams(nextParams, { replace: true })
            }
          }}
          onSave={handleSaveCard}
          onDelete={handleDeleteCard}
          onReloadLatest={handleReloadLatestCard}
        />
      )}
    </main>
  )
}
