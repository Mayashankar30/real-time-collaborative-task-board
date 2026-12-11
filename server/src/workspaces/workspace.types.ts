export const workspaceRoles = ['Owner', 'Admin', 'Member', 'Viewer'] as const
export const workspaceMemberRoles = ['Admin', 'Member', 'Viewer'] as const

export type WorkspaceRole = (typeof workspaceRoles)[number]
export type WorkspaceMemberRole = (typeof workspaceMemberRoles)[number]

export type WorkspacePermission =
  | 'view'
  | 'update'
  | 'delete'
  | 'invite'
  | 'manageMembers'
  | 'manageBoards'
  | 'manageLists'
  | 'manageCards'
  | 'viewActivity'

export interface WorkspaceInvitationEmail {
  email: string
  inviterName: string
  workspaceName: string
  role: WorkspaceMemberRole
  invitationUrl: string
  expiresAt: Date
}

export type WorkspaceInvitationMailer = (message: WorkspaceInvitationEmail) => Promise<void>
