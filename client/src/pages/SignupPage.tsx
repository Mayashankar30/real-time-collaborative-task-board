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
  signupFormSchema,
  type SignupFormValues,
} from '../features/auth/auth.validation'

const emptyForm: SignupFormValues = {
  displayName: '',
  email: '',
  password: '',
  confirmPassword: '',
}

export function SignupPage() {
  const location = useLocation()
  const authRedirectState = getAuthRedirectState(location.state)
  const isInvitationRedirect = authRedirectState?.from.pathname === '/invitations/accept'
  const register = useAuthStore((state) => state.register)
  const initializationError = useAuthStore((state) => state.initializationError)
  const [values, setValues] = useState(emptyForm)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const parsed = signupFormSchema.safeParse(values)
    if (!parsed.success) {
      setFieldErrors(getFieldErrors(parsed.error))
      return
    }

    setFieldErrors({})
    setIsSubmitting(true)
    try {
      await register({
        displayName: parsed.data.displayName,
        email: parsed.data.email,
        password: parsed.data.password,
      })
    } catch (error) {
      setFormError(getAuthErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthShell
      title="Create your account"
      description={
        isInvitationRedirect
          ? 'Create an account with the email address that received your workspace invitation. You will return to it after signing up.'
          : 'Create an account with a 6-digit PIN. You can invite your team later.'
      }
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            state={authRedirectState}
            className="font-semibold text-cyan-300 hover:text-cyan-200"
          >
            Sign in
          </Link>
        </>
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        {(formError || initializationError) && (
          <AuthError message={formError ?? initializationError ?? ''} />
        )}
        <AuthField
          id="displayName"
          label="Your name"
          type="text"
          autoComplete="name"
          placeholder="Alex Morgan"
          value={values.displayName}
          error={fieldErrors.displayName}
          onChange={(event) => setValues({ ...values, displayName: event.target.value })}
          required
        />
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
          label="6-digit PIN"
          type="password"
          autoComplete="new-password"
          placeholder="Exactly 6 numeric digits"
          inputMode="numeric"
          value={values.password}
          error={fieldErrors.password}
          onChange={(event) => setValues({ ...values, password: event.target.value })}
          required
        />
        <AuthField
          id="confirmPassword"
          label="Confirm 6-digit PIN"
          type="password"
          autoComplete="new-password"
          placeholder="Enter your 6-digit PIN again"
          inputMode="numeric"
          value={values.confirmPassword}
          error={fieldErrors.confirmPassword}
          onChange={(event) => setValues({ ...values, confirmPassword: event.target.value })}
          required
        />
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex w-full items-center justify-center rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </button>
        <p className="text-center text-xs leading-5 text-slate-500">
          Use exactly 6 digits. PINs are less secure than longer passwords; repeated failed sign-ins
          are rate limited and temporarily lock the account.
        </p>
      </form>
    </AuthShell>
  )
}
