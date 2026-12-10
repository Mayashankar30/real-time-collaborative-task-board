import mongoose from 'mongoose'

const workspaceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true, strict: 'throw' },
)

workspaceSchema.index({ ownerId: 1, createdAt: -1 }, { name: 'workspaces_owner_created' })

export const Workspace = mongoose.models.Workspace ?? mongoose.model('Workspace', workspaceSchema)
