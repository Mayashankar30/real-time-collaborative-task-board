import mongoose from 'mongoose'

const listSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    boardId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Board',
      required: true,
    },
    position: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    nextCardPosition: {
      type: Number,
      min: 0,
      default: 0,
    },
  },
  { timestamps: true, strict: 'throw' },
)

listSchema.index({ boardId: 1, position: 1 }, { name: 'lists_board_position' })
listSchema.index({ name: 'text' }, { name: 'lists_text_search' })

export const List = mongoose.models.List ?? mongoose.model('List', listSchema)
