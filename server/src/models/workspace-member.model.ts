import mongoose from 'mongoose'
import { workspaceMemberRoles } from '../workspaces/workspace.types.js'

const workspaceMemberSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    role: {
      type: String,
      enum: workspaceMemberRoles,
      required: true,
    },
    status: {
      type: String,
      enum: ['invited', 'active'],
      required: true,
      default: 'invited',
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    tokenHash: {
      type: String,
      select: false,
    },
    expiresAt: Date,
    acceptedAt: Date,
  },
  { timestamps: true, strict: 'throw' },
)

workspaceMemberSchema.index(
  { workspaceId: 1, email: 1 },
  { unique: true, name: 'workspace_members_workspace_email_unique' },
)
workspaceMemberSchema.index(
  { workspaceId: 1, userId: 1 },
  {
    unique: true,
    name: 'workspace_members_workspace_user_unique',
    partialFilterExpression: { status: 'active', userId: { $exists: true } },
  },
)
workspaceMemberSchema.index(
  { userId: 1, status: 1, workspaceId: 1 },
  { name: 'workspace_members_user_status_workspace' },
)
workspaceMemberSchema.index(
  { workspaceId: 1, status: 1, createdAt: 1 },
  { name: 'workspace_members_workspace_status_created' },
)
workspaceMemberSchema.index(
  { tokenHash: 1 },
  { unique: true, sparse: true, name: 'workspace_members_token_hash_unique' },
)
workspaceMemberSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    name: 'workspace_members_invitation_expiry',
    partialFilterExpression: { status: 'invited' },
  },
)

export const WorkspaceMember =
  mongoose.models.WorkspaceMember ?? mongoose.model('WorkspaceMember', workspaceMemberSchema)
