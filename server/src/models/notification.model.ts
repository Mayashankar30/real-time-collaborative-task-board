import mongoose from 'mongoose'

const notificationSchema = new mongoose.Schema(
  {
    eventKey: { type: String, required: true, maxlength: 200 },
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      default: null,
    },
    type: {
      type: String,
      enum: ['card.assigned', 'card.updated', 'workspace.invitation', 'workspace.role_changed'],
      required: true,
    },
    message: { type: String, required: true, maxlength: 300 },
    relatedEntityId: { type: mongoose.Schema.Types.ObjectId, default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' },
)

notificationSchema.index(
  { recipientId: 1, eventKey: 1 },
  { unique: true, name: 'notifications_recipient_event_unique' },
)
notificationSchema.index(
  { recipientId: 1, readAt: 1, createdAt: -1, _id: -1 },
  { name: 'notifications_recipient_unread_created' },
)

export const Notification =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema)
