import { model, models, Schema } from 'mongoose'

const boardSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    position: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
  },
  { timestamps: true, strict: 'throw' },
)

boardSchema.index({ workspaceId: 1, position: 1 }, { name: 'boards_workspace_position' })

export const Board = models.Board ?? model('Board', boardSchema)
