import mongoose from 'mongoose'

const boardSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    position: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    nextListPosition: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { timestamps: true, strict: 'throw' },
)

boardSchema.index({ workspaceId: 1, position: 1 }, { name: 'boards_workspace_position' })
boardSchema.index({ name: 'text', description: 'text' }, { name: 'boards_text_search' })

export const Board = mongoose.models.Board ?? mongoose.model('Board', boardSchema)
