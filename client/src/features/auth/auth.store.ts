import { create } from 'zustand'
import {
  AuthApiError,
  getCurrentUser,
  loginRequest,
  logoutRequest,
  registerRequest,
  type AuthUser,
} from './auth.api'
import type { LoginFormValues, SignupFormValues } from './auth.validation'

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated'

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
      set({ user, status: 'authenticated', initializationError: null })
    } catch (error) {
      set({
        user: null,
        status: 'unauthenticated',
        initializationError:
          error instanceof AuthApiError && error.status === 401
            ? null
            : 'Could not verify your session. You can still sign in below.',
      })
    }
  },
  login: async (values) => {
    const user = await loginRequest(values)
    set({ user, status: 'authenticated', initializationError: null })
  },
  register: async (values) => {
    const user = await registerRequest(values)
    set({ user, status: 'authenticated', initializationError: null })
  },
  logout: async () => {
    await logoutRequest()
    set({ user: null, status: 'unauthenticated', initializationError: null })
  },
}))
