import { create } from 'zustand'
import type { NotificationItem } from './notification.api'
import {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markAllNotificationsReadRequest,
  markNotificationReadRequest,
} from './notification.api'

interface NotificationState {
  notifications: NotificationItem[]
  unreadCount: number
  nextCursor: string | null
  hasLoaded: boolean
  isLoading: boolean
  isLoadingMore: boolean
  error: string | null
  refresh: () => Promise<void>
  loadMore: () => Promise<void>
  markRead: (notificationId: string) => Promise<void>
  markAllRead: () => Promise<void>
  receive: (notification: NotificationItem, unreadCount: number) => void
  setUnreadCount: (count: number) => void
}

function upsertNotification(
  current: NotificationItem[],
  notification: NotificationItem,
): NotificationItem[] {
  return [notification, ...current.filter((item) => item.id !== notification.id)].sort(
    (left, right) => right.createdAt.localeCompare(left.createdAt),
  )
}

export const useNotificationStore = create<NotificationState>((set, get) => ({
  notifications: [],
  unreadCount: 0,
  nextCursor: null,
  hasLoaded: false,
  isLoading: false,
  isLoadingMore: false,
  error: null,
  refresh: async () => {
    if (get().isLoading) return
    set({ isLoading: true, error: null })
    try {
      const [page, unreadCount] = await Promise.all([
        fetchNotifications(),
        fetchUnreadNotificationCount(),
      ])
      set({
        notifications: page.notifications,
        unreadCount,
        nextCursor: page.nextCursor,
        hasLoaded: true,
        error: null,
      })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Unable to load notifications.',
      })
    } finally {
      set({ isLoading: false })
    }
  },
  loadMore: async () => {
    const { nextCursor, isLoadingMore } = get()
    if (!nextCursor || isLoadingMore) return
    set({ isLoadingMore: true, error: null })
    try {
      const page = await fetchNotifications(nextCursor)
      const existing = new Set(get().notifications.map((item) => item.id))
      set({
        notifications: [
          ...get().notifications,
          ...page.notifications.filter((item) => !existing.has(item.id)),
        ],
        nextCursor: page.nextCursor,
      })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Unable to load more notifications.',
      })
    } finally {
      set({ isLoadingMore: false })
    }
  },
  markRead: async (notificationId) => {
    try {
      const result = await markNotificationReadRequest(notificationId)
      set({
        unreadCount: result.unreadCount,
        notifications: upsertNotification(get().notifications, result.notification),
      })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Unable to mark this notification read.',
      })
    }
  },
  markAllRead: async () => {
    try {
      const result = await markAllNotificationsReadRequest()
      const readAt = new Date().toISOString()
      set({
        unreadCount: result.unreadCount,
        notifications: get().notifications.map((notification) => ({
          ...notification,
          readAt: notification.readAt ?? readAt,
        })),
      })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : 'Unable to mark notifications read.' })
    }
  },
  receive: (notification, unreadCount) =>
    set({
      notifications: upsertNotification(get().notifications, notification),
      unreadCount,
    }),
  setUnreadCount: (unreadCount) => set({ unreadCount }),
}))
