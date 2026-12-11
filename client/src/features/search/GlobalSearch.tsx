import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import type { SearchResult, SearchResponse } from '@syncboard/shared'
import { fetchBoards, type BoardSummary } from '../boards/board.api'
import { useAuthStore } from '../auth/auth.store'
import { useOfflineStore } from '../offline/offline.store'
import { fetchWorkspaceMembers, type WorkspaceMember } from '../workspaces/workspace.api'
import { useWorkspaceStore } from '../workspaces/workspace.store'
import { searchSyncBoard } from './search.api'

const priorities = ['Low', 'Medium', 'High', 'Urgent'] as const
const filterClass =
  'min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-cyan-400'

function resultKind(type: SearchResult['type']): string {
  return type.charAt(0).toUpperCase() + type.slice(1)
}

export function GlobalSearch() {
  const user = useAuthStore((state) => state.user)
  const connectionStatus = useOfflineStore((state) => state.connectionStatus)
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const requestId = useRef(0)
  const [query, setQuery] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const canFilterByAssignee =
    !workspaceId || workspaces.find((workspace) => workspace.id === workspaceId)?.role !== 'Viewer'
  const [boardId, setBoardId] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [priority, setPriority] = useState('')
  const [boards, setBoards] = useState<BoardSummary[]>([])
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [results, setResults] = useState<SearchResult[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [error, setError] = useState<string | null>(null)
  const [filterError, setFilterError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    if (!workspaceId || connectionStatus !== 'online') return

    void Promise.all([fetchBoards(workspaceId), fetchWorkspaceMembers(workspaceId)])
      .then(([nextBoards, nextMembers]) => {
        if (!active) return
        setBoards(nextBoards)
        setMembers(nextMembers)
      })
      .catch(() => {
        if (active) {
          setBoards([])
          setMembers([])
          setFilterError('Unable to load board and member filters.')
        }
      })

    return () => {
      active = false
    }
  }, [connectionStatus, workspaceId])

  useEffect(() => {
    const currentRequestId = ++requestId.current
    let active = true
    if (!user || connectionStatus !== 'online' || query.trim().length < 2) {
      const timer = window.setTimeout(() => {
        setIsLoading(false)
        setResults([])
        setNextCursor(null)
      }, 0)
      return () => {
        active = false
        window.clearTimeout(timer)
      }
    }

    const timer = window.setTimeout(() => {
      setIsLoading(true)
      setError(null)
      void searchSyncBoard({
        query: query.trim(),
        workspaceId: workspaceId || undefined,
        boardId: boardId || undefined,
        assigneeId: assigneeId || undefined,
        priority: priority || undefined,
      })
        .then((page: SearchResponse) => {
          if (!active || currentRequestId !== requestId.current) return
          setResults(page.results)
          setNextCursor(page.nextCursor)
          setActiveIndex(-1)
        })
        .catch((cause: unknown) => {
          if (!active || currentRequestId !== requestId.current) return
          setError(cause instanceof Error ? cause.message : 'Search could not be completed.')
          setResults([])
          setNextCursor(null)
        })
        .finally(() => {
          if (active && currentRequestId === requestId.current) setIsLoading(false)
        })
    }, 250)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [assigneeId, boardId, connectionStatus, priority, query, user, workspaceId])

  useEffect(() => {
    if (!isOpen) return
    const dismissOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setIsOpen(false)
      }
    }
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('mousedown', dismissOutside)
    document.addEventListener('keydown', dismissEscape)
    return () => {
      document.removeEventListener('mousedown', dismissOutside)
      document.removeEventListener('keydown', dismissEscape)
    }
  }, [isOpen])

  if (!user) return null

  function resetResults() {
    requestId.current += 1
    setResults([])
    setNextCursor(null)
    setError(null)
    setActiveIndex(-1)
    setIsLoading(false)
    setIsLoadingMore(false)
  }

  function clearSearch() {
    setQuery('')
    setWorkspaceId('')
    setBoardId('')
    setAssigneeId('')
    setPriority('')
    setBoards([])
    setMembers([])
    setFilterError(null)
    resetResults()
    setIsOpen(false)
  }

  function selectResult(result: SearchResult) {
    setIsOpen(false)
    setQuery('')
    navigate(result.navigationUrl)
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % results.length)
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault()
      setActiveIndex((index) => (index <= 0 ? results.length - 1 : index - 1))
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault()
      selectResult(results[activeIndex])
    } else if (event.key === 'Escape') {
      clearSearch()
    }
  }

  async function loadMore() {
    if (!nextCursor || isLoadingMore || connectionStatus !== 'online') return
    const currentRequestId = requestId.current
    setIsLoadingMore(true)
    setError(null)
    try {
      const page = await searchSyncBoard({
        query: query.trim(),
        workspaceId: workspaceId || undefined,
        boardId: boardId || undefined,
        assigneeId: assigneeId || undefined,
        priority: priority || undefined,
        cursor: nextCursor,
      })
      if (currentRequestId !== requestId.current) return
      setResults((current) => {
        const existing = new Set(current.map((result) => `${result.type}:${result.id}`))
        return [
          ...current,
          ...page.results.filter((result) => !existing.has(`${result.type}:${result.id}`)),
        ]
      })
      setNextCursor(page.nextCursor)
    } catch (cause) {
      if (currentRequestId === requestId.current) {
        setError(cause instanceof Error ? cause.message : 'Unable to load more results.')
      }
    } finally {
      if (currentRequestId === requestId.current) setIsLoadingMore(false)
    }
  }

  const resultListVisible = isOpen && query.trim().length >= 2
  const hasFilters = Boolean(workspaceId || boardId || assigneeId || priority)

  return (
    <div className="relative min-w-0 w-full max-w-[25rem] flex-1" ref={containerRef}>
      <label className="sr-only" htmlFor="global-search">
        Search SyncBoard
      </label>
      <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 focus-within:border-cyan-400">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-slate-400">
          <circle cx="10.8" cy="10.8" r="6.8" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path d="m16 16 4.3 4.3" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </svg>
        <input
          id="global-search"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500"
          type="search"
          placeholder="Search SyncBoard"
          value={query}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={resultListVisible}
          aria-controls="global-search-results"
          aria-activedescendant={
            activeIndex >= 0 ? `global-search-result-${activeIndex}` : undefined
          }
          onFocus={() => setIsOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            resetResults()
            setIsOpen(true)
          }}
          onKeyDown={handleKeyDown}
        />
        {(query || hasFilters) && (
          <button
            type="button"
            className="rounded px-1 text-slate-400 hover:text-white"
            aria-label="Clear search"
            onClick={clearSearch}
          >
            ×
          </button>
        )}
      </div>
      {resultListVisible && (
        <section
          className="absolute right-0 top-11 z-[60] w-[min(94vw,36rem)] overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
          aria-label="Global search"
        >
          <div className="grid grid-cols-2 gap-2 border-b border-slate-800 p-3 sm:grid-cols-4">
            <label className="sr-only" htmlFor="search-workspace-filter">
              Filter by workspace
            </label>
            <select
              id="search-workspace-filter"
              className={filterClass}
              value={workspaceId}
              onChange={(event) => {
                setWorkspaceId(event.target.value)
                setBoards([])
                setMembers([])
                setBoardId('')
                setAssigneeId('')
                setFilterError(null)
                resetResults()
              }}
            >
              <option value="">All workspaces</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="search-board-filter">
              Filter by board
            </label>
            <select
              id="search-board-filter"
              className={filterClass}
              value={boardId}
              disabled={!workspaceId}
              onChange={(event) => {
                setBoardId(event.target.value)
                resetResults()
              }}
            >
              <option value="">All boards</option>
              {boards.map((board) => (
                <option key={board.id} value={board.id}>
                  {board.title}
                </option>
              ))}
            </select>
            {canFilterByAssignee && (
              <>
                <label className="sr-only" htmlFor="search-assignee-filter">
                  Filter by assignee
                </label>
                <select
                  id="search-assignee-filter"
                  className={filterClass}
                  value={assigneeId}
                  disabled={!workspaceId}
                  onChange={(event) => {
                    setAssigneeId(event.target.value)
                    resetResults()
                  }}
                >
                  <option value="">Any assignee</option>
                  {members.map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.displayName}
                    </option>
                  ))}
                </select>
              </>
            )}
            <label className="sr-only" htmlFor="search-priority-filter">
              Filter by priority
            </label>
            <select
              id="search-priority-filter"
              className={filterClass}
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value)
                resetResults()
              }}
            >
              <option value="">Any priority</option>
              {priorities.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          {filterError && (
            <p role="alert" className="px-3 pt-2 text-xs text-rose-300">
              {filterError}
            </p>
          )}
          {connectionStatus === 'offline' ? (
            <p className="px-4 py-6 text-center text-sm text-amber-200">
              Search is unavailable while offline.
            </p>
          ) : connectionStatus === 'checking' ? (
            <p role="status" className="px-4 py-6 text-center text-sm text-slate-400">
              Checking API connection…
            </p>
          ) : isLoading && results.length === 0 ? (
            <p role="status" className="px-4 py-6 text-center text-sm text-slate-400">
              Searching…
            </p>
          ) : error && results.length === 0 ? (
            <p role="alert" className="px-4 py-6 text-center text-sm text-rose-300">
              {error}
            </p>
          ) : results.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-400">
              {query.trim().length < 2
                ? 'Enter at least 2 characters to search.'
                : 'No matching results.'}
            </p>
          ) : (
            <>
              <ul
                id="global-search-results"
                className="max-h-[min(58vh,28rem)] overflow-y-auto"
                role="listbox"
                aria-label="Search results"
              >
                {results.map((result, index) => (
                  <li key={`${result.type}:${result.id}`}>
                    <button
                      id={`global-search-result-${index}`}
                      type="button"
                      role="option"
                      aria-selected={activeIndex === index}
                      className={`w-full border-b border-slate-800 px-4 py-3 text-left transition ${
                        activeIndex === index ? 'bg-slate-800' : 'hover:bg-slate-800/70'
                      }`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => selectResult(result)}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="truncate text-sm font-medium text-slate-100">
                          {result.title}
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-cyan-200">
                          {resultKind(result.type)}
                        </span>
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate-400">
                        {result.workspace.name}
                        {result.board && result.type !== 'board' ? ` · ${result.board.name}` : ''}
                        {result.list ? ` · ${result.list.name}` : ''}
                      </span>
                      {result.snippet && (
                        <span className="mt-1 line-clamp-2 block text-xs text-slate-500">
                          {result.snippet}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {error && (
                <p role="alert" className="px-4 py-2 text-xs text-rose-300">
                  {error}
                </p>
              )}
              {nextCursor && (
                <button
                  type="button"
                  className="w-full border-t border-slate-800 px-4 py-3 text-xs text-cyan-300 hover:bg-slate-800/70 disabled:text-slate-500"
                  disabled={isLoadingMore || connectionStatus !== 'online'}
                  onClick={() => void loadMore()}
                >
                  {isLoadingMore ? 'Loading…' : 'Load more results'}
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  )
}
