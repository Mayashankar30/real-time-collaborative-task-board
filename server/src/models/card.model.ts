import { model, models, Schema } from 'mongoose'

const cardSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    listId: {
      type: Schema.Types.ObjectId,
      ref: 'List',
      required: true,
    },
    assigneeId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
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

cardSchema.index({ listId: 1, position: 1 }, { name: 'cards_list_position' })
cardSchema.index({ assigneeId: 1 }, { sparse: true, name: 'cards_assignee' })

export const Card = models.Card ?? model('Card', cardSchema)
