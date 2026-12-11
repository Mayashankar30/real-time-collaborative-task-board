import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { AuthInitializer, GuestOnlyRoute, ProtectedRoute } from './features/auth/auth-routes'
import { useAuthStore } from './features/auth/auth.store'
import { connectRealtimeSocket, disconnectRealtimeSocket } from './features/realtime/socket.service'
import { LoginPage } from './pages/LoginPage'
import { SignupPage } from './pages/SignupPage'
import { HomePage } from './pages/HomePage'
import { WorkspaceInvitationPage } from './pages/WorkspaceInvitationPage'
import { BoardDetailPage, BoardsPage } from './pages/BoardsPage'
import { useWorkspaceStore } from './features/workspaces/workspace.store'
import type { WorkspaceRole } from './features/workspaces/workspace.api'
import { startConnectivityMonitor } from './features/offline/api-connectivity'
import { OfflineStatusBar } from './features/offline/OfflineStatusBar'
import { useOfflineStore } from './features/offline/offline.store'
import { syncOfflineOperations } from './features/offline/offline.sync'

function RealtimeLifecycle() {
  const authStatus = useAuthStore((state) => state.status)
  const connectionStatus = useOfflineStore((state) => state.connectionStatus)
  const loadWorkspaces = useWorkspaceStore((state) => state.loadWorkspaces)
  const navigate = useNavigate()

  useEffect(() => {
    if (authStatus !== 'authenticated' || connectionStatus === 'offline') {
      disconnectRealtimeSocket()
      return
    }

    const socket = connectRealtimeSocket()
    const handleAccessRevoked = ({ workspaceId }: { workspaceId: string }) => {
      void loadWorkspaces()
      if (window.location.pathname.startsWith(`/workspaces/${workspaceId}`)) {
        navigate('/')
      }
    }
    const handleRoleChanged = ({
      workspaceId,
      role,
    }: {
      workspaceId: string
      role: WorkspaceRole
    }) => {
      useWorkspaceStore.setState((state) => ({
        workspaces: state.workspaces.map((workspace) =>
          workspace.id === workspaceId ? { ...workspace, role } : workspace,
        ),
      }))
      void loadWorkspaces()
    }
    socket.on('workspace:access-revoked', handleAccessRevoked)
    socket.on('workspace:role-changed', handleRoleChanged)

    return () => {
      socket.off('workspace:access-revoked', handleAccessRevoked)
      socket.off('workspace:role-changed', handleRoleChanged)
    }
  }, [authStatus, connectionStatus, loadWorkspaces, navigate])

  return null
}

function OfflineLifecycle() {
  const authStatus = useAuthStore((state) => state.status)
  const user = useAuthStore((state) => state.user)
  const initialize = useAuthStore((state) => state.initialize)
  const connectionStatus = useOfflineStore((state) => state.connectionStatus)
  const refreshQueue = useOfflineStore((state) => state.refreshQueue)

  useEffect(() => startConnectivityMonitor(), [])

  useEffect(() => {
    if (authStatus === 'offline' && connectionStatus === 'online') {
      void initialize()
    }
  }, [authStatus, connectionStatus, initialize])

  useEffect(() => {
    if (!user || authStatus === 'loading') return
    void refreshQueue(user.id)
    if (authStatus === 'authenticated' && connectionStatus === 'online') {
      void syncOfflineOperations(user.id)
    }
  }, [authStatus, connectionStatus, refreshQueue, user])

  return null
}

function App() {
  return (
    <BrowserRouter>
      <AuthInitializer />
      <RealtimeLifecycle />
      <OfflineLifecycle />
      <OfflineStatusBar />
      <Routes>
        <Route element={<GuestOnlyRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
        </Route>
        <Route path="/invitations/accept" element={<WorkspaceInvitationPage />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/workspaces/:workspaceId/boards" element={<BoardsPage />} />
          <Route path="/workspaces/:workspaceId/boards/:boardId" element={<BoardDetailPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
