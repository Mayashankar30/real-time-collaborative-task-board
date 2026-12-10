import { model, models, Schema } from 'mongoose'

const userSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
  },
  { timestamps: true, strict: 'throw' },
)

userSchema.index({ email: 1 }, { unique: true, name: 'users_email_unique' })

export const User = models.User ?? model('User', userSchema)
