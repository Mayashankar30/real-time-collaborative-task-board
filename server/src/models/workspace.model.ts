import mongoose from 'mongoose'

const workspaceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    nextBoardPosition: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { timestamps: true, strict: 'throw' },
)

workspaceSchema.index({ ownerId: 1, createdAt: -1 }, { name: 'workspaces_owner_created' })
workspaceSchema.index({ name: 'text', description: 'text' }, { name: 'workspaces_text_search' })

export const Workspace = mongoose.models.Workspace ?? mongoose.model('Workspace', workspaceSchema)
