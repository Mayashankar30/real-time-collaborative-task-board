import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../auth/auth.store'
import { useOfflineStore } from '../offline/offline.store'
import { getRealtimeSocket } from '../realtime/socket.service'
import { useNotificationStore } from './notification.store'

function notificationTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

export function NotificationBell() {
  const status = useAuthStore((state) => state.status)
  const connectionStatus = useOfflineStore((state) => state.connectionStatus)
  const notifications = useNotificationStore((state) => state.notifications)
  const unreadCount = useNotificationStore((state) => state.unreadCount)
  const nextCursor = useNotificationStore((state) => state.nextCursor)
  const isLoading = useNotificationStore((state) => state.isLoading)
  const isLoadingMore = useNotificationStore((state) => state.isLoadingMore)
  const hasLoaded = useNotificationStore((state) => state.hasLoaded)
  const error = useNotificationStore((state) => state.error)
  const refresh = useNotificationStore((state) => state.refresh)
  const loadMore = useNotificationStore((state) => state.loadMore)
  const markRead = useNotificationStore((state) => state.markRead)
  const markAllRead = useNotificationStore((state) => state.markAllRead)
  const receive = useNotificationStore((state) => state.receive)
  const setUnreadCount = useNotificationStore((state) => state.setUnreadCount)
  const [isOpen, setIsOpen] = useState(false)
  const navigate = useNavigate()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (status !== 'authenticated' || connectionStatus !== 'online') return
    void refresh()
  }, [status, connectionStatus, refresh])

  useEffect(() => {
    if (status !== 'authenticated') return
    const socket = getRealtimeSocket()
    const handleConnect = () => void refresh()
    const handleCreated = (event: {
      notification: Parameters<typeof receive>[0]
      unreadCount: number
    }) => receive(event.notification, event.unreadCount)
    const handleUnreadCount = ({ unreadCount: count }: { unreadCount: number }) =>
      setUnreadCount(count)
    socket.on('connect', handleConnect)
    socket.on('notification:created', handleCreated)
    socket.on('notifications:unread-count', handleUnreadCount)
    return () => {
      socket.off('connect', handleConnect)
      socket.off('notification:created', handleCreated)
      socket.off('notifications:unread-count', handleUnreadCount)
    }
  }, [receive, refresh, setUnreadCount, status])

  useEffect(() => {
    if (!isOpen) return
    const dismissOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) {
        setIsOpen(false)
      }
    }
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('mousedown', dismissOutside)
    document.addEventListener('keydown', dismissEscape)
    return () => {
      document.removeEventListener('mousedown', dismissOutside)
      document.removeEventListener('keydown', dismissEscape)
    }
  }, [isOpen])

  if (status !== 'authenticated' && status !== 'offline') return null

  function openNotification(notification: (typeof notifications)[number]) {
    if (!notification.readAt) void markRead(notification.id)
    setIsOpen(false)
    if (notification.workspaceId) {
      navigate(`/workspaces/${notification.workspaceId}/boards`)
    }
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        className="relative grid h-9 w-9 place-items-center rounded-lg border border-slate-700 text-slate-200 transition hover:bg-slate-800"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen((open) => !open)
          if (!hasLoaded && connectionStatus === 'online') void refresh()
        }}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path
            d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-4 text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
      {isOpen && (
        <section
          className="absolute right-0 top-11 z-50 w-[min(92vw,24rem)] overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
          aria-label="Notifications"
        >
          <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <h2 className="font-semibold text-slate-100">Notifications</h2>
            <button
              type="button"
              className="text-xs text-cyan-300 hover:text-cyan-200 disabled:text-slate-500"
              disabled={unreadCount === 0 || connectionStatus !== 'online'}
              onClick={() => void markAllRead()}
            >
              Mark all read
            </button>
          </header>
          <div className="max-h-[min(65vh,32rem)] overflow-y-auto">
            {isLoading && !hasLoaded ? (
              <p className="px-4 py-8 text-center text-sm text-slate-400" role="status">
                Loading notifications…
              </p>
            ) : error ? (
              <div className="px-4 py-6 text-center">
                <p className="text-sm text-rose-300" role="alert">
                  {error}
                </p>
                <button
                  type="button"
                  className="mt-3 text-xs text-cyan-300"
                  disabled={connectionStatus !== 'online'}
                  onClick={() => void refresh()}
                >
                  Try again
                </button>
              </div>
            ) : notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-400">You’re all caught up.</p>
            ) : (
              <ul>
                {notifications.map((notification) => (
                  <li key={notification.id}>
                    <button
                      type="button"
                      className={`w-full border-b border-slate-800 px-4 py-3 text-left transition hover:bg-slate-800/70 ${
                        notification.readAt ? 'text-slate-400' : 'bg-cyan-950/20 text-slate-100'
                      }`}
                      onClick={() => openNotification(notification)}
                    >
                      <span className="flex items-start gap-2">
                        {!notification.readAt && (
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-cyan-300" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm">{notification.message}</span>
                          <span className="mt-1 block text-[11px] text-slate-500">
                            {notificationTime(notification.createdAt)}
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {nextCursor && (
            <button
              type="button"
              className="w-full border-t border-slate-800 px-4 py-3 text-xs text-cyan-300 hover:bg-slate-800 disabled:text-slate-500"
              disabled={isLoadingMore || connectionStatus !== 'online'}
              onClick={() => void loadMore()}
            >
              {isLoadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </section>
      )}
    </div>
  )
}
