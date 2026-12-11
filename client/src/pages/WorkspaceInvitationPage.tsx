import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  WorkspaceApiError,
  acceptInvitation,
  getWorkspaceErrorMessage,
  previewInvitation,
  rejectInvitation,
  type WorkspaceInvitationPreview,
} from '../features/workspaces/workspace.api'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'
import { useAuthStore } from '../features/auth/auth.store'

function InvitationLayout({ children }: { children: ReactNode }) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-slate-950 px-4 py-8 text-slate-100 sm:px-6 lg:py-12">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-cyan-950/50 via-slate-950 to-slate-950"
      />
      <div className="relative mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-6xl flex-col">
        <header className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-3" aria-label="SyncBoard home">
            <span className="grid size-10 place-items-center rounded-xl bg-cyan-400 text-lg font-bold text-slate-950">
              S
            </span>
            <span className="text-lg font-semibold tracking-tight">SyncBoard</span>
          </Link>
          <span className="hidden text-sm text-slate-500 sm:block">Collaborate in sync</span>
        </header>
        <div className="flex flex-1 items-center justify-center py-10">{children}</div>
        <footer className="text-center text-xs text-slate-600">Secure workspace invitation</footer>
      </div>
    </main>
  )
}

function InvitationMessage({
  children,
  kind,
}: {
  children: ReactNode
  kind: 'error' | 'success' | 'info'
}) {
  const styles = {
    error: 'border-rose-400/20 bg-rose-400/10 text-rose-200',
    success: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-200',
    info: 'border-cyan-400/20 bg-cyan-400/10 text-cyan-100',
  }

  return (
    <div
      className={`rounded-2xl border px-4 py-3 text-sm leading-6 ${styles[kind]}`}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  )
}

