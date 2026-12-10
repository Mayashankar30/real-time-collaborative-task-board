import { useEffect } from 'react'
import { Navigate, Outlet, useLocation, type Location } from 'react-router-dom'
import { useAuthStore } from './auth.store'

function getRequestedDestination(location: Location): string {
  const state = location.state as {
    from?: { pathname?: string; search?: string; hash?: string }
  } | null
  const from = state?.from

  if (!from?.pathname?.startsWith('/') || from.pathname.startsWith('//')) {
    return '/'
  }

  return `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`
}

function AuthLoadingScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
      <p role="status" className="text-sm">
        Checking your session…
      </p>
    </main>
  )
}

export function AuthInitializer() {
  const initialize = useAuthStore((state) => state.initialize)

  useEffect(() => {
    void initialize()
  }, [initialize])

  return null
}

export function GuestOnlyRoute() {
  const status = useAuthStore((state) => state.status)
  const location = useLocation()

  if (status === 'loading') {
    return <AuthLoadingScreen />
  }

  return status === 'authenticated' || status === 'offline' ? (
    <Navigate to={getRequestedDestination(location)} replace />
  ) : (
    <Outlet />
  )
}

export function ProtectedRoute() {
  const status = useAuthStore((state) => state.status)
  const location = useLocation()

  if (status === 'loading') {
    return <AuthLoadingScreen />
  }

  return status === 'authenticated' || status === 'offline' ? (
    <Outlet />
  ) : (
    <Navigate to="/login" state={{ from: location }} replace />
  )
}
