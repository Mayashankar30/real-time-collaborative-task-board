import type { AuthenticatedUser } from '../auth/auth.types.js'
import type { WorkspaceRole } from '../workspaces/workspace.types.js'

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser
      workspaceAccess?: {
        workspaceId: string
        ownerId: string
        role: WorkspaceRole
      }
      boardAccess?: {
        boardId: string
      }
    }
  }
}

export {}
