import mongoose from 'mongoose'

const userSchema = new mongoose.Schema(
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
    credentialType: {
      type: String,
      enum: ['pin', 'legacy'],
      select: false,
    },
    loginFailedAttempts: {
      type: Number,
      select: false,
    },
    loginLockedUntil: {
      type: Date,
      select: false,
    },
  },
  { timestamps: true, strict: 'throw' },
)

userSchema.index({ email: 1 }, { unique: true, name: 'users_email_unique' })

export const User = mongoose.models.User ?? mongoose.model('User', userSchema)
