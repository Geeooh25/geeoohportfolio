let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const teamConversationSchema = new mongoose.Schema(
    {
      _id: { type: String, required: true },
      type: {
        type: String,
        enum: ['direct', 'group', 'shared', 'announcement'],
        required: true,
        index: true
      },
      name: { type: String, trim: true, default: '' },
      description: { type: String, trim: true, default: '' },
      isPrivate: { type: Boolean, default: true },
      participantEmails: { type: [String], default: [], index: true },
      createdByEmail: { type: String, trim: true, lowercase: true },
      createdByName: { type: String, trim: true },
      lastMessageText: { type: String, default: '' },
      lastMessageSenderName: { type: String, default: '' },
      lastMessageSenderEmail: { type: String, default: '' },
      lastMessageAt: { type: Date, default: Date.now, index: true }
    },
    { timestamps: true }
  );

  teamConversationSchema.index({ type: 1, participantEmails: 1 });
  module.exports = mongoose.models.TeamConversation || mongoose.model('TeamConversation', teamConversationSchema);
}
