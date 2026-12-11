import { Router } from 'express'
import {
  requireWorkspacePermission,
  loadWorkspaceAccess,
} from '../middleware/workspace-access.middleware.js'
import { requireAuthentication } from '../middleware/auth.middleware.js'
import { requireTrustedOrigin } from '../middleware/trusted-origin.middleware.js'
import { sendWorkspaceInvitationEmail } from '../services/workspace-invitation-email.service.js'
import { boardRouter } from '../boards/board.route.js'
import type { WorkspaceInvitationMailer } from './workspace.types.js'
import {
  changeWorkspaceMemberRoleController,
  createWorkspaceController,
  createWorkspaceInvitationController,
  deleteWorkspaceController,
  getWorkspaceController,
  listWorkspaceInvitationsController,
  listWorkspaceMembersController,
  listWorkspacesController,
  removeWorkspaceMemberController,
  revokeWorkspaceInvitationController,
  updateWorkspaceController,
} from '../controllers/workspace.controller.js'
import { listWorkspaceActivitiesController } from '../controllers/activity.controller.js'

export function createWorkspaceRouter(
  invitationMailer: WorkspaceInvitationMailer = sendWorkspaceInvitationEmail,
) {
  const router = Router()
  router.use(requireAuthentication)

  router.get('/', listWorkspacesController)
  router.post('/', requireTrustedOrigin, createWorkspaceController)

  router.use('/:workspaceId', loadWorkspaceAccess)
  router.get(
    '/:workspaceId/activities',
    requireWorkspacePermission('viewActivity'),
    listWorkspaceActivitiesController,
  )
  router.use('/:workspaceId/boards', boardRouter)
  router.get('/:workspaceId', getWorkspaceController)
  router.patch(
    '/:workspaceId',
    requireTrustedOrigin,
    requireWorkspacePermission('update'),
    updateWorkspaceController,
  )
  router.delete(
    '/:workspaceId',
    requireTrustedOrigin,
    requireWorkspacePermission('delete'),
    deleteWorkspaceController,
  )
  router.get('/:workspaceId/members', listWorkspaceMembersController)
  router.post(
    '/:workspaceId/invitations',
    requireTrustedOrigin,
    requireWorkspacePermission('invite'),
    createWorkspaceInvitationController(invitationMailer),
  )
  router.get(
    '/:workspaceId/invitations',
    requireWorkspacePermission('invite'),
    listWorkspaceInvitationsController,
  )
  router.delete(
    '/:workspaceId/invitations/:invitationId',
    requireTrustedOrigin,
    requireWorkspacePermission('manageMembers'),
    revokeWorkspaceInvitationController,
  )
  router.patch(
    '/:workspaceId/members/:memberId/role',
    requireTrustedOrigin,
    requireWorkspacePermission('manageMembers'),
    changeWorkspaceMemberRoleController,
  )
  router.delete(
    '/:workspaceId/members/:memberId',
    requireTrustedOrigin,
    requireWorkspacePermission('manageMembers'),
    removeWorkspaceMemberController,
  )

  return router
}
