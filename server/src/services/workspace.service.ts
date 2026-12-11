import { createHash, randomBytes } from 'node:crypto'
import mongoose, { type Types } from 'mongoose'
import { env } from '../config/env.js'
import { ApiError } from '../errors/api-error.js'
import { withMongoTransaction } from '../database/mongo.connection.js'
import { Board } from '../models/board.model.js'
import { Card } from '../models/card.model.js'
import { List } from '../models/list.model.js'
import { User } from '../models/user.model.js'
import { WorkspaceMember } from '../models/workspace-member.model.js'
import { Workspace } from '../models/workspace.model.js'
import { canAssignMemberRole, canManageMember } from '../workspaces/workspace.permissions.js'
import type {
  WorkspaceInvitationMailer,
  WorkspaceMemberRole,
  WorkspaceRole,
} from '../workspaces/workspace.types.js'

const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000

interface WorkspaceRecord {
  _id: Types.ObjectId
  name: string
  description?: string
  ownerId: Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

interface MembershipRecord {
  _id: Types.ObjectId
  workspaceId: Types.ObjectId
  userId?: Types.ObjectId
  email: string
  role: WorkspaceMemberRole
  status: 'invited' | 'active'
  invitedBy: Types.ObjectId
  expiresAt?: Date
  createdAt: Date
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000
}

function workspaceSummary(workspace: WorkspaceRecord, role: WorkspaceRole) {
  return {
    id: workspace._id.toString(),
    name: workspace.name,
    description: workspace.description ?? '',
    ownerId: workspace.ownerId.toString(),
    role,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  }
}

function membershipSummary(
  member: Pick<MembershipRecord, '_id' | 'email' | 'role' | 'expiresAt' | 'createdAt'>,
) {
  return {
    id: member._id.toString(),
    email: member.email,
    role: member.role,
    expiresAt: member.expiresAt ?? null,
    createdAt: member.createdAt,
  }
}

export async function createWorkspace(
  userId: string,
  input: { name: string; description: string },
) {
  const workspace = await Workspace.create({
    name: input.name,
    description: input.description,
    ownerId: userId,
  })

  return workspaceSummary(workspace, 'Owner')
}

export async function listUserWorkspaces(userId: string) {
  const [ownedWorkspaces, memberships] = await Promise.all([
    Workspace.find({ ownerId: userId }).sort({ createdAt: -1 }).lean(),
    WorkspaceMember.find({ userId, status: 'active' }).select('workspaceId role').lean(),
  ])
  const rolesByWorkspaceId = new Map(
    memberships.map((membership) => [membership.workspaceId.toString(), membership.role]),
  )
  const memberWorkspaceIds = memberships.map((membership) => membership.workspaceId)
  const memberWorkspaces = memberWorkspaceIds.length
    ? await Workspace.find({ _id: { $in: memberWorkspaceIds }, ownerId: { $ne: userId } })
        .sort({ createdAt: -1 })
        .lean()
    : []

  const workspaces = [
    ...ownedWorkspaces.map((workspace) => workspaceSummary(workspace, 'Owner')),
    ...memberWorkspaces.map((workspace) => {
      const role = rolesByWorkspaceId.get(workspace._id.toString())
      if (!role) {
        throw new ApiError(500, 'Workspace membership data is inconsistent.')
      }
      return workspaceSummary(workspace, role)
    }),
  ]

  return workspaces.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
}

export async function getWorkspace(workspaceId: string, role: WorkspaceRole) {
  const workspace = await Workspace.findById(workspaceId).lean()

  if (!workspace) {
    throw new ApiError(404, 'Workspace not found.')
  }

  return workspaceSummary(workspace, role)
}

export async function updateWorkspace(
  workspaceId: string,
  role: WorkspaceRole,
  input: { name?: string; description?: string },
) {
  const workspace = await Workspace.findByIdAndUpdate(
    workspaceId,
    { $set: input },
    { returnDocument: 'after', runValidators: true },
  ).lean()

  if (!workspace) {
    throw new ApiError(404, 'Workspace not found.')
  }

  return workspaceSummary(workspace, role)
}

export async function deleteWorkspace(workspaceId: string, ownerId: string): Promise<void> {
  await withMongoTransaction(async (session) => {
    const workspace = await Workspace.findOne({
      _id: workspaceId,
      ownerId,
    }).session(session)

    if (!workspace) {
      throw new ApiError(404, 'Workspace not found.')
    }

    const boards = await Board.find({ workspaceId }).select('_id').session(session).lean()
    const boardIds = boards.map((board) => board._id)
    const lists = boardIds.length
      ? await List.find({ boardId: { $in: boardIds } })
          .select('_id')
          .session(session)
          .lean()
      : []
    const listIds = lists.map((list) => list._id)
    if (listIds.length) {
      await Card.deleteMany({ listId: { $in: listIds } }, { session })
    }
    if (boardIds.length) {
      await List.deleteMany({ boardId: { $in: boardIds } }, { session })
      await Board.deleteMany({ workspaceId }, { session })
    }
    await WorkspaceMember.deleteMany({ workspaceId }, { session })
    await Workspace.deleteOne({ _id: workspaceId, ownerId }, { session })
  })
}

export async function listWorkspaceMembers(workspaceId: string, ownerId: string) {
  const members = await WorkspaceMember.find({ workspaceId, status: 'active' })
    .select('userId email role createdAt')
    .sort({ createdAt: 1 })
    .lean()
  const userIds = [
    new mongoose.Types.ObjectId(ownerId),
    ...members.flatMap((member) => (member.userId ? [member.userId] : [])),
  ]
  const users = await User.find({ _id: { $in: userIds } })
    .select('email displayName')
    .lean()
  const usersById = new Map(users.map((user) => [user._id.toString(), user]))
  const owner = usersById.get(ownerId)

  if (!owner) {
    throw new ApiError(500, 'Workspace owner account could not be loaded.')
  }

  return [
    {
      id: ownerId,
      userId: ownerId,
      email: owner.email,
      displayName: owner.displayName,
      role: 'Owner' as const,
      joinedAt: null,
    },
    ...members.map((member) => {
      const userId = member.userId?.toString()
      const user = userId ? usersById.get(userId) : undefined

      if (!user || !userId) {
        throw new ApiError(500, 'Workspace member account could not be loaded.')
      }

      return {
        id: member._id.toString(),
        userId,
        email: user.email,
        displayName: user.displayName,
        role: member.role,
        joinedAt: member.createdAt,
      }
    }),
  ]
}

export async function listWorkspaceInvitations(workspaceId: string) {
  const invitations = await WorkspaceMember.find({ workspaceId, status: 'invited' })
    .select('email role expiresAt createdAt')
    .sort({ createdAt: -1 })
    .lean()

  return invitations.map(membershipSummary)
}

export async function createWorkspaceInvitation(
  input: {
    workspaceId: string
    ownerId: string
    inviterId: string
    inviterName: string
    inviterRole: WorkspaceRole
    email: string
    role: WorkspaceMemberRole
  },
  sendEmail: WorkspaceInvitationMailer,
) {
  if (input.role === 'Admin' && input.inviterRole !== 'Owner') {
    throw new ApiError(403, 'Only the workspace Owner can invite an Admin.')
  }

  const [workspace, owner] = await Promise.all([
    Workspace.findById(input.workspaceId).select('name').lean(),
    User.findById(input.ownerId).select('email').lean(),
  ])

  if (!workspace || !owner) {
    throw new ApiError(404, 'Workspace not found.')
  }

  if (owner.email === input.email) {
    throw new ApiError(409, 'The workspace Owner is already a member.')
  }

  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + invitationLifetimeMs)
  let invitation

