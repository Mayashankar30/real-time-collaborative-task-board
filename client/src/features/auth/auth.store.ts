import { create } from 'zustand'
import { ApiUnavailableError } from '../offline/api-connectivity'
import { useOfflineStore } from '../offline/offline.store'
import { cacheIdentity, clearCachedIdentity, getCachedIdentity } from '../offline/offline.database'
import {
  AuthApiError,
  getCurrentUser,
  loginRequest,
  logoutRequest,
  registerRequest,
  type AuthUser,
} from './auth.api'
import type { LoginFormValues, SignupFormValues } from './auth.validation'

type AuthStatus = 'loading' | 'authenticated' | 'offline' | 'unauthenticated'

interface AuthState {
  user: AuthUser | null
  status: AuthStatus
  initializationError: string | null
  initialize: () => Promise<void>
  login: (values: LoginFormValues) => Promise<void>
  register: (values: Omit<SignupFormValues, 'confirmPassword'>) => Promise<void>
  logout: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  status: 'loading',
  initializationError: null,
  initialize: async () => {
    try {
      const user = await getCurrentUser()
      try {
        await cacheIdentity({ userId: user.id, displayName: user.displayName })
        useOfflineStore.getState().setStorageError(null)
      } catch (error) {
        useOfflineStore
          .getState()
          .setStorageError(
            error instanceof Error ? error.message : 'Unable to save offline identity.',
          )
      }
      set({ user, status: 'authenticated', initializationError: null })
    } catch (error) {
      if (error instanceof AuthApiError && error.status === 401) {
        try {
          await clearCachedIdentity()
          useOfflineStore.getState().setStorageError(null)
        } catch (storageError) {
          useOfflineStore
            .getState()
            .setStorageError(
              storageError instanceof Error
                ? storageError.message
                : 'Unable to clear the cached session.',
            )
        }
        set({ user: null, status: 'unauthenticated', initializationError: null })
        return
      }

      if (
        error instanceof ApiUnavailableError ||
        (error instanceof AuthApiError && error.status >= 500)
      ) {
        try {
          const identity = await getCachedIdentity()
          if (identity) {
            set({
              user: { id: identity.userId, displayName: identity.displayName, email: '' },
              status: 'offline',
              initializationError: null,
            })
            return
          }
        } catch (storageError) {
          useOfflineStore
            .getState()
            .setStorageError(
              storageError instanceof Error
                ? storageError.message
                : 'Offline identity is unavailable.',
            )
        }
      }

      set({
        user: null,
        status: 'unauthenticated',
        initializationError: 'Could not verify your session. You can still sign in below.',
      })
    }
  },
  login: async (values) => {
    const user = await loginRequest(values)
    try {
      await cacheIdentity({ userId: user.id, displayName: user.displayName })
      useOfflineStore.getState().setStorageError(null)
    } catch (error) {
      useOfflineStore
        .getState()
        .setStorageError(
          error instanceof Error ? error.message : 'Unable to save offline identity.',
        )
    }
    set({ user, status: 'authenticated', initializationError: null })
  },
  register: async (values) => {
    const user = await registerRequest(values)
    try {
      await cacheIdentity({ userId: user.id, displayName: user.displayName })
      useOfflineStore.getState().setStorageError(null)
    } catch (error) {
      useOfflineStore
        .getState()
        .setStorageError(
          error instanceof Error ? error.message : 'Unable to save offline identity.',
        )
    }
    set({ user, status: 'authenticated', initializationError: null })
  },
  logout: async () => {
    await logoutRequest()
    try {
      await clearCachedIdentity()
      useOfflineStore.getState().setStorageError(null)
    } catch (error) {
      useOfflineStore
        .getState()
        .setStorageError(
          error instanceof Error ? error.message : 'Unable to clear offline identity.',
        )
    }
    set({ user: null, status: 'unauthenticated', initializationError: null })
  },
}))
