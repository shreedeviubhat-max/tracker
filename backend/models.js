const mongoose = require('mongoose');

// User Schema
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true },
  password_hash: { type: String, required: true },
  photo_path: { type: String, default: '' },
  email_verified: { type: Boolean, default: true }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

// File Schema
const fileSchema = new mongoose.Schema({
  user_id: { type: String, required: true, index: true },
  original_filename: { type: String, required: true },
  storage_path: { type: String, required: true },
  mime_type: { type: String, default: 'application/octet-stream' },
  file_size: { type: Number, default: 0 },
  user_description: { type: String, default: '' },
  extracted_text: { type: String, default: '' },
  tags: { type: [String], default: [] },
  embedding: { type: [Number], default: [] }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }
});

fileSchema.index({ user_id: 1, created_at: -1 });

const User = mongoose.model('User', userSchema);
const File = mongoose.model('File', fileSchema);

module.exports = {
  User,
  File
};