  try {
    invitation = await WorkspaceMember.create({
      workspaceId: input.workspaceId,
      email: input.email,
      role: input.role,
      status: 'invited',
      invitedBy: input.inviterId,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt,
    })
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ApiError(
        409,
        'This email is already a workspace member or has a pending invitation.',
      )
    }
    throw error
  }

  const invitationUrl = new URL('/invitations/accept', env.FRONTEND_URL)
  invitationUrl.hash = `token=${token}`

  try {
    await sendEmail({
      email: input.email,
      inviterName: input.inviterName,
      workspaceName: workspace.name,
      role: input.role,
      invitationUrl: invitationUrl.toString(),
      expiresAt,
    })
  } catch (error) {
    try {
      await invitation.deleteOne()
    } catch {
      console.error('Failed to remove a workspace invitation after email delivery failed.')
      throw new ApiError(500, 'The invitation could not be delivered or rolled back.')
    }
    throw error
  }

  return membershipSummary(invitation)
}

export async function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: string,
  actorRole: WorkspaceRole,
) {
  const invitation = await WorkspaceMember.findOne({
    _id: invitationId,
    workspaceId,
    status: 'invited',
  })

  if (!invitation) {
    throw new ApiError(404, 'Invitation not found.')
  }

  if (!canManageMember(actorRole, invitation.role)) {
    throw new ApiError(403, 'You do not have permission to revoke this invitation.')
  }

  await invitation.deleteOne()
}

