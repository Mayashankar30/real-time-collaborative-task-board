import mongoose from 'mongoose'

const activityActions = [
  'board.created',
  'board.updated',
  'board.deleted',
  'list.created',
  'list.updated',
  'list.reordered',
  'list.deleted',
  'card.created',
  'card.updated',
  'card.moved',
  'card.deleted',
  'card.assigned',
  'card.unassigned',
  'workspace.member_invited',
  'workspace.member_removed',
  'workspace.role_changed',
] as const

const activitySchema = new mongoose.Schema(
  {
    eventKey: { type: String, required: true, maxlength: 200, unique: true },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    boardId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Board',
      default: null,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    actorName: { type: String, required: true, maxlength: 100 },
    action: { type: String, enum: activityActions, required: true },
    targetType: {
      type: String,
      enum: ['workspace', 'board', 'list', 'card', 'member'],
      required: true,
    },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    details: { type: String, required: true, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' },
)

activitySchema.index(
  { workspaceId: 1, createdAt: -1, _id: -1 },
  { name: 'activities_workspace_created' },
)
activitySchema.index(
  { workspaceId: 1, boardId: 1, createdAt: -1, _id: -1 },
  { name: 'activities_workspace_board_created' },
)

export const Activity = mongoose.models.Activity ?? mongoose.model('Activity', activitySchema)
