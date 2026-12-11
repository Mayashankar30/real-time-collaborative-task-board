import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeActivity } from '@syncboard/shared'
import { getRealtimeSocket } from '../realtime/socket.service'
import { useWorkspaceStore } from '../workspaces/workspace.store'
import { ActivityApiError, fetchActivity, type ActivityItem } from './activity.api'

function timeLabel(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

export function ActivityFeed({ workspaceId, boardId }: { workspaceId: string; boardId?: string }) {
  const role = useWorkspaceStore(
    (state) => state.workspaces.find((workspace) => workspace.id === workspaceId)?.role,
  )

  if (role !== 'Owner' && role !== 'Admin') return null

  return (
    <ActivityFeedContent
      key={`${workspaceId}:${boardId ?? ''}:${role}`}
      workspaceId={workspaceId}
      boardId={boardId}
    />
  )
}

function ActivityFeedContent({ workspaceId, boardId }: { workspaceId: string; boardId?: string }) {
  const [activities, setActivities] = useState<ActivityItem[]>([])
  const [roleRevoked, setRoleRevoked] = useState(false)
  const activityAccessRevoked = useRef(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const page = await fetchActivity(workspaceId, boardId)
      if (activityAccessRevoked.current) return
      setActivities(page.activities)
      setNextCursor(page.nextCursor)
    } catch (cause) {
      if (cause instanceof ActivityApiError && cause.status === 403) {
        activityAccessRevoked.current = true
        setActivities([])
        setNextCursor(null)
        setRoleRevoked(true)
        return
      }
      setError(cause instanceof Error ? cause.message : 'Unable to load activity history.')
    } finally {
      setIsLoading(false)
    }
  }, [boardId, workspaceId])

  useEffect(() => {
    const refreshTimer = window.setTimeout(() => void refresh(), 0)
    const socket = getRealtimeSocket()
    const handleActivity = (activity: RealtimeActivity) => {
      if (activityAccessRevoked.current) return
      if (activity.workspaceId !== workspaceId || (boardId && activity.boardId !== boardId)) return
      setActivities((current) => [activity, ...current.filter((item) => item.id !== activity.id)])
    }
    const handleConnect = () => {
      activityAccessRevoked.current = false
      setRoleRevoked(false)
      void refresh()
    }
    const handleDisconnect = () => {
      activityAccessRevoked.current = true
      setActivities([])
      setNextCursor(null)
      setRoleRevoked(true)
    }
    const handleRoleChanged = ({
      workspaceId: changedWorkspaceId,
      role,
    }: {
      workspaceId: string
      role: string
    }) => {
      if (changedWorkspaceId !== workspaceId) return
      if (role !== 'Owner' && role !== 'Admin') {
        activityAccessRevoked.current = true
        setActivities([])
        setNextCursor(null)
        setRoleRevoked(true)
      } else {
        activityAccessRevoked.current = false
        setRoleRevoked(false)
        void refresh()
      }
    }
    socket.on('activity:created', handleActivity)
    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)
    socket.on('workspace:role-changed', handleRoleChanged)
    return () => {
      window.clearTimeout(refreshTimer)
      socket.off('activity:created', handleActivity)
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('workspace:role-changed', handleRoleChanged)
    }
  }, [boardId, refresh, workspaceId])

  async function loadMore() {
    if (!nextCursor || isLoadingMore) return
    setIsLoadingMore(true)
    setError(null)
    try {
      const page = await fetchActivity(workspaceId, boardId, nextCursor)
      if (activityAccessRevoked.current) return
      setActivities((current) => {
        const existing = new Set(current.map((item) => item.id))
        return [...current, ...page.activities.filter((item) => !existing.has(item.id))]
      })
      setNextCursor(page.nextCursor)
    } catch (cause) {
      if (cause instanceof ActivityApiError && cause.status === 403) {
        activityAccessRevoked.current = true
        setActivities([])
        setNextCursor(null)
        setRoleRevoked(true)
        return
      }
      setError(cause instanceof Error ? cause.message : 'Unable to load more activity.')
    } finally {
      setIsLoadingMore(false)
    }
  }

  if (roleRevoked) return null

  return (
    <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/50">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <h2 className="font-semibold text-slate-100">Activity</h2>
        <button
          type="button"
          className="text-xs text-cyan-300 hover:text-cyan-200"
          onClick={() => void refresh()}
        >
          Refresh
        </button>
      </header>
      {isLoading && activities.length === 0 ? (
        <p role="status" className="px-4 py-6 text-sm text-slate-400">
          Loading activity…
        </p>
      ) : error && activities.length === 0 ? (
        <div className="px-4 py-6">
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
          <button
            type="button"
            className="mt-3 text-xs text-cyan-300"
            onClick={() => void refresh()}
          >
            Try again
          </button>
        </div>
      ) : activities.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-400">No activity yet.</p>
      ) : (
        <ol className="divide-y divide-slate-800">
          {activities.map((activity) => (
            <li key={activity.id} className="px-4 py-3">
              <p className="text-sm text-slate-300">
                <span className="font-medium text-slate-100">{activity.actorName}</span>{' '}
                {activity.details}
              </p>
              <time className="mt-1 block text-[11px] text-slate-500" dateTime={activity.createdAt}>
                {timeLabel(activity.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
      {error && activities.length > 0 && (
        <p role="alert" className="px-4 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}
      {nextCursor && (
        <button
          type="button"
          className="w-full border-t border-slate-800 px-4 py-3 text-xs text-cyan-300 hover:bg-slate-800/50 disabled:text-slate-500"
          disabled={isLoadingMore}
          onClick={() => void loadMore()}
        >
          {isLoadingMore ? 'Loading…' : 'Load older activity'}
        </button>
      )}
    </section>
  )
}
