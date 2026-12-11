import { useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AuthError } from '../components/AuthError'
import { AuthField } from '../components/AuthField'
import { AuthShell } from '../components/AuthShell'
import { getAuthErrorMessage } from '../features/auth/auth.api'
import { getAuthRedirectState } from '../features/auth/auth-navigation'
import { useAuthStore } from '../features/auth/auth.store'
import {
  getFieldErrors,
  loginFormSchema,
  type LoginFormValues,
} from '../features/auth/auth.validation'

const emptyForm: LoginFormValues = { email: '', password: '' }

export function LoginPage() {
  const location = useLocation()
  const authRedirectState = getAuthRedirectState(location.state)
  const isInvitationRedirect = authRedirectState?.from.pathname === '/invitations/accept'
  const login = useAuthStore((state) => state.login)
  const initializationError = useAuthStore((state) => state.initializationError)
  const [values, setValues] = useState(emptyForm)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const parsed = loginFormSchema.safeParse(values)
    if (!parsed.success) {
      setFieldErrors(getFieldErrors(parsed.error))
      return
    }

    setFieldErrors({})
    setIsSubmitting(true)
    try {
      await login(parsed.data)
    } catch (error) {
      setFormError(getAuthErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      description={
        isInvitationRedirect
          ? 'Sign in with the email address that received your workspace invitation. Use your 6-digit PIN or, for an existing account, your previous password.'
          : 'Sign in with your 6-digit PIN. Existing accounts can continue using their previous password.'
      }
      footer={
        <>
          New to SyncBoard?{' '}
          <Link
            to="/signup"
            state={authRedirectState}
            className="font-semibold text-cyan-300 hover:text-cyan-200"
          >
            Create an account
          </Link>
        </>
      }
    >
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {(formError || initializationError) && (
          <AuthError message={formError ?? initializationError ?? ''} />
        )}
        <AuthField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={values.email}
          error={fieldErrors.email}
          onChange={(event) => setValues({ ...values, email: event.target.value })}
          required
        />
        <AuthField
          id="password"
          label="PIN or existing password"
          type="password"
          autoComplete="current-password"
          placeholder="6-digit PIN (legacy accounts may use their old password)"
          value={values.password}
          error={fieldErrors.password}
          onChange={(event) => setValues({ ...values, password: event.target.value })}
          required
        />
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex w-full items-center justify-center rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthShell>
  )
}
