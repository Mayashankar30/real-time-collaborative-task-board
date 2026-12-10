import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { flushOfflineQueue, type OfflineMutation } from './offlineSync'

type User = { id: string; email: string; name: string }
type Workspace = { id: string; name: string; role: string }
type ChecklistItem = { id: string; text: string; done: boolean }
type Card = {
  id: string
  listId: string
  title: string
  description: string
  position: number
  archived: boolean
  dueDate?: string | null
  labels: string[]
  assignees: string[]
  checklist: ChecklistItem[]
  version: number
  updatedAt: string
}
type Board = {
  id: string
  workspaceId: string
  name: string
  archived: boolean
  version: number
  lists: { id: string; name: string; position: number; archived: boolean }[]
  cards: Card[]
  members: { id: string; name: string; email: string; role: string }[]
  comments: {
    id: string
    cardId: string
    body: string
    createdAt: string
    userId: string
    userName: string
  }[]
}
type Queued = OfflineMutation
const API = '/api'
const emptyBoard: Board = {
  id: '',
  workspaceId: '',
  name: '',
  archived: false,
  version: 0,
  lists: [],
  cards: [],
  members: [],
  comments: [],
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? (JSON.parse(value) as T) : fallback
  } catch {
    return fallback
  }
}

function formatDescription(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**'))
      return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`'))
      return <code key={index}>{part.slice(1, -1)}</code>
    if (part.startsWith('*') && part.endsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>
    return part
  })
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('orbit-token') ?? '')
  const [user, setUser] = useState<User | null>(() => readStorage('orbit-user', null))
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [boards, setBoards] = useState<{ id: string; name: string; archived: number | boolean }[]>(
    [],
  )
  const [board, setBoard] = useState<Board>(() => {
    const cachedUser = readStorage<User | null>('orbit-user', null)
    return cachedUser?.id && localStorage.getItem('orbit-board-user') === cachedUser.id
      ? readStorage('orbit-board', emptyBoard)
      : emptyBoard
  })
  const [online, setOnline] = useState(navigator.onLine)
  const [syncing, setSyncing] = useState(false)
  const [queued, setQueued] = useState<Queued[]>(() => readStorage('orbit-queue', []))
  const [viewers, setViewers] = useState<{ id: string; name: string }[]>([])
  const [editing, setEditing] = useState<{ cardId: string; userId: string } | null>(null)
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [modal, setModal] = useState<'card' | 'activity' | 'members' | 'notifications' | null>(null)
  const [showArchivedLists, setShowArchivedLists] = useState(false)
  const [showArchivedBoards, setShowArchivedBoards] = useState(false)
  const [notificationCount, setNotificationCount] = useState(0)
  const [activeCardId, setActiveCardId] = useState('')
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login')
  const [authError, setAuthError] = useState('')
  const [busy, setBusy] = useState(false)
  const socketRef = useRef<Socket | null>(null)
  const dragCardRef = useRef<string>('')
  const dragListRef = useRef<string>('')
  const canWrite = Boolean(workspace && workspace.role !== 'Viewer')
  const me = user

  const api = useCallback(
    async (
      path: string,
      options: { method?: string; body?: Record<string, unknown>; queueOnFail?: boolean } = {},
    ) => {
      try {
        const response = await fetch(`${API}${path}`, {
          method: options.method ?? 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`)
        return data
      } catch (error) {
        if (options.queueOnFail && error instanceof TypeError) {
          const next = [
            ...readStorage<Queued[]>('orbit-queue', []),
            { method: options.method ?? 'POST', path, body: options.body ?? {} },
          ]
          setQueued(next)
          localStorage.setItem('orbit-queue', JSON.stringify(next))
          setNotice('Saved offline. This change will sync when your connection returns.')
          return null
        }
        throw error
      }
    },
    [token],
  )

  const updateBoard = useCallback((value: Board) => {
    setBoard(value)
    if (value.id) {
      localStorage.setItem('orbit-board', JSON.stringify(value))
      const cachedUser = readStorage<User | null>('orbit-user', null)
      if (cachedUser?.id) localStorage.setItem('orbit-board-user', cachedUser.id)
    }
  }, [])

  const refreshWorkspace = useCallback(
    async (workspaceId: string) => {
      try {
        const items = await api(`/workspaces/${workspaceId}/boards`)
        setBoards(items)
        if (items.length && !items.some((item: { id: string }) => item.id === board.id)) {
          const next = await api(`/boards/${items[0].id}`)
          updateBoard(next)
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not load boards')
      }
    },
    [api, board.id, updateBoard],
  )

  useEffect(() => {
    const onlineHandler = () => setOnline(true)
    const offlineHandler = () => {
      setOnline(false)
      setNotice('You are offline. Changes will be saved on this device.')
    }
    window.addEventListener('online', onlineHandler)
    window.addEventListener('offline', offlineHandler)
    return () => {
      window.removeEventListener('online', onlineHandler)
      window.removeEventListener('offline', offlineHandler)
    }
  }, [])

  useEffect(() => {
    if (!token) return
    api('/me')
      .then(async (initial: { user: User; workspaces: Workspace[] }) => {
        let data = initial
        const invite = new URLSearchParams(window.location.search).get('invite')
        if (invite) {
          await api(`/invites/${encodeURIComponent(invite)}/accept`, { method: 'POST', body: {} })
          window.history.replaceState({}, '', window.location.pathname)
          data = await api('/me')
          setNotice('You joined the invited workspace.')
        }
        setUser(data.user)
        localStorage.setItem('orbit-user', JSON.stringify(data.user))
        setWorkspaces(data.workspaces)
        if (data.workspaces.length) {
          const active = data.workspaces.find((w) => w.id === workspace?.id) ?? data.workspaces[0]
          setWorkspace(active)
        }
      })
      .catch((error) => {
        if (
          error instanceof Error &&
          /authentication required|session expired|account no longer exists/i.test(error.message)
        ) {
          localStorage.removeItem('orbit-token')
          localStorage.removeItem('orbit-user')
          localStorage.removeItem('orbit-board')
          localStorage.removeItem('orbit-board-user')
          setToken('')
          setUser(null)
          setBoard(emptyBoard)
        } else {
          setNotice(error instanceof Error ? error.message : 'Could not restore session')
        }
      })
  }, [token])

  useEffect(() => {
    if (!token) return
    api('/notifications')
      .then((items: { read: number }[]) =>
        setNotificationCount(items.filter((item) => !item.read).length),
      )
      .catch(() => undefined)
  }, [token, api])

  useEffect(() => {
    if (!workspace) return
    refreshWorkspace(workspace.id)
  }, [workspace?.id])

  useEffect(() => {
    if (!board.id || !token) return
    if (!socketRef.current) {
      const socket = io({ auth: { token }, reconnection: true, reconnectionDelayMax: 5000 })
      socketRef.current = socket
      socket.on('connect', () => {
        setOnline(true)
        setNotice('')
      })
      socket.on('disconnect', () => setOnline(false))
      socket.on('connect_error', () => setOnline(false))
      socket.on('board:changed', (event: { board: Board }) => updateBoard(event.board))
      socket.on('board:presence', setViewers)
      socket.on('card:editing', setEditing)
      socket.on('card:editing:stop', ({ userId, cardId }: { userId: string; cardId: string }) =>
        setEditing((current) =>
          current?.userId === userId && current.cardId === cardId ? null : current,
        ),
      )
      socket.on('board:revoked', ({ boardId }: { boardId: string }) => {
        if (board.id === boardId) {
          setNotice('Your workspace access was removed.')
          setBoard(emptyBoard)
        }
      })
      socket.on('board:deleted', ({ boardId }: { boardId: string }) => {
        if (board.id === boardId) {
          setNotice('This board was deleted.')
          setBoard(emptyBoard)
        }
      })
    } else {
      socketRef.current.auth = { token }
      socketRef.current.connect()
    }
    socketRef.current.emit('board:join', board.id, (result: { board?: Board; error?: string }) => {
      if (result?.board) updateBoard(result.board)
      if (result?.error) setNotice(result.error)
    })
    return () => {
      socketRef.current?.emit('board:leave', board.id)
    }
  }, [board.id, token, updateBoard])

  useEffect(() => {
    if (!online || !token || !queued.length) return
    let active = true
    const sync = async () => {
      setSyncing(true)
      const batch = [...readStorage<Queued[]>('orbit-queue', [])]
      const result = await flushOfflineQueue(batch, async (item) => {
        const response = await fetch(`${API}${item.path}`, {
          method: item.method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(item.body),
        })
        const data = await response.json().catch(() => ({}))
        return { ok: response.ok, status: response.status, conflict: data.conflict }
      })
      if (active) {
        setQueued(result.pending)
        localStorage.setItem('orbit-queue', JSON.stringify(result.pending))
        if (result.conflicts)
          setNotice(
            `${result.conflicts} offline change(s) conflicted with the current board and were not applied. Review the latest board state.`,
          )
        else if (result.warnings.length) setNotice(result.warnings.join(' '))
        else if (!result.pending.length) setNotice('All offline changes synced.')
        if (board.id)
          api(`/boards/${board.id}`)
            .then(updateBoard)
            .catch(() => undefined)
        setSyncing(false)
      }
    }
    void sync()
    return () => {
      active = false
    }
  }, [online, token, queued.length, board.id, api, updateBoard])

  const authenticate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setAuthError('')
    const form = new FormData(event.currentTarget)
    try {
      const data = await api(`/auth/${authMode === 'login' ? 'login' : 'signup'}`, {
        method: 'POST',
        body: Object.fromEntries(form.entries()) as Record<string, string>,
      })
      localStorage.removeItem('orbit-board')
      localStorage.removeItem('orbit-board-user')
      localStorage.removeItem('orbit-queue')
      setBoard(emptyBoard)
      setQueued([])
      setToken(data.token)
      localStorage.setItem('orbit-token', data.token)
      setUser(data.user)
      localStorage.setItem('orbit-user', JSON.stringify(data.user))
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Could not sign in')
    } finally {
      setBusy(false)
    }
  }

  const logout = () => {
    if (
      queued.length &&
      !window.confirm(
        'You have offline changes that have not synced. Signing out will discard them. Continue?',
      )
    )
      return
    socketRef.current?.disconnect()
    socketRef.current = null
    localStorage.removeItem('orbit-token')
    localStorage.removeItem('orbit-user')
    localStorage.removeItem('orbit-board')
    localStorage.removeItem('orbit-board-user')
    localStorage.removeItem('orbit-queue')
    setToken('')
    setUser(null)
    setWorkspace(null)
    setBoard(emptyBoard)
  }

  const selectBoard = async (id: string) => {
    try {
      updateBoard(await api(`/boards/${id}`))
      setSearch('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not open board')
    }
  }

  const createWorkspace = async () => {
    const name = window.prompt('Workspace name')
    if (!name?.trim()) return
    try {
      const created = await api('/workspaces', { method: 'POST', body: { name } })
      const next = { id: created.id, name: created.name, role: created.role }
      setWorkspaces((current) => [...current, next])
      setWorkspace(next)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not create workspace')
    }
  }

  const mutate = async (
    path: string,
    method: string,
    body: Record<string, unknown>,
    optimistic?: (current: Board) => Board,
  ) => {
    if (optimistic) updateBoard(optimistic(board))
    try {
      const data = await api(path, { method, body, queueOnFail: true })
      if (data?.board) updateBoard(data.board)
      if (data?.conflict) setNotice(data.conflict)
      return data
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save your change')
      if (optimistic && online) {
        const latest = await api(`/boards/${board.id}`).catch(() => null)
        if (latest) updateBoard(latest)
      }
      return null
    }
  }

  const addList = async () => {
    const name = window.prompt('New list name')
    if (name?.trim()) {
      const listId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const optimistic = {
        ...board,
        lists: [
          ...board.lists,
          { id: listId, name, position: board.lists.length, archived: false },
        ],
      }
      updateBoard(optimistic)
      const result = await mutate(
        `/boards/${board.id}/lists`,
        'POST',
        { name, id: listId },
        () => optimistic,
      )
      if (result?.board) updateBoard(result.board)
    }
  }

  const addCard = async (listId: string) => {
    const title = window.prompt('Card title')
    if (!title?.trim()) return
    const cardId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const card: Card = {
      id: cardId,
      listId,
      title,
      description: '',
      position: 0,
      archived: false,
      labels: [],
      assignees: [],
      checklist: [],
      version: 0,
      updatedAt: new Date().toISOString(),
    }
    const optimistic = { ...board, cards: [...board.cards, card] }
    updateBoard(optimistic)
    await mutate(`/lists/${listId}/cards`, 'POST', { title, id: cardId }, () => optimistic)
  }

  const moveCard = (cardId: string, listId: string, index: number) => {
    const optimistic = (current: Board) => {
      const cards = current.cards.filter((card) => card.id !== cardId).map((card) => ({ ...card }))
      const target = cards.filter((card) => card.listId === listId)
      const moving = current.cards.find((card) => card.id === cardId)
      if (!moving) return current
      target.splice(Math.min(index, target.length), 0, { ...moving, listId })
      const ordered = cards.filter((card) => card.listId !== listId).concat(target)
      ordered.forEach((card) => {
        card.position = ordered
          .filter((item) => item.listId === card.listId)
          .findIndex((item) => item.id === card.id)
      })
      return { ...current, cards: ordered }
    }
    const next = optimistic(board)
    updateBoard(next)
    void mutate(
      `/cards/${cardId}/move`,
      'POST',
      { listId, index, expectedVersion: board.cards.find((card) => card.id === cardId)?.version },
      () => next,
    )
  }

  const visibleLists = useMemo(
    () =>
      board.lists
        .filter((list) => Boolean(list.archived) === showArchivedLists)
        .sort((a, b) => a.position - b.position),
    [board.lists, showArchivedLists],
  )
  const filteredCards = useMemo(
    () =>
      board.cards.filter((card) => {
        if (filter === 'archived') return card.archived
        if (card.archived) return false
        const q = search.trim().toLowerCase()
        if (q && !`${card.title} ${card.description}`.toLowerCase().includes(q)) return false
        if (filter.startsWith('label:') && !card.labels.includes(filter.slice(6))) return false
        if (filter.startsWith('assignee:') && !card.assignees.includes(filter.slice(9)))
          return false
        if (filter === 'due:none' && card.dueDate) return false
        if (
          filter === 'due:overdue' &&
          (!card.dueDate || new Date(card.dueDate).getTime() >= Date.now())
        )
          return false
        if (filter === 'due:week') {
          const date = card.dueDate ? new Date(card.dueDate).getTime() : 0
          if (!date || date < Date.now() || date > Date.now() + 7 * 86400000) return false
        }
        return true
      }),
    [board.cards, search, filter],
  )

  const activeCard = board.cards.find((card) => card.id === activeCardId)

  if (!token)
    return (
      <div className="auth-page">
        <header className="landing-nav">
          <button
            className="landing-brand"
            type="button"
            onClick={() => setAuthMode('signup')}
            aria-label="Orbit home"
          >
            <span className="landing-brand-mark">o</span>
            <span>orbit</span>
          </button>
          <nav className="landing-links" aria-label="Primary navigation">
            <button type="button" onClick={() => setAuthMode('signup')}>
              Features
            </button>
            <button type="button" onClick={() => setAuthMode('signup')}>
              Solutions
            </button>
            <button type="button" onClick={() => setAuthMode('signup')}>
              Plans
            </button>
            <button type="button" onClick={() => setAuthMode('signup')}>
              Resources
            </button>
          </nav>
          <div className="landing-nav-actions">
            <button className="landing-login" type="button" onClick={() => setAuthMode('login')}>
              Log in
            </button>
            <button className="landing-start" type="button" onClick={() => setAuthMode('signup')}>
              Get Orbit for free
            </button>
          </div>
        </header>
        <main className="landing-main">
          <section className="landing-copy">
            <div className="landing-kicker">CAPTURE. ORGANIZE. DELIVER.</div>
            <h1>Move projects forward, one card at a time.</h1>
            <p>Bring ideas, tasks, and teammates together in one beautifully simple workspace.</p>
            <form className="landing-cta" onSubmit={authenticate}>
              {authMode === 'signup' && (
                <input
                  name="name"
                  aria-label="Your name"
                  autoComplete="name"
                  placeholder="Your name"
                  required
                  maxLength={80}
                />
              )}
              <input
                name="email"
                type="email"
                aria-label="Email address"
                autoComplete="email"
                placeholder="Email address"
                required
              />
              <input
                name="password"
                type="password"
                aria-label="Password"
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                placeholder={authMode === 'login' ? 'Password' : 'Create a password'}
                minLength={authMode === 'login' ? 1 : 10}
                required
              />
              {authError && <div className="landing-error">{authError}</div>}
              <button className="landing-submit" disabled={busy}>
                {busy
                  ? 'Please wait…'
                  : authMode === 'login'
                    ? 'Log in to Orbit'
                    : 'Sign up — it’s free'}
              </button>
            </form>
            <button
              className="landing-switch"
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'signup' : 'login')
                setAuthError('')
              }}
            >
              {authMode === 'login'
                ? 'New to Orbit? Create a free account'
                : 'Already have an account? Log in'}
            </button>
            <div className="landing-demo">
              <strong>Demo</strong> owner@orbit.demo · OrbitDemo123!
            </div>
          </section>
          <section className="landing-preview" aria-label="Orbit board preview">
            <div className="preview-window">
              <div className="preview-topbar">
                <div className="preview-workspace">
                  <span>O</span>
                  <strong>Orbit workspace</strong>
                </div>
                <div className="preview-actions">
                  <i />
                  <i />
                  <b>AM</b>
                </div>
              </div>
              <div className="preview-board">
                <div className="preview-board-title">
                  <strong>Website launch</strong>
                  <span>•••</span>
                </div>
                <div className="preview-columns">
                  {[
                    { name: 'To do', cards: ['Review landing page', 'Plan social posts'] },
                    { name: 'In progress', cards: ['Build launch kit'] },
                    { name: 'Done', cards: ['Approve brand direction'] },
                  ].map((column, columnIndex) => (
                    <div className="preview-column" key={column.name}>
                      <div className="preview-column-title">
                        {column.name}
                        <span>{column.cards.length}</span>
                      </div>
                      {column.cards.map((card, cardIndex) => (
                        <article className="preview-card" key={card}>
                          <div
                            className={`preview-label preview-label-${(columnIndex + cardIndex) % 3}`}
                          />
                          <strong>{card}</strong>
                          <div className="preview-card-meta">
                            <span>☷ 2</span>
                            <span>◷ Dec 12</span>
                            <b>{columnIndex === 1 ? 'TK' : 'AM'}</b>
                          </div>
                        </article>
                      ))}
                      <button type="button">＋ Add a card</button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark small">o</div>
          <span>orbit</span>
          <button className="icon-btn sidebar-menu" title="Account menu" onClick={logout}>
            ↗
          </button>
        </div>
        <div className="workspace-picker">
          <div className="workspace-avatar">{workspace?.name.slice(0, 1).toUpperCase() ?? 'W'}</div>
          <select
            aria-label="Workspace"
            value={workspace?.id ?? ''}
            onChange={(event) =>
              setWorkspace(workspaces.find((item) => item.id === event.target.value) ?? null)
            }
          >
            {workspaces.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button className="icon-btn" title="Create workspace" onClick={createWorkspace}>
            ＋
          </button>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <button className="nav-item active">
          <span>▦</span> Boards
        </button>
        <button className="nav-item" onClick={() => setModal('members')}>
          <span>♧</span> Members <small>{board.members.length}</small>
        </button>
        <div className="board-heading">
          <span className="nav-label">
            {showArchivedBoards ? 'ARCHIVED BOARDS' : 'YOUR BOARDS'}
          </span>
          <button
            className="icon-btn"
            title={showArchivedBoards ? 'Show active boards' : 'Show archived boards'}
            onClick={() => setShowArchivedBoards((value) => !value)}
          >
            {showArchivedBoards ? '↶' : '▱'}
          </button>
          <button
            className="icon-btn"
            title="Create board"
            onClick={async () => {
              const name = window.prompt('Board name')
              if (!name?.trim() || !workspace) return
              try {
                const created = await api(`/workspaces/${workspace.id}/boards`, {
                  method: 'POST',
                  body: { name },
                })
                await refreshWorkspace(workspace.id)
                updateBoard(created)
              } catch (error) {
                setNotice(error instanceof Error ? error.message : 'Could not create board')
              }
            }}
          >
            ＋
          </button>
        </div>
        <div className="board-links">
          {boards
            .filter((item) => Boolean(item.archived) === showArchivedBoards)
            .map((item) => (
              <button
                key={item.id}
                className={`board-link ${board.id === item.id ? 'selected' : ''} ${item.archived ? 'archived-link' : ''}`}
                onClick={() => void selectBoard(item.id)}
              >
                <span className="board-dot" />
                {item.name}
              </button>
            ))}
        </div>
        <div className="sidebar-bottom">
          <div className="avatar">{me?.name.slice(0, 1).toUpperCase()}</div>
          <div className="user-info">
            <strong>{me?.name}</strong>
            <span>{workspace?.role ?? 'Member'}</span>
          </div>
          <button className="icon-btn" title="Sign out" onClick={logout}>
            ⇥
          </button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>{workspace?.name}</span>
            <b>/</b>
            <strong>{board.name || 'Loading board…'}</strong>
          </div>
          <div className="top-actions">
            <label className="searchbox">
              <span>⌕</span>
              <input
                aria-label="Search cards"
                placeholder="Search cards..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <kbd>⌘ K</kbd>
            </label>
            <div className={`connection ${!online ? 'offline' : syncing ? 'syncing' : ''}`}>
              <i />
              {!online ? 'Offline' : syncing ? 'Syncing' : 'Live'}
            </div>
            <div className="presence-stack">
              {viewers.slice(0, 3).map((viewer, index) => (
                <span
                  className={`presence-avatar color-${index % 4}`}
                  title={viewer.name}
                  key={`${viewer.id}-${index}`}
                >
                  {viewer.name[0]}
                </span>
              ))}
              {viewers.length > 3 && <span className="presence-more">+{viewers.length - 3}</span>}
            </div>
            <button
              className="icon-btn"
              title="Board activity"
              onClick={() => setModal('activity')}
            >
              ◷
            </button>
            <button
              className="icon-btn notification-button"
              title="Notifications"
              onClick={() => setModal('notifications')}
            >
              ♧{notificationCount > 0 && <span>{notificationCount}</span>}
            </button>
            <button
              className="icon-btn"
              title="Undo your latest card action"
              disabled={!canWrite}
              onClick={async () => {
                try {
                  const result = await api(`/boards/${board.id}/undo`, { method: 'POST', body: {} })
                  updateBoard(result.board)
                  setNotice('Your last card action was undone.')
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : 'Could not undo that action')
                }
              }}
            >
              ↶
            </button>
            {workspace && ['Owner', 'Admin'].includes(workspace.role) && (
              <button
                className="invite-button"
                onClick={async () => {
                  if (!workspace) return
                  try {
                    const invite = await api(`/workspaces/${workspace.id}/invites`, {
                      method: 'POST',
                      body: {},
                    })
                    await navigator.clipboard.writeText(invite.inviteUrl)
                    setNotice('Invite link copied. It expires in 7 days.')
                  } catch (error) {
                    setNotice(error instanceof Error ? error.message : 'Could not create invite')
                  }
                }}
              >
                ＋ Invite
              </button>
            )}
          </div>
        </header>
        <section className="board-toolbar">
          <div className="board-heading-content">
            <div className="board-title">
              <div className="board-title-row">
                <span className="board-status-dot" />
                <h1>{board.name || 'Your board'}</h1>
              </div>
              <span className="board-subtitle">A shared space to get great work done.</span>
            </div>
            <div className="board-metrics" aria-label="Board overview">
              <div className="board-metric">
                <strong>{board.cards.filter((card) => !card.archived).length}</strong>
                <span>Active cards</span>
              </div>
              <div className="board-metric">
                <strong>{visibleLists.length}</strong>
                <span>Lists</span>
              </div>
              <div className="board-metric">
                <strong>{board.members.length}</strong>
                <span>Members</span>
              </div>
            </div>
          </div>
          <div className="toolbar-right">
            <button
              className={`filter-select archive-toggle ${showArchivedLists ? 'archive-active' : ''}`}
              onClick={() => setShowArchivedLists((value) => !value)}
            >
              {showArchivedLists ? 'Archived lists' : 'Active lists'}
            </button>
            <select
              className="filter-select"
              aria-label="Filter cards"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="all">All cards</option>
              <option value="archived">Archived cards</option>
              <option value="due:overdue">Overdue</option>
              <option value="due:week">Due this week</option>
              <option value="due:none">No due date</option>
              {[...new Set(board.cards.flatMap((card) => card.labels))].map((label) => (
                <option value={`label:${label}`} key={label}>
                  Label: {label}
                </option>
              ))}
              {board.members.map((member) => (
                <option value={`assignee:${member.id}`} key={`assignee-${member.id}`}>
                  Assignee: {member.name}
                </option>
              ))}
            </select>
            <button
              className="icon-btn"
              title="Rename board"
              disabled={!canWrite}
              onClick={() => {
                const name = window.prompt('Board name', board.name)
                if (name?.trim())
                  void mutate(`/boards/${board.id}`, 'PATCH', { name }).then(() =>
                    setBoards((items) =>
                      items.map((item) => (item.id === board.id ? { ...item, name } : item)),
                    ),
                  )
              }}
            >
              ✎
            </button>
            <button
              className="icon-btn"
              title={board.archived ? 'Restore board' : 'Archive board'}
              disabled={!canWrite}
              onClick={async () => {
                if (!board.archived && !window.confirm(`Archive “${board.name}”?`)) return
                await mutate(`/boards/${board.id}`, 'PATCH', { archived: !board.archived })
                setShowArchivedBoards(!board.archived)
                if (workspace) await refreshWorkspace(workspace.id)
              }}
            >
              {board.archived ? '↶' : '▱'}
            </button>
            {workspace && ['Owner', 'Admin'].includes(workspace.role) && (
              <button
                className="icon-btn delete-board"
                title="Delete board"
                onClick={async () => {
                  if (!window.confirm(`Permanently delete “${board.name}” and all its content?`))
                    return
                  try {
                    await api(`/boards/${board.id}`, { method: 'DELETE', body: {} })
                    updateBoard(emptyBoard)
                    if (workspace) await refreshWorkspace(workspace.id)
                  } catch (error) {
                    setNotice(error instanceof Error ? error.message : 'Could not delete board')
                  }
                }}
              >
                ⌫
              </button>
            )}
            <button
              className="icon-btn"
              title="Refresh board"
              onClick={() => void selectBoard(board.id)}
            >
              ↻
            </button>
          </div>
        </section>
        {notice && (
          <div className={`notice ${!online ? 'notice-offline' : ''}`} role="status">
            <span>{notice}</span>
            <button onClick={() => setNotice('')}>×</button>
          </div>
        )}
        <section className="board-canvas" aria-label="Board lists">
          {visibleLists.map((list) => {
            const cards = filteredCards
              .filter((card) => card.listId === list.id)
              .sort((a, b) => a.position - b.position)
            return (
              <div
                className="list-column"
                key={list.id}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault()
                  const sourceListId =
                    event.dataTransfer.getData('application/x-board-list') || dragListRef.current
                  if (sourceListId) {
                    const listIds = visibleLists.map((item) => item.id)
                    const from = listIds.indexOf(sourceListId)
                    const to = listIds.indexOf(list.id)
                    if (from >= 0 && to >= 0 && from !== to) {
                      listIds.splice(from, 1)
                      listIds.splice(to, 0, sourceListId)
                      const reordered = {
                        ...board,
                        lists: board.lists.map((item) => ({
                          ...item,
                          position:
                            listIds.indexOf(item.id) >= 0
                              ? listIds.indexOf(item.id)
                              : item.position,
                        })),
                      }
                      updateBoard(reordered)
                      void mutate(
                        `/boards/${board.id}/lists/reorder`,
                        'POST',
                        { listIds },
                        () => reordered,
                      )
                    }
                    return
                  }
                  const cardId = event.dataTransfer.getData('text/plain') || dragCardRef.current
                  if (cardId) moveCard(cardId, list.id, cards.length)
                }}
              >
                <div
                  className="list-header"
                  draggable={canWrite && !showArchivedLists}
                  onDragStart={(event) => {
                    dragListRef.current = list.id
                    event.dataTransfer.setData('application/x-board-list', list.id)
                  }}
                  onDragEnd={() => {
                    dragListRef.current = ''
                  }}
                >
                  <div className="list-title">
                    {list.name}
                    <span>{cards.length}</span>
                  </div>
                  <div className="list-actions">
                    <button
                      className="icon-btn"
                      title="Rename list"
                      disabled={!canWrite}
                      onClick={() => {
                        const name = window.prompt('Rename list', list.name)
                        if (name?.trim()) void mutate(`/lists/${list.id}`, 'PATCH', { name })
                      }}
                    >
                      ✎
                    </button>
                    <button
                      className="icon-btn"
                      title={list.archived ? 'Restore list' : 'Archive list'}
                      disabled={!canWrite}
                      onClick={() => {
                        if (
                          !list.archived &&
                          !window.confirm(`Archive “${list.name}” and its cards?`)
                        )
                          return
                        void mutate(`/lists/${list.id}`, 'PATCH', { archived: !list.archived })
                      }}
                    >
                      {list.archived ? '↶' : '▱'}
                    </button>
                    <button
                      className="icon-btn"
                      title="Delete list"
                      disabled={!canWrite}
                      onClick={() => {
                        if (window.confirm(`Permanently delete “${list.name}” and its cards?`))
                          void mutate(`/lists/${list.id}`, 'DELETE', {})
                      }}
                    >
                      ···
                    </button>
                  </div>
                </div>
                <div className="card-stack">
                  {cards.map((card) => (
                    <article
                      className="task-card"
                      draggable={canWrite}
                      key={card.id}
                      onDragStart={(event) => {
                        dragCardRef.current = card.id
                        event.dataTransfer.setData('text/plain', card.id)
                      }}
                      onDragEnd={() => {
                        dragCardRef.current = ''
                      }}
                    >
                      {card.labels.length > 0 && (
                        <div className="label-row">
                          {card.labels.map((label) => (
                            <span
                              className={`label-chip ${label.toLowerCase().replace(/\s/g, '-')}`}
                              key={label}
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                      <button
                        className="card-title"
                        onClick={() => {
                          setActiveCardId(card.id)
                          setModal('card')
                        }}
                      >
                        {card.title}
                      </button>
                      {card.description && (
                        <p className="card-description">{formatDescription(card.description)}</p>
                      )}
                      <div className="card-footer">
                        <span className="card-meta">
                          {card.dueDate && (
                            <span
                              className={`due-date ${new Date(card.dueDate) < new Date() ? 'overdue' : ''}`}
                            >
                              ◷{' '}
                              {new Date(card.dueDate).toLocaleDateString(undefined, {
                                month: 'short',
                                day: 'numeric',
                              })}
                            </span>
                          )}
                          {card.checklist.length > 0 && (
                            <span>
                              ☑ {card.checklist.filter((item) => item.done).length}/
                              {card.checklist.length}
                            </span>
                          )}
                          {board.comments.some((comment) => comment.cardId === card.id) && (
                            <span>
                              ▤{' '}
                              {
                                board.comments.filter((comment) => comment.cardId === card.id)
                                  .length
                              }
                            </span>
                          )}
                        </span>
                        <div className="assignee-stack">
                          {card.assignees.map((id) => {
                            const assignee = board.members.find((item) => item.id === id)
                            return assignee ? (
                              <span key={id} title={assignee.name}>
                                {assignee.name[0]}
                              </span>
                            ) : null
                          })}
                        </div>
                      </div>
                      {editing?.cardId === card.id && (
                        <span className="editing-indicator">
                          {board.members.find((item) => item.id === editing.userId)?.name ??
                            'Someone'}{' '}
                          editing
                        </span>
                      )}
                    </article>
                  ))}
                </div>
                <button
                  className="add-card"
                  disabled={!canWrite}
                  onClick={() => void addCard(list.id)}
                >
                  ＋ Add a card
                </button>
              </div>
            )
          })}
          <button className="add-list" disabled={!canWrite} onClick={() => void addList()}>
            ＋ Add another list
          </button>
        </section>
        <div className="board-footer">
          <span>{board.cards.filter((card) => !card.archived).length} cards</span>
          <span>{queued.length ? `${queued.length} waiting to sync` : 'All changes saved'}</span>
        </div>
      </main>
      {modal === 'card' && activeCard && (
        <CardModal
          card={activeCard}
          board={board}
          canWrite={canWrite}
          me={me}
          api={api}
          onClose={() => setModal(null)}
          onArchive={() => {
            void mutate(`/cards/${activeCard.id}`, 'PATCH', { archived: !activeCard.archived })
            if (!activeCard.archived) setModal(null)
          }}
          onDelete={() => {
            void mutate(`/cards/${activeCard.id}`, 'DELETE', {})
            setModal(null)
          }}
          onSave={async (updates, comment) => {
            const changed: Record<string, unknown> = {}
            if (updates.title !== activeCard.title) changed.title = updates.title
            if (updates.description !== activeCard.description)
              changed.description = updates.description
            if (updates.dueDate !== (activeCard.dueDate ?? null)) changed.dueDate = updates.dueDate
            if (JSON.stringify(updates.labels) !== JSON.stringify(activeCard.labels))
              changed.labels = updates.labels
            if (JSON.stringify(updates.assignees) !== JSON.stringify(activeCard.assignees))
              changed.assignees = updates.assignees
            if (JSON.stringify(updates.checklist) !== JSON.stringify(activeCard.checklist))
              changed.checklist = updates.checklist
            if (Object.keys(changed).length) {
              const optimistic = {
                ...board,
                cards: board.cards.map((card) =>
                  card.id === activeCard.id ? { ...card, ...updates } : card,
                ),
              }
              await mutate(
                `/cards/${activeCard.id}`,
                'PATCH',
                { ...changed, expectedVersion: activeCard.version },
                () => optimistic,
              )
            }
            if (comment.trim())
              await mutate(`/cards/${activeCard.id}/comments`, 'POST', { body: comment })
          }}
          onEditing={() =>
            socketRef.current?.emit('card:editing', { boardId: board.id, cardId: activeCard.id })
          }
          onEditingStop={() =>
            socketRef.current?.emit('card:editing:stop', {
              boardId: board.id,
              cardId: activeCard.id,
            })
          }
        />
      )}
      {modal === 'activity' && (
        <ActivityModal boardId={board.id} api={api} onClose={() => setModal(null)} />
      )}
      {modal === 'members' && (
        <MembersModal workspace={workspace} api={api} onClose={() => setModal(null)} />
      )}
      {modal === 'notifications' && (
        <NotificationsModal
          api={api}
          onClose={() => setModal(null)}
          onUnreadChange={setNotificationCount}
        />
      )}
    </div>
  )
}

function CardModal({
  card,
  board,
  canWrite,
  me,
  api,
  onClose,
  onSave,
  onEditing,
  onEditingStop,
  onArchive,
  onDelete,
}: {
  card: Card
  board: Board
  canWrite: boolean
  me: User | null
  onClose: () => void
  api: (path: string, options?: { method?: string; body?: Record<string, unknown> }) => Promise<any>
  onSave: (updates: Record<string, unknown>, comment: string) => Promise<void>
  onEditing: () => void
  onEditingStop: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const [title, setTitle] = useState(card.title)
  const [description, setDescription] = useState(card.description)
  const [dueDate, setDueDate] = useState(card.dueDate ? card.dueDate.slice(0, 10) : '')
  const [labels, setLabels] = useState(card.labels.join(', '))
  const [assignees, setAssignees] = useState(card.assignees)
  const [checklist, setChecklist] = useState(card.checklist)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState<
    { id: number; userName: string; action: string; detail: string; createdAt: string }[]
  >([])
  const comments = board.comments.filter((item) => item.cardId === card.id)
  useEffect(() => {
    api(`/cards/${card.id}/activity`)
      .then(setHistory)
      .catch(() => setHistory([]))
    return () => onEditingStop()
  }, [api, card.id])
  const save = async () => {
    setSaving(true)
    const updates = {
      title: title.trim(),
      description,
      dueDate: dueDate ? new Date(`${dueDate}T23:59:59`).toISOString() : null,
      labels: labels
        .split(',')
        .map((label) => label.trim())
        .filter(Boolean),
      assignees,
      checklist,
    }
    await onSave(updates, comment)
    setSaving(false)
    if (!comment.trim()) onClose()
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="card-modal">
        <header className="modal-header">
          <div className="modal-context">
            Card in {board.lists.find((list) => list.id === card.listId)?.name}
          </div>
          <button className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="modal-body">
          <input
            className="card-title-input"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              onEditing()
            }}
            disabled={!canWrite}
            aria-label="Card title"
          />
          <div className="detail-grid">
            <label>
              Due date
              <input
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                disabled={!canWrite}
              />
            </label>
            <label>
              Labels
              <input
                value={labels}
                onChange={(event) => setLabels(event.target.value)}
                placeholder="Design, urgent"
                disabled={!canWrite}
              />
            </label>
            <label className="assignee-field">
              Assignees
              <select
                multiple
                value={assignees}
                onChange={(event) =>
                  setAssignees([...event.target.selectedOptions].map((option) => option.value))
                }
                disabled={!canWrite}
              >
                {board.members.map((member) => (
                  <option value={member.id} key={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block-label">Description</label>
          <textarea
            className="description-input"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value)
              onEditing()
            }}
            placeholder="Add more detail… supports plain text and markdown-style notes."
            disabled={!canWrite}
          />
          {description && (
            <div className="description-preview">{formatDescription(description)}</div>
          )}
          <div className="section-heading">
            Checklist{' '}
            <button
              className="text-button"
              disabled={!canWrite}
              onClick={() =>
                setChecklist((items) => [...items, { id: `${Date.now()}`, text: '', done: false }])
              }
            >
              ＋ Add item
            </button>
          </div>
          <div className="checklist">
            {checklist.map((item) => (
              <div className="check-item" key={item.id}>
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={!canWrite}
                  onChange={() =>
                    setChecklist((items) =>
                      items.map((entry) =>
                        entry.id === item.id ? { ...entry, done: !entry.done } : entry,
                      ),
                    )
                  }
                />
                <input
                  value={item.text}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setChecklist((items) =>
                      items.map((entry) =>
                        entry.id === item.id ? { ...entry, text: event.target.value } : entry,
                      ),
                    )
                  }
                  placeholder="Checklist item"
                />
                <button
                  className="icon-btn"
                  disabled={!canWrite}
                  onClick={() =>
                    setChecklist((items) => items.filter((entry) => entry.id !== item.id))
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="section-heading">Activity</div>
          <div className="comment-list">
            {comments.map((item) => (
              <div className="comment-item" key={item.id}>
                <span className="avatar tiny">{item.userName[0]}</span>
                <div>
                  <strong>{item.userName}</strong>
                  <p>{item.body}</p>
                  <time>{new Date(item.createdAt).toLocaleString()}</time>
                </div>
              </div>
            ))}
          </div>
          <textarea
            className="comment-input"
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={`Write a comment${me ? ` as ${me.name}` : ''}…`}
            disabled={!canWrite}
          />
          <div className="section-heading">Card history</div>
          <div className="comment-list">
            {history.map((item) => (
              <div className="feed-item" key={item.id}>
                <span className="avatar tiny">{item.userName[0]}</span>
                <div>
                  <strong>{item.userName}</strong> {item.detail}
                  <time>{new Date(item.createdAt).toLocaleString()}</time>
                </div>
              </div>
            ))}
          </div>
        </div>
        <footer className="modal-footer">
          {card.archived && <span className="muted">Archived</span>}
          <button
            className="text-button delete-action"
            disabled={!canWrite}
            onClick={() => {
              if (window.confirm('Permanently delete this card?')) onDelete()
            }}
          >
            Delete
          </button>
          <button className="text-button" disabled={!canWrite} onClick={onArchive}>
            {card.archived ? 'Restore' : 'Archive'}
          </button>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!canWrite || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </footer>
      </section>
    </div>
  )
}

function ActivityModal({
  boardId,
  api,
  onClose,
}: {
  boardId: string
  api: (path: string) => Promise<any>
  onClose: () => void
}) {
  const [items, setItems] = useState<
    { id: number; userName: string; detail: string; createdAt: string }[]
  >([])
  const [error, setError] = useState('')
  useEffect(() => {
    api(`/boards/${boardId}/activity`)
      .then(setItems)
      .catch((err: Error) => setError(err.message))
  }, [api, boardId])
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="side-modal">
        <header className="modal-header">
          <div>
            <div className="eyebrow">BOARD HISTORY</div>
            <h2>Activity</h2>
          </div>
          <button className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        {error ? (
          <div className="error-banner">{error}</div>
        ) : (
          <div className="activity-feed">
            {items.map((item) => (
              <div className="feed-item" key={item.id}>
                <span className="avatar tiny">{item.userName[0]}</span>
                <div>
                  <strong>{item.userName}</strong> {item.detail}
                  <time>{new Date(item.createdAt).toLocaleString()}</time>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function MembersModal({
  workspace,
  api,
  onClose,
}: {
  workspace: Workspace | null
  api: (path: string, options?: { method?: string; body?: Record<string, unknown> }) => Promise<any>
  onClose: () => void
}) {
  const [members, setMembers] = useState<
    { id: string; name: string; email: string; role: string }[]
  >([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (workspace)
      api(`/workspaces/${workspace.id}/members`)
        .then(setMembers)
        .catch((err: Error) => setError(err.message))
  }, [workspace?.id, api])
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="side-modal">
        <header className="modal-header">
          <div>
            <div className="eyebrow">WORKSPACE</div>
            <h2>Members</h2>
          </div>
          <button className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        {error && <div className="error-banner">{error}</div>}
        {members.map((member) => (
          <div className="member-row" key={member.id}>
            <span className="avatar">{member.name[0]}</span>
            <div>
              <strong>{member.name}</strong>
              <small>{member.email}</small>
            </div>
            {workspace && ['Owner', 'Admin'].includes(workspace.role) && member.role !== 'Owner' ? (
              <div className="member-controls">
                <select
                  className="role-select"
                  value={member.role}
                  aria-label={`${member.name} role`}
                  onChange={async (event) => {
                    const role = event.target.value
                    try {
                      await api(`/workspaces/${workspace.id}/members/${member.id}`, {
                        method: 'PATCH',
                        body: { role },
                      })
                      setMembers((current) =>
                        current.map((item) => (item.id === member.id ? { ...item, role } : item)),
                      )
                    } catch (error) {
                      setError(error instanceof Error ? error.message : 'Could not update role')
                    }
                  }}
                >
                  <option>Admin</option>
                  <option>Member</option>
                  <option>Viewer</option>
                </select>
                <button
                  className="icon-btn"
                  title={`Remove ${member.name}`}
                  onClick={async () => {
                    if (!window.confirm(`Remove ${member.name} from this workspace?`)) return
                    try {
                      await api(`/workspaces/${workspace.id}/members/${member.id}`, {
                        method: 'DELETE',
                      })
                      setMembers((current) => current.filter((item) => item.id !== member.id))
                    } catch (error) {
                      setError(error instanceof Error ? error.message : 'Could not remove member')
                    }
                  }}
                >
                  ×
                </button>
              </div>
            ) : (
              <span className="role-pill">{member.role}</span>
            )}
          </div>
        ))}
        <p className="muted small-note">
          Admins can manage roles and invite teammates. Members can create and edit board content;
          Viewers have read-only access.
        </p>
      </section>
    </div>
  )
}

function NotificationsModal({
  api,
  onClose,
  onUnreadChange,
}: {
  api: (path: string, options?: { method?: string; body?: Record<string, unknown> }) => Promise<any>
  onClose: () => void
  onUnreadChange: (count: number) => void
}) {
  const [items, setItems] = useState<
    { id: string; message: string; read: number; createdAt: string }[]
  >([])
  const [error, setError] = useState('')
  useEffect(() => {
    api('/notifications')
      .then((next: { id: string; message: string; read: number; createdAt: string }[]) => {
        setItems(next)
        onUnreadChange(next.filter((item) => !item.read).length)
      })
      .catch((err: Error) => setError(err.message))
  }, [api, onUnreadChange])
  const markRead = async (id: string) => {
    try {
      await api(`/notifications/${id}`, { method: 'PATCH', body: { read: true } })
      setItems((current) => current.map((item) => (item.id === id ? { ...item, read: 1 } : item)))
      onUnreadChange(items.filter((item) => item.id !== id && !item.read).length)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark notification read')
    }
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="side-modal">
        <header className="modal-header">
          <div>
            <div className="eyebrow">YOUR UPDATES</div>
            <h2>Notifications</h2>
          </div>
          <button className="icon-btn" onClick={onClose}>
            ×
          </button>
        </header>
        {error && <div className="error-banner">{error}</div>}
        {!items.length && !error && <p className="muted small-note">You’re all caught up.</p>}
        {items.map((item) => (
          <button
            className={`notification-row ${item.read ? '' : 'unread'}`}
            key={item.id}
            onClick={() => void markRead(item.id)}
          >
            <span className="notification-dot" />
            <span>
              <strong>{item.message}</strong>
              <time>{new Date(item.createdAt).toLocaleString()}</time>
            </span>
          </button>
        ))}
      </section>
    </div>
  )
}
