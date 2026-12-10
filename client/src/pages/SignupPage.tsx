import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AuthError } from '../components/AuthError'
import { AuthField } from '../components/AuthField'
import { AuthShell } from '../components/AuthShell'
import { getAuthErrorMessage } from '../features/auth/auth.api'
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
      description="Start with a secure account. You can invite your team later."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-cyan-300 hover:text-cyan-200">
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
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 12 characters"
          value={values.password}
          error={fieldErrors.password}
          onChange={(event) => setValues({ ...values, password: event.target.value })}
          required
        />
        <AuthField
          id="confirmPassword"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          placeholder="Enter your password again"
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
          Passwords must be at least 12 characters and no more than 72 bytes.
        </p>
      </form>
    </AuthShell>
  )
}