export function WorkspaceInvitationPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const authStatus = useAuthStore((state) => state.status)
  const authUserId = useAuthStore((state) => state.user?.id)
  const logout = useAuthStore((state) => state.logout)
  const initialize = useAuthStore((state) => state.initialize)
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const selectWorkspace = useWorkspaceStore((state) => state.selectWorkspace)
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  const [invitation, setInvitation] = useState<WorkspaceInvitationPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resolvedKey, setResolvedKey] = useState<string | null>(null)
  const [isWrongRecipient, setIsWrongRecipient] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [invitationAccepted, setInvitationAccepted] = useState(false)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const redirectTimer = useRef<ReturnType<typeof window.setTimeout> | null>(null)

  useEffect(() => {
    let active = true
    if (authStatus !== 'authenticated' || !authUserId || !token) {
      return
    }

    const requestKey = `${authUserId}:${token}`
    void previewInvitation(token)
      .then((result) => {
        if (active) {
          setInvitation(result)
          setError(null)
          setIsWrongRecipient(false)
          setSuccessMessage(null)
          setResolvedKey(requestKey)
        }
      })
      .catch((previewError: unknown) => {
        if (active) {
          setInvitation(null)
          setError(getWorkspaceErrorMessage(previewError))
          setSuccessMessage(null)
          setIsWrongRecipient(
            previewError instanceof WorkspaceApiError && previewError.status === 403,
          )
          setResolvedKey(requestKey)
        }
      })

    return () => {
      active = false
    }
  }, [authStatus, authUserId, token])

  useEffect(
    () => () => {
      if (redirectTimer.current !== null) {
        window.clearTimeout(redirectTimer.current)
      }
    },
    [],
  )

  function redirectAfterSuccess(path: string) {
    if (redirectTimer.current !== null) {
      window.clearTimeout(redirectTimer.current)
    }
    redirectTimer.current = window.setTimeout(() => {
      navigate(path, { replace: true })
    }, 900)
  }

  async function handleAccept() {
    if (!token) return
    setError(null)
    setIsSubmitting(true)
    try {
      const membership = await acceptInvitation(token)
      await loadWorkspaces()
      selectWorkspace(membership.workspaceId)
      setInvitationAccepted(true)
      setSuccessMessage('Invitation accepted. Opening your workspace…')
      redirectAfterSuccess(`/workspaces/${membership.workspaceId}/boards`)
    } catch (acceptError) {
      setError(getWorkspaceErrorMessage(acceptError))
      setIsWrongRecipient(acceptError instanceof WorkspaceApiError && acceptError.status === 403)
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleReject() {
    if (!token) return
    setError(null)
    setIsSubmitting(true)
    try {
      await rejectInvitation(token)
      setSuccessMessage('Invitation declined.')
      redirectAfterSuccess('/')
    } catch (rejectError) {
      setError(getWorkspaceErrorMessage(rejectError))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleSwitchAccount() {
    setIsSubmitting(true)
    setError(null)
    try {
      await logout()
      navigate('/login', { replace: true, state: { from: location } })
    } catch (logoutError) {
      setError(getWorkspaceErrorMessage(logoutError))
      setIsSubmitting(false)
    }
  }

  if (authStatus === 'loading') {
    return (
      <InvitationLayout>
        <section className="w-full max-w-xl rounded-3xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl shadow-black/30 sm:p-10">
          <p role="status" className="text-sm text-cyan-200">
            Checking your session…
          </p>
        </section>
      </InvitationLayout>
    )
  }

  if (authStatus === 'unauthenticated') {
    return (
      <InvitationLayout>
        <section className="w-full max-w-2xl rounded-3xl border border-slate-800 bg-slate-900/80 p-7 shadow-2xl shadow-black/30 backdrop-blur-xl sm:p-10">
          <span className="inline-flex rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold tracking-wide text-cyan-200">
            WORKSPACE INVITATION
          </span>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            You&apos;re invited to collaborate
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-6 text-slate-400 sm:text-base">
            Sign in or create an account with the email address that received this invitation.
            We&apos;ll securely verify the invitation and show its details before you accept.
          </p>
          {!token ? (
            <div className="mt-7">
              <InvitationMessage kind="error">
                This invitation link is missing its secure token. Ask the workspace owner to send a
                new invitation.
              </InvitationMessage>
            </div>
          ) : (
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                to="/login"
                state={{ from: location }}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl bg-cyan-400 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
              >
                Sign in
              </Link>
              <Link
                to="/signup"
                state={{ from: location }}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-100 transition hover:border-slate-500 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
              >
                Create an account
              </Link>
            </div>
          )}
        </section>
      </InvitationLayout>
    )
  }

  if (authStatus === 'offline') {
    return (
      <InvitationLayout>
        <section className="w-full max-w-xl rounded-3xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl shadow-black/30 sm:p-10">
          <h1 className="text-2xl font-semibold text-white">Connect to verify this invitation</h1>
          <p className="mt-3 text-sm leading-6 text-slate-400">
            Invitation links must be checked with SyncBoard before they can be accepted.
          </p>
          <button
            type="button"
            onClick={() => void initialize()}
            className="mt-6 rounded-xl bg-cyan-400 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-300"
          >
            Try again
          </button>
        </section>
      </InvitationLayout>
    )
  }

  const requestKey = token && authUserId ? `${authUserId}:${token}` : null
  const isLoading = Boolean(token && (!requestKey || resolvedKey !== requestKey))
  const invitationReady = Boolean(invitation && requestKey && resolvedKey === requestKey)
  const displayedError = resolvedKey === requestKey ? error : null
  const displayedSuccessMessage = resolvedKey === requestKey ? successMessage : null
  const displayedWrongRecipient = resolvedKey === requestKey && isWrongRecipient

  return (
    <InvitationLayout>
      <section className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-800 bg-slate-900/80 shadow-2xl shadow-black/30 backdrop-blur-xl md:grid-cols-[1.1fr_0.9fr]">
        <div className="p-7 sm:p-10">
          <span className="inline-flex rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1 text-xs font-semibold tracking-wide text-cyan-200">
            WORKSPACE INVITATION
          </span>
          <h1 className="mt-6 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            {invitationReady ? 'Join your team on SyncBoard' : 'Your invitation'}
          </h1>
          <p className="mt-4 text-sm leading-6 text-slate-400 sm:text-base">
            {invitationReady
              ? `You have been invited to join ${invitation.workspace.name}. Review the details and accept to collaborate.`
              : 'Review your workspace invitation and accept it to start collaborating.'}
          </p>

          <div className="mt-7 space-y-3">
            {displayedSuccessMessage && (
              <InvitationMessage kind="success">{displayedSuccessMessage}</InvitationMessage>
            )}
            {displayedError && <InvitationMessage kind="error">{displayedError}</InvitationMessage>}
            {!token && !displayedError && (
              <InvitationMessage kind="error">
                This invitation link is missing its secure token. Ask the workspace owner to send a
                new invitation.
              </InvitationMessage>
            )}
            {isLoading && (
              <InvitationMessage kind="info">
                <span className="inline-flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="size-4 animate-spin rounded-full border-2 border-cyan-200/30 border-t-cyan-200"
                  />
                  Verifying your invitation…
                </span>
              </InvitationMessage>
            )}
          </div>

          {displayedWrongRecipient && (
            <button
              type="button"
              onClick={() => void handleSwitchAccount()}
              disabled={isSubmitting}
              className="mt-5 text-sm font-semibold text-cyan-300 underline decoration-cyan-300/40 underline-offset-4 hover:text-cyan-200 disabled:opacity-60"
            >
              Sign out and use the invited email
            </button>
          )}

          {invitationReady && !displayedSuccessMessage && (
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => void handleAccept()}
                disabled={isSubmitting}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl bg-cyan-400 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? 'Accepting invitation…' : 'Accept invitation'}
              </button>
              <button
                type="button"
                onClick={() => void handleReject()}
                disabled={isSubmitting}
                className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Decline
              </button>
            </div>
          )}
        </div>

        <aside className="border-t border-slate-800 bg-slate-950/40 p-7 sm:p-10 md:border-l md:border-t-0">
          <h2 className="text-sm font-semibold text-slate-200">Invitation details</h2>
          {invitationReady ? (
            <dl className="mt-6 space-y-5">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Workspace
                </dt>
                <dd className="mt-1 break-words text-base font-semibold text-white">
                  {invitation.workspace.name}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Invited email
                </dt>
                <dd className="mt-1 break-all text-sm text-slate-200">{invitation.email}</dd>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Role
                  </dt>
                  <dd className="mt-2 inline-flex rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-sm font-medium text-slate-100">
                    {invitation.role}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Status
                  </dt>
                  <dd
                    className={`mt-2 inline-flex rounded-full border px-3 py-1 text-sm font-medium ${
                      invitationAccepted
                        ? 'border-emerald-300/20 bg-emerald-300/10 text-emerald-200'
                        : 'border-amber-300/20 bg-amber-300/10 text-amber-200'
                    }`}
                  >
                    {invitationAccepted ? 'Accepted' : 'Pending'}
                  </dd>
                </div>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Expires
                </dt>
                <dd className="mt-1 text-sm text-slate-300">
                  {new Date(invitation.expiresAt).toLocaleString()}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-4 text-sm leading-6 text-slate-500">
              {authStatus === 'authenticated'
                ? 'Workspace and recipient details appear here after the server verifies the invitation.'
                : 'Sign in with the invited email to securely load the workspace, recipient, and role details.'}
            </p>
          )}
        </aside>
      </section>
    </InvitationLayout>
  )
}
