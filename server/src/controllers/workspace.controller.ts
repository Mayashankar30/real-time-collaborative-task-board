import type { Request, RequestHandler, Response } from 'express'
import { z } from 'zod'
import { ApiError } from '../errors/api-error.js'
import type { WorkspaceInvitationMailer } from '../workspaces/workspace.types.js'
import {
  acceptWorkspaceInvitation,
  changeWorkspaceMemberRole,
  createWorkspace,
  createWorkspaceInvitation,
  deleteWorkspace,
  getWorkspace,
  listUserWorkspaces,
  listWorkspaceInvitations,
  listWorkspaceMembers,
  previewWorkspaceInvitation,
  rejectWorkspaceInvitation,
  removeWorkspaceMember,
  revokeWorkspaceInvitation,
  updateWorkspace,
} from '../services/workspace.service.js'
import {
  changeWorkspaceMemberRoleSchema,
  createWorkspaceSchema,
  inviteWorkspaceMemberSchema,
  invitationTokenSchema,
  updateWorkspaceSchema,
} from '../workspaces/workspace.schemas.js'
import {
  notifyWorkspaceRoleChanged,
  revokeWorkspaceAccess,
  revokeWorkspaceAccessForAll,
} from '../realtime/socket.server.js'
import { publishCollaborationActivity } from '../services/collaboration.service.js'
import { User } from '../models/user.model.js'
import { Workspace } from '../models/workspace.model.js'

function controller(
  action: (request: Request, response: Response) => Promise<void>,
): RequestHandler {
  return (request, response, next) => {
    void action(request, response).catch(next)
  }
}

function parseBody<T>(schema: z.ZodType<T>, request: Request, response: Response): T | undefined {
  const parsed = schema.safeParse(request.body)

  if (!parsed.success) {
    const fieldErrors = Object.fromEntries(
      parsed.error.issues.map((issue) => [issue.path.join('.') || 'request', issue.message]),
    )
    response.status(400).json({ error: 'Validation failed.', fieldErrors })
    return undefined
  }

  return parsed.data
}

function getActor(request: Request) {
  if (!request.authUser) {
    throw new ApiError(401, 'Authentication required.')
  }
  return request.authUser
}

function getWorkspaceAccess(request: Request) {
  if (!request.workspaceAccess) {
    throw new ApiError(500, 'Workspace access was not initialized.')
  }
  return request.workspaceAccess
}

function getRouteParam(request: Request, key: string): string {
  const value = request.params[key]
  if (typeof value !== 'string' || !value) {
    throw new ApiError(400, `The ${key} parameter is required.`)
  }
  return value
}

function getObjectIdParam(request: Request, key: string): string {
  const value = getRouteParam(request, key)
  if (!/^[\da-f]{24}$/i.test(value)) {
    throw new ApiError(400, `Invalid ${key}.`)
  }
  return value
}

export const listWorkspacesController: RequestHandler = controller(async (request, response) => {
  const actor = getActor(request)
  const workspaces = await listUserWorkspaces(actor.id)
  response.status(200).json({ workspaces })
})

export const createWorkspaceController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(createWorkspaceSchema, request, response)
  if (!input) return

  const actor = getActor(request)
  const workspace = await createWorkspace(actor.id, input)
  response.status(201).json({ workspace })
})

export const getWorkspaceController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  const workspace = await getWorkspace(access.workspaceId, access.role)
  response.status(200).json({ workspace })
})

export const updateWorkspaceController: RequestHandler = controller(async (request, response) => {
  const input = parseBody(updateWorkspaceSchema, request, response)
  if (!input) return

  const access = getWorkspaceAccess(request)
  const workspace = await updateWorkspace(access.workspaceId, access.role, input)
  response.status(200).json({ workspace })
})

export const deleteWorkspaceController: RequestHandler = controller(async (request, response) => {
  const access = getWorkspaceAccess(request)
  await deleteWorkspace(access.workspaceId, access.ownerId)
  await revokeWorkspaceAccessForAll(access.workspaceId)
  response.status(204).end()
})

export const listWorkspaceMembersController: RequestHandler = controller(
  async (request, response) => {
    const access = getWorkspaceAccess(request)
    const members = await listWorkspaceMembers(access.workspaceId, access.ownerId)
    const visibleMembers =
      access.role === 'Viewer'
        ? members.map(({ id, userId, email, displayName, joinedAt }) => ({
            id,
            userId,
            email,
            displayName,
            joinedAt,
          }))
        : members
    response.status(200).json({ members: visibleMembers })
  },
)

export const listWorkspaceInvitationsController: RequestHandler = controller(
  async (request, response) => {
    const access = getWorkspaceAccess(request)
    const invitations = await listWorkspaceInvitations(access.workspaceId)
    response.status(200).json({ invitations })
  },
)

