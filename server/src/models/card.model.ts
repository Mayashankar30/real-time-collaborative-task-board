import mongoose from 'mongoose'

const cardSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      maxlength: 5000,
    },
    listId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'List',
      required: true,
    },
    assigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    priority: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Urgent'],
      default: 'Medium',
      required: true,
    },
    labels: {
      type: [
        {
          type: String,
          trim: true,
          maxlength: 32,
        },
      ],
      default: [],
      validate: {
        validator: (labels: string[]) =>
          labels.length <= 20 && new Set(labels).size === labels.length,
        message: 'A card can have at most 20 unique labels.',
      },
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
    version: {
      type: Number,
      required: true,
      min: 1,
      default: 1,
    },
    clientMutationId: {
      type: String,
      maxlength: 100,
    },
  },
  { timestamps: true, strict: 'throw' },
)

cardSchema.index({ listId: 1, position: 1 }, { name: 'cards_list_position' })
cardSchema.index(
  { title: 'text', description: 'text', labels: 'text' },
  { name: 'cards_text_search' },
)
cardSchema.index({ assigneeId: 1 }, { sparse: true, name: 'cards_assignee' })
cardSchema.index(
  { createdBy: 1, clientMutationId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMutationId: { $type: 'string' } },
    name: 'cards_client_mutation',
  },
)

export const Card = mongoose.models.Card ?? mongoose.model('Card', cardSchema)