async function findValidInvitation(token: string) {
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const invitation = await WorkspaceMember.findOne({
    tokenHash,
    status: 'invited',
  }).lean()

  if (!invitation) {
    throw new ApiError(
      404,
      'This invitation is invalid, expired, revoked, or has already been accepted. Ask the workspace owner for a new invitation.',
    )
  }

  if (!invitation.expiresAt || invitation.expiresAt <= new Date()) {
    throw new ApiError(
      404,
      'This invitation has expired. Ask the workspace owner for a new invitation.',
    )
  }

  const workspace = await Workspace.findById(invitation.workspaceId).select('name').lean()

  if (!workspace) {
    throw new ApiError(
      404,
      'This invitation is no longer available. Ask the workspace owner for a new invitation.',
    )
  }

  return { invitation, workspace }
}

function ensureInvitationEmail(invitedEmail: string, authenticatedEmail: string): void {
  if (invitedEmail !== authenticatedEmail.toLowerCase()) {
    throw new ApiError(403, 'This invitation was sent to a different email address.')
  }
}

export async function previewWorkspaceInvitation(token: string, authenticatedEmail: string) {
  const { invitation, workspace } = await findValidInvitation(token)
  ensureInvitationEmail(invitation.email, authenticatedEmail)

  return {
    workspace: { id: workspace._id.toString(), name: workspace.name },
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
  }
}

export async function acceptWorkspaceInvitation(
  token: string,
  authenticatedUser: {
    id: string
    email: string
  },
) {
  const { invitation } = await findValidInvitation(token)
  ensureInvitationEmail(invitation.email, authenticatedUser.email)

  try {
    const membership = await WorkspaceMember.findOneAndUpdate(
      {
        _id: invitation._id,
        status: 'invited',
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          userId: authenticatedUser.id,
          status: 'active',
          acceptedAt: new Date(),
        },
        $unset: { tokenHash: 1, expiresAt: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    ).lean()

    if (!membership) {
      throw new ApiError(
        409,
        'This invitation was already accepted or is no longer available. Ask the workspace owner for a new invitation.',
      )
    }

    return {
      workspaceId: membership.workspaceId.toString(),
      role: membership.role,
    }
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ApiError(409, 'You are already a member of this workspace.')
    }
    throw error
  }
}

export async function rejectWorkspaceInvitation(token: string, authenticatedEmail: string) {
  const { invitation } = await findValidInvitation(token)
  ensureInvitationEmail(invitation.email, authenticatedEmail)

  const result = await WorkspaceMember.deleteOne({
    _id: invitation._id,
    status: 'invited',
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: { $gt: new Date() },
  })

  if (!result.deletedCount) {
    throw new ApiError(
      409,
      'This invitation was already accepted or is no longer available. Ask the workspace owner for a new invitation.',
    )
  }
}

