import { model, models, Schema } from 'mongoose'

const workspaceSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true, strict: 'throw' },
)

workspaceSchema.index({ ownerId: 1, createdAt: -1 }, { name: 'workspaces_owner_created' })

export const Workspace = models.Workspace ?? model('Workspace', workspaceSchema)
