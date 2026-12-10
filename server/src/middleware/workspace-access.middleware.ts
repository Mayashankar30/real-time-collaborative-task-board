import type { RequestHandler } from 'express'
import { ApiError } from '../errors/api-error.js'
import { getWorkspaceAccessForUser } from '../services/workspace-access.service.js'
import type { WorkspacePermission } from '../workspaces/workspace.types.js'
import { hasWorkspacePermission } from '../workspaces/workspace.permissions.js'

const objectIdPattern = /^[\da-f]{24}$/i

export const loadWorkspaceAccess: RequestHandler = async (request, response, next) => {
  const workspaceId = request.params.workspaceId

  if (typeof workspaceId !== 'string' || !objectIdPattern.test(workspaceId)) {
    response.status(400).json({ error: 'Invalid workspace ID.' })
    return
  }

  if (!request.authUser) {
    response.status(401).json({ error: 'Authentication required.' })
    return
  }

  try {
    const workspaceAccess = await getWorkspaceAccessForUser(workspaceId, request.authUser.id)
    if (!workspaceAccess) {
      response.status(404).json({ error: 'Workspace not found.' })
      return
    }

    request.workspaceAccess = workspaceAccess
    next()
  } catch (error) {
    next(error)
  }
}

export function requireWorkspacePermission(permission: WorkspacePermission): RequestHandler {
  return (request, response, next) => {
    const role = request.workspaceAccess?.role

    if (!role) {
      next(new ApiError(500, 'Workspace access was not initialized.'))
      return
    }

    if (!hasWorkspacePermission(role, permission)) {
      response.status(403).json({ error: 'You do not have permission to perform this action.' })
      return
    }

    next()
  }
}