export async function changeWorkspaceMemberRole(
  workspaceId: string,
  ownerId: string,
  memberId: string,
  actorRole: WorkspaceRole,
  newRole: WorkspaceMemberRole,
) {
  if (memberId === ownerId) {
    throw new ApiError(403, 'The workspace Owner cannot be demoted.')
  }

  const member = await WorkspaceMember.findOne({
    _id: memberId,
    workspaceId,
    status: 'active',
  })

  if (!member) {
    throw new ApiError(404, 'Workspace member not found.')
  }

  if (!canAssignMemberRole(actorRole, member.role, newRole)) {
    throw new ApiError(403, 'You do not have permission to assign this role.')
  }

  member.role = newRole
  await member.save()
  return {
    id: member._id.toString(),
    role: member.role,
    userId: member.userId?.toString() ?? null,
    updatedAt: member.updatedAt.toISOString(),
  }
}

export async function removeWorkspaceMember(
  workspaceId: string,
  ownerId: string,
  memberId: string,
  actorRole: WorkspaceRole,
): Promise<{
  userId: string | null
  unassignedCards: Array<{ cardId: string; boardId: string; title: string; version: number }>
}> {
  if (memberId === ownerId) {
    throw new ApiError(403, 'The workspace Owner cannot be removed.')
  }

  return withMongoTransaction(async (session) => {
    const member = await WorkspaceMember.findOne({
      _id: memberId,
      workspaceId,
      status: 'active',
    }).session(session)

    if (!member) {
      throw new ApiError(404, 'Workspace member not found.')
    }

    if (!canManageMember(actorRole, member.role)) {
      throw new ApiError(403, 'You do not have permission to remove this member.')
    }

    let unassignedCards: Array<{
      cardId: string
      boardId: string
      title: string
      version: number
    }> = []
    if (member.userId) {
      const boards = await Board.find({ workspaceId }).select('_id').session(session).lean()
      const boardIds = boards.map((board) => board._id)
      const lists = boardIds.length
        ? await List.find({ boardId: { $in: boardIds } })
            .select('_id boardId')
            .session(session)
            .lean()
        : []
      const listIds = lists.map((list) => list._id)
      if (listIds.length) {
        const assignedCards = await Card.find({
          listId: { $in: listIds },
          assigneeId: member.userId,
        })
          .select('_id title listId version')
          .session(session)
          .lean()
        if (assignedCards.length) {
          const now = new Date()
          const result = await Card.bulkWrite(
            assignedCards.map((card) => {
              const version = card.version ?? 1
              return {
                updateOne: {
                  filter: {
                    _id: card._id,
                    assigneeId: member.userId,
                    ...(version === 1
                      ? { $or: [{ version: 1 }, { version: { $exists: false } }] }
                      : { version }),
                  },
                  update: {
                    $set: {
                      assigneeId: null,
                      version: version + 1,
                      updatedAt: now,
                    },
                  },
                },
              }
            }),
            { session },
          )
          if (result.matchedCount !== assignedCards.length) {
            throw new ApiError(409, 'Card assignments changed while removing this member.')
          }
          const boardIdByListId = new Map(
            lists.map((list) => [list._id.toString(), list.boardId.toString()]),
          )
          unassignedCards = assignedCards.flatMap((card) => {
            const boardId = boardIdByListId.get(card.listId.toString())
            return boardId
              ? [
                  {
                    cardId: card._id.toString(),
                    boardId,
                    title: card.title,
                    version: (card.version ?? 1) + 1,
                  },
                ]
              : []
          })
        }
      }
    }

    const userId = member.userId?.toString() ?? null
    await member.deleteOne({ session })
    return { userId, unassignedCards }
  })
}
