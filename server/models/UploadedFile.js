let mongoose = null;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const uploadedFileSchema = new mongoose.Schema(
    {
      filename: { type: String, required: true, unique: true, index: true, trim: true },
      scope: {
        type: String,
        enum: ['public', 'team', 'media'],
        default: 'public',
        index: true
      },
      mimeType: { type: String, default: 'application/octet-stream', trim: true },
      originalName: { type: String, default: '', trim: true },
      size: { type: Number, default: 0 },
      data: { type: Buffer, required: true },
      cloudinaryUrl: { type: String, default: '', trim: true },
      cloudinaryPublicId: { type: String, default: '', trim: true },
      uploaderEmail: { type: String, default: '', trim: true, lowercase: true }
    },
    {
      timestamps: true,
      collection: 'uploaded_files'
    }
  );

  uploadedFileSchema.index({ scope: 1, filename: 1 });

  module.exports =
    mongoose.models.UploadedFile ||
    mongoose.model('UploadedFile', uploadedFileSchema);
}
