import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthInitializer, GuestOnlyRoute, ProtectedRoute } from './features/auth/auth-routes'
import { LoginPage } from './pages/LoginPage'
import { SignupPage } from './pages/SignupPage'
import { HomePage } from './pages/HomePage'
import { WorkspaceInvitationPage } from './pages/WorkspaceInvitationPage'

function App() {
  return (
    <BrowserRouter>
      <AuthInitializer />
      <Routes>
        <Route element={<GuestOnlyRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/invitations/accept" element={<WorkspaceInvitationPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
