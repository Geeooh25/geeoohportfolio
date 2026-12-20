let mongoose;
try {
  mongoose = require('mongoose');
} catch (_) {
  mongoose = null;
}

if (!mongoose) {
  module.exports = null;
} else {
  const contactSchema = new mongoose.Schema({
    guestId: {
      type: String,
      unique: true,
      sparse: true,
      index: true
    },
    guestTokenHash: {
      type: String,
      select: false
    },
    name: {
      type: String,
      trim: true,
      default: 'Website Visitor'
    },
    email: {
      type: String,
      trim: true,
      lowercase: true
    },
    phone: {
      type: String,
      trim: true
    },
    whatsappPhone: {
      type: String,
      unique: true,
      sparse: true,
      trim: true
    },
    telegramChatId: {
      type: String,
      sparse: true,
      trim: true
    },
    channel: {
      type: String,
      enum: ['website', 'whatsapp', 'telegram', 'email'],
      default: 'website'
    },
    verifiedChannels: {
      whatsapp: { type: Boolean, default: false },
      email: { type: Boolean, default: false }
    },
    metadata: {
      userAgent: String,
      firstPageUrl: String,
      lastPageUrl: String
    },
    lastSeenAt: {
      type: Date,
      default: Date.now
    }
  }, {
    timestamps: true
  });

  module.exports = mongoose.models.Contact || mongoose.model('Contact', contactSchema);
}
