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
  },
  { timestamps: true, strict: 'throw' },
)

cardSchema.index({ listId: 1, position: 1 }, { name: 'cards_list_position' })
cardSchema.index({ assigneeId: 1 }, { sparse: true, name: 'cards_assignee' })

export const Card = mongoose.models.Card ?? mongoose.model('Card', cardSchema)
