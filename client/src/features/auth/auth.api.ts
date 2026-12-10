import { z } from 'zod'
import { fetchApi } from '../offline/api-connectivity'
import type { LoginFormValues, SignupFormValues } from './auth.validation'

const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
})

const authResponseSchema = z.object({ user: authUserSchema })
const apiErrorSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.string()).optional(),
})

export type AuthUser = z.infer<typeof authUserSchema>

export class AuthApiError extends Error {
  public readonly status: number
  public readonly fieldErrors?: Record<string, string>

  constructor(message: string, status: number, fieldErrors?: Record<string, string>) {
    super(message)
    this.name = 'AuthApiError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

async function requestUser(path: string, method: 'GET' | 'POST', body?: object): Promise<AuthUser> {
  const response = await fetchApi(path, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const parsedError = apiErrorSchema.safeParse(payload)
    throw new AuthApiError(
      parsedError.success ? parsedError.data.error : 'The request could not be completed.',
      response.status,
      parsedError.success ? parsedError.data.fieldErrors : undefined,
    )
  }

  const parsedResponse = authResponseSchema.safeParse(payload)
  if (!parsedResponse.success) {
    throw new AuthApiError('The server returned an unexpected response.', response.status)
  }

  return parsedResponse.data.user
}

export function getCurrentUser(): Promise<AuthUser> {
  return requestUser('/api/auth/me', 'GET')
}

export function loginRequest(values: LoginFormValues): Promise<AuthUser> {
  return requestUser('/api/auth/login', 'POST', values)
}

export function registerRequest(
  values: Omit<SignupFormValues, 'confirmPassword'>,
): Promise<AuthUser> {
  return requestUser('/api/auth/register', 'POST', values)
}

export async function logoutRequest(): Promise<void> {
  const response = await fetchApi('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  })

  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    const parsedError = apiErrorSchema.safeParse(payload)
    throw new AuthApiError(
      parsedError.success ? parsedError.data.error : 'Unable to sign out. Please try again.',
      response.status,
    )
  }
}

export function getAuthErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) {
    return error.message
  }

  return 'Unable to reach SyncBoard. Check your connection and try again.'
}
