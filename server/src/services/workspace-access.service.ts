import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'
import type { WorkspaceRole } from '../workspaces/workspace.types.js'

export interface WorkspaceAccess {
  workspaceId: string
  ownerId: string
  role: WorkspaceRole
}

export async function getWorkspaceAccessForUser(
  workspaceId: string,
  userId: string,
): Promise<WorkspaceAccess | null> {
  const workspace = await Workspace.findById(workspaceId).select('_id ownerId').lean()
  if (!workspace) return null

  const ownerId = workspace.ownerId.toString()
  if (ownerId === userId) {
    return { workspaceId: workspace._id.toString(), ownerId, role: 'Owner' }
  }

  const membership = await WorkspaceMember.findOne({
    workspaceId: workspace._id,
    userId,
    status: 'active',
  })
    .select('role')
    .lean()

  if (!membership) return null
  return { workspaceId: workspace._id.toString(), ownerId, role: membership.role }
}