export function createWorkspaceInvitationController(
  sendEmail: WorkspaceInvitationMailer,
): RequestHandler {
  return controller(async (request, response) => {
    const input = parseBody(inviteWorkspaceMemberSchema, request, response)
    if (!input) return

    const actor = getActor(request)
    const access = getWorkspaceAccess(request)
    const invitation = await createWorkspaceInvitation(
      {
        workspaceId: access.workspaceId,
        ownerId: access.ownerId,
        inviterId: actor.id,
        inviterName: actor.displayName,
        inviterRole: access.role,
        email: input.email,
        role: input.role,
      },
      sendEmail,
    )
    let invitationNotifications: Array<{
      recipientId: string
      type: 'workspace.invitation'
      message: string
      relatedEntityId: string
    }> = []
    try {
      const [recipient, workspace] = await Promise.all([
        User.findOne({ email: invitation.email }).select('_id').lean(),
        Workspace.findById(access.workspaceId).select('name').lean(),
      ])
      if (recipient && workspace) {
        invitationNotifications = [
          {
            recipientId: recipient._id.toString(),
            type: 'workspace.invitation',
            message: `${actor.displayName} invited you to join “${workspace.name}”.`,
            relatedEntityId: invitation.id,
          },
        ]
      }
    } catch (error) {
      console.error(
        `Could not prepare invitation notification (${error instanceof Error ? error.name : 'unknown error'}).`,
      )
    }
    await publishCollaborationActivity({
      eventKey: `workspace:member-invited:${invitation.id}`,
      workspaceId: access.workspaceId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'workspace.member_invited',
      targetType: 'member',
      targetId: invitation.id,
      details: 'invited a new workspace member',
      notifications: invitationNotifications,
    })
    response.status(201).json({ invitation })
  })
}

export const revokeWorkspaceInvitationController: RequestHandler = controller(
  async (request, response) => {
    const access = getWorkspaceAccess(request)
    await revokeWorkspaceInvitation(
      access.workspaceId,
      getObjectIdParam(request, 'invitationId'),
      access.role,
    )
    response.status(204).end()
  },
)

export const changeWorkspaceMemberRoleController: RequestHandler = controller(
  async (request, response) => {
    const input = parseBody(changeWorkspaceMemberRoleSchema, request, response)
    if (!input) return

    const access = getWorkspaceAccess(request)
    const member = await changeWorkspaceMemberRole(
      access.workspaceId,
      access.ownerId,
      getObjectIdParam(request, 'memberId'),
      access.role,
      input.role,
    )
    if (member.userId) {
      await notifyWorkspaceRoleChanged(access.workspaceId, member.userId, member.role)
    }
    const actor = getActor(request)
    await publishCollaborationActivity({
      eventKey: `workspace:role-changed:${member.id}:${member.updatedAt}`,
      workspaceId: access.workspaceId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'workspace.role_changed',
      targetType: 'member',
      targetId: member.id,
      details: `changed a member’s role to ${member.role}`,
      notifications: member.userId
        ? [
            {
              recipientId: member.userId,
              type: 'workspace.role_changed',
              message: `${actor.displayName} changed your workspace role to ${member.role}.`,
              relatedEntityId: member.id,
            },
          ]
        : [],
    })
    response.status(200).json({ member: { id: member.id, role: member.role } })
  },
)

export const removeWorkspaceMemberController: RequestHandler = controller(
  async (request, response) => {
    const access = getWorkspaceAccess(request)
    const actor = getActor(request)
    const memberId = getObjectIdParam(request, 'memberId')
    const result = await removeWorkspaceMember(
      access.workspaceId,
      access.ownerId,
      memberId,
      access.role,
    )
    await publishCollaborationActivity({
      eventKey: `workspace:member-removed:${memberId}`,
      workspaceId: access.workspaceId,
      actorId: actor.id,
      actorName: actor.displayName,
      action: 'workspace.member_removed',
      targetType: 'member',
      targetId: memberId,
      details: 'removed a workspace member',
    })
    if (result.userId) {
      await revokeWorkspaceAccess(access.workspaceId, result.userId)
    }
    await Promise.all(
      result.unassignedCards.map((card) =>
        publishCollaborationActivity({
          eventKey: `card:unassigned:${card.cardId}:v${card.version}`,
          workspaceId: access.workspaceId,
          boardId: card.boardId,
          actorId: actor.id,
          actorName: actor.displayName,
          action: 'card.unassigned',
          targetType: 'card',
          targetId: card.cardId,
          details: `unassigned “${card.title}” because its member was removed`,
        }),
      ),
    )
    response.status(204).end()
  },
)

function parseInvitationToken(request: Request, response: Response): string | undefined {
  const input = parseBody(invitationTokenSchema, request, response)
  return input?.token
}

export const previewInvitationController: RequestHandler = controller(async (request, response) => {
  const token = parseInvitationToken(request, response)
  if (!token) return

  const actor = getActor(request)
  const invitation = await previewWorkspaceInvitation(token, actor.email)
  response.status(200).json({ invitation })
})

export const acceptInvitationController: RequestHandler = controller(async (request, response) => {
  const token = parseInvitationToken(request, response)
  if (!token) return

  const actor = getActor(request)
  const membership = await acceptWorkspaceInvitation(token, actor)
  response.status(200).json({ membership })
})

export const rejectInvitationController: RequestHandler = controller(async (request, response) => {
  const token = parseInvitationToken(request, response)
  if (!token) return

  const actor = getActor(request)
  await rejectWorkspaceInvitation(token, actor.email)
  response.status(204).end()
})
