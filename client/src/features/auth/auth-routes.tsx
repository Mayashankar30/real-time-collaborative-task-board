import { useEffect } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from './auth.store'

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

  if (status === 'loading') {
    return <AuthLoadingScreen />
  }

  return status === 'authenticated' ? <Navigate to="/" replace /> : <Outlet />
}

export function ProtectedRoute() {
  const status = useAuthStore((state) => state.status)

  if (status === 'loading') {
    return <AuthLoadingScreen />
  }

  return status === 'authenticated' ? <Outlet /> : <Navigate to="/login" replace />
}
