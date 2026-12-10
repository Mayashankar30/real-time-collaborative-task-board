import { model, models, Schema } from 'mongoose'

const listSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    boardId: {
      type: Schema.Types.ObjectId,
      ref: 'Board',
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

listSchema.index({ boardId: 1, position: 1 }, { name: 'lists_board_position' })

export const List = models.List ?? model('List', listSchema)
