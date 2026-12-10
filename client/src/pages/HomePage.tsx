import { useState } from 'react'
import { AuthError } from '../components/AuthError'
import { getAuthErrorMessage } from '../features/auth/auth.api'
import { useAuthStore } from '../features/auth/auth.store'

export function HomePage() {
  const user = useAuthStore((state) => state.user)
  const logout = useAuthStore((state) => state.logout)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSignOut() {
    setError(null)
    setIsSigningOut(true)
    try {
      await logout()
    } catch (signOutError) {
      setError(getAuthErrorMessage(signOutError))
    } finally {
      setIsSigningOut(false)
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 px-5 py-8 text-slate-100 sm:px-8">
      <header className="mx-auto flex max-w-5xl items-center justify-between border-b border-slate-800 pb-5">
        <span className="text-lg font-semibold tracking-tight">SyncBoard</span>
        <div className="flex items-center gap-4">
          <span className="hidden text-sm text-slate-400 sm:inline">{user?.email}</span>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={isSigningOut}
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-slate-500 hover:bg-slate-900 disabled:opacity-60"
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </header>
      <section className="mx-auto max-w-5xl py-16 sm:py-24">
        {error && <AuthError message={error} />}
        <p className="text-sm font-medium text-cyan-300">Signed in successfully</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
          Welcome, {user?.displayName}
        </h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-slate-400">
          Your SyncBoard account is ready. Collaborative workspace features will be added in a
          future phase.
        </p>
      </section>
    </main>
  )
}
