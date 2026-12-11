import type { WorkspaceMemberRole, WorkspacePermission, WorkspaceRole } from './workspace.types.js'

const rolePermissions: Record<WorkspaceRole, ReadonlySet<WorkspacePermission>> = {
  Owner: new Set([
    'view',
    'update',
    'delete',
    'invite',
    'manageMembers',
    'manageBoards',
    'manageLists',
    'manageCards',
    'viewActivity',
  ]),
  Admin: new Set([
    'view',
    'update',
    'invite',
    'manageMembers',
    'manageBoards',
    'manageLists',
    'manageCards',
    'viewActivity',
  ]),
  Member: new Set(['view', 'manageCards']),
  Viewer: new Set(['view']),
}

export function hasWorkspacePermission(
  role: WorkspaceRole,
  permission: WorkspacePermission,
): boolean {
  return rolePermissions[role].has(permission)
}

export function canManageMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceMemberRole,
): boolean {
  if (actorRole === 'Owner') {
    return true
  }

  return actorRole === 'Admin' && (targetRole === 'Member' || targetRole === 'Viewer')
}

export function canAssignMemberRole(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceMemberRole,
  newRole: WorkspaceMemberRole,
): boolean {
  if (!canManageMember(actorRole, targetRole)) {
    return false
  }

  return actorRole === 'Owner' || newRole === 'Member' || newRole === 'Viewer'
}
