import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthError } from '../components/AuthError'
import {
  acceptInvitation,
  getWorkspaceErrorMessage,
  previewInvitation,
  rejectInvitation,
  type WorkspaceInvitationPreview,
} from '../features/workspaces/workspace.api'
import { useWorkspaceStore } from '../features/workspaces/workspace.store'

export function WorkspaceInvitationPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const selectWorkspace = useWorkspaceStore((state) => state.selectWorkspace)
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  const [invitation, setInvitation] = useState<WorkspaceInvitationPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resolvedToken, setResolvedToken] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const isLoading = Boolean(token && resolvedToken !== token)
  const displayedError = token
    ? resolvedToken === token
      ? error
      : null
    : 'This invitation link is missing its secure token.'

  useEffect(() => {
    let active = true
    if (!token) {
      return
    }

    void previewInvitation(token)
      .then((result) => {
        if (active) {
          setInvitation(result)
          setError(null)
          setResolvedToken(token)
        }
      })
      .catch((previewError: unknown) => {
        if (active) {
          setInvitation(null)
          setError(getWorkspaceErrorMessage(previewError))
          setResolvedToken(token)
        }
      })

    return () => {
      active = false
    }
  }, [token])

  async function handleAccept() {
    if (!token) return
    setError(null)
    setIsSubmitting(true)
    try {
      const membership = await acceptInvitation(token)
      await loadWorkspaces()
      selectWorkspace(membership.workspaceId)
      navigate('/', { replace: true })
    } catch (acceptError) {
      setError(getWorkspaceErrorMessage(acceptError))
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
      navigate('/', { replace: true })
    } catch (rejectError) {
      setError(getWorkspaceErrorMessage(rejectError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-5 py-10 text-slate-100">
      <section className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/70 p-7 shadow-2xl shadow-black/20 sm:p-9">
        <Link to="/" className="text-sm font-semibold tracking-tight text-cyan-300">
          SyncBoard
        </Link>
        <h1 className="mt-7 text-2xl font-semibold">Workspace invitation</h1>
        {displayedError && (
          <div className="mt-5">
            <AuthError message={displayedError} />
          </div>
        )}
        {isLoading ? (
          <p role="status" className="mt-5 text-sm text-slate-400">
            Verifying invitation…
          </p>
        ) : invitation && resolvedToken === token ? (
          <>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              You have been invited to join <strong>{invitation.workspace.name}</strong> as a{' '}
              <strong>{invitation.role}</strong>. This invitation expires{' '}
              {new Date(invitation.expiresAt).toLocaleDateString()}.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void handleAccept()}
                disabled={isSubmitting}
                className="rounded-xl bg-cyan-400 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-60"
              >
                {isSubmitting ? 'Processing…' : 'Accept invitation'}
              </button>
              <button
                type="button"
                onClick={() => void handleReject()}
                disabled={isSubmitting}
                className="rounded-xl border border-slate-700 px-4 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
              >
                Decline
              </button>
            </div>
          </>
        ) : !displayedError ? (
          <p className="mt-4 text-sm text-slate-400">Invitation could not be loaded.</p>
        ) : null}
      </section>
    </main>
  )
}
