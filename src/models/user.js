const mongoose = require('mongoose');
const { Schema } = mongoose;

const UserSchema = new Schema(
  {
    firstName: {
      type: String,
      required: true,
      minLength: 3,
      maxLength: 30,
    },
    lastName: {
      type: String,
      required: false,
      trim: true,
      maxLength: 30,
      default: '',
    },
    emailId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      immutable: true,
    },
    age: {
      type: Number,
      min: 6,
      max: 80,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
    },
    problemSolved: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'problem',
        },
      ],
    },
    password: {
      type: String,
      required: false,
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
    },
    githubId: {
      type: String,
      unique: true,
      sparse: true,
    },
    authProviders: {
      type: [String],
      enum: ['local', 'google', 'github'],
      default: ['local'],
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    avatarPublicId: {
      type: String,
      default: '',
    },
    bio: {
      type: String,
      trim: true,
      maxLength: 160,
      default: '',
    },
    githubUrl: {
      type: String,
      trim: true,
      default: '',
    },
    linkedinUrl: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true },
);

// UserSchema.post('findOneAndDelete', async (doc) => {
//   if (!doc) return;
//   await mongoose.model('submission').deleteMany({ userId: doc._id });
// });

const User = mongoose.model('user', UserSchema);
module.exports = User;
