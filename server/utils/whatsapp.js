const crypto = require('crypto');

const GRAPH_VERSION = process.env.WHATSAPP_API_VERSION || 'v22.0';

function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d]/g, '');
}

function isWhatsAppConfigured() {
  return Boolean(
    process.env.WHATSAPP_CLOUD_TOKEN &&
      process.env.WHATSAPP_PHONE_NUMBER_ID &&
      process.env.WHATSAPP_ADMIN_NUMBER
  );
}

function verifyWhatsAppWebhookSignature(rawBody, signatureHeader) {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret || !signatureHeader || !rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(String(signatureHeader), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function postWhatsAppGraph(payload) {
  const token = process.env.WHATSAPP_CLOUD_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    return { ok: false, skipped: true, error: 'WhatsApp Cloud API credentials not configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await res.json();
    if (!res.ok) {
      const code = data?.error?.code;
      return {
        ok: false,
        code,
        windowExpired: code === 131047 || code === 131026 || code === 470,
        error: data?.error?.message || `WhatsApp HTTP ${res.status}`
      };
    }
    return {
      ok: true,
      providerMessageId: data?.messages?.[0]?.id ? String(data.messages[0].id) : undefined,
      data
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function sendWhatsAppText(toNumber, bodyText, options = {}) {
  const normalized = normalizePhone(toNumber);
  if (!normalized) {
    return { ok: false, skipped: true, error: 'Recipient WhatsApp number missing' };
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalized,
    type: 'text',
    text: {
      preview_url: false,
      body: String(bodyText || '').slice(0, 3900)
    }
  };
  if (options.replyToMessageId) {
    payload.context = { message_id: String(options.replyToMessageId) };
  }

  const res = await postWhatsAppGraph(payload);
  if (!res.ok && res.windowExpired && process.env.WHATSAPP_ALERT_TEMPLATE) {
    const tplRes = await postWhatsAppGraph({
      messaging_product: 'whatsapp',
      to: normalized,
      type: 'template',
      template: {
        name: process.env.WHATSAPP_ALERT_TEMPLATE,
        language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: String(bodyText || '').slice(0, 900) }]
          }
        ]
      }
    });
    return { ...tplRes, recipient: normalized, usedTemplate: true };
  }

  return { ...res, recipient: normalized };
}

async function sendWhatsAppInteractiveButtons(toNumber, bodyText, buttons = [], options = {}) {
  const normalized = normalizePhone(toNumber);
  if (!normalized) {
    return { ok: false, skipped: true, error: 'Recipient WhatsApp number missing' };
  }

  const cleanButtons = (Array.isArray(buttons) ? buttons : [])
    .filter((b) => b && b.id && b.title)
    .slice(0, 3)
    .map((b) => ({
      type: 'reply',
      reply: {
        id: String(b.id).slice(0, 256),
        title: String(b.title).slice(0, 20)
      }
    }));

  if (!cleanButtons.length) {
    return sendWhatsAppText(normalized, bodyText, options);
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalized,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: String(bodyText || '').slice(0, 1024) },
      action: { buttons: cleanButtons }
    }
  };
  if (options.replyToMessageId) {
    payload.context = { message_id: String(options.replyToMessageId) };
  }

  const res = await postWhatsAppGraph(payload);
  if (!res.ok) {
    // Fallback cleanly to plain text (which itself falls back to template if 24h window expired)
    return sendWhatsAppText(normalized, bodyText, options);
  }
  return { ...res, recipient: normalized };
}

async function sendWhatsAppHandoverAlert({
  conversationId,
  shortRef,
  visitorName,
  visitorContact,
  consentMode,
  shareableContext
}) {
  const adminNumber = process.env.WHATSAPP_ADMIN_NUMBER;
  if (!isWhatsAppConfigured() || !adminNumber) {
    return { ok: false, skipped: true, error: 'WhatsApp Cloud API not configured' };
  }

  const contactBits = [];
  if (visitorContact?.email) contactBits.push(`Email: ${visitorContact.email}`);
  if (visitorContact?.phone) contactBits.push(`Phone: ${visitorContact.phone}`);

  const body = [
    `*GEEOOH Human Handover (#${shortRef})*`,
    `Visitor: ${visitorName || 'Website Visitor'}`,
    contactBits.length ? contactBits.join(' | ') : 'Via: Website Chat',
    `Privacy: ${consentMode}`,
    '',
    shareableContext.textBlock.slice(0, 700),
    '',
    `Reply directly to answer live, or start with: #${shortRef} your reply`,
    `Conv: ${conversationId}`
  ].join('\n');

  return sendWhatsAppInteractiveButtons(adminNumber, body, [
    { id: `ho_resolve:${shortRef}`, title: 'Mark Resolved' },
    { id: `ho_ai:${shortRef}`, title: 'Return to AI' }
  ]);
}

async function sendWhatsAppVisitorFollowup({ shortRef, visitorName, content }) {
  const adminNumber = process.env.WHATSAPP_ADMIN_NUMBER;
  if (!isWhatsAppConfigured() || !adminNumber) {
    return { ok: false, skipped: true, error: 'WhatsApp Cloud API not configured' };
  }

  const body = [
    `*#${shortRef}* (${visitorName || 'Website Visitor'}):`,
    String(content || '').slice(0, 2200),
    '',
    `(Reply to this message or start with #${shortRef} ...)`
  ].join('\n');

  return sendWhatsAppText(adminNumber, body);
}

// Backward-compatible wrapper preserving existing contact form callers
exports.sendWhatsAppNotification = async ({ name, email, content, timestamp }) => {
  const adminNumber = process.env.WHATSAPP_ADMIN_NUMBER;
  if (!isWhatsAppConfigured() || !adminNumber) {
    return { ok: false, skipped: true };
  }
  const text = [
    '*New Portfolio Message*',
    `From: ${name || 'Visitor'}`,
    `Email: ${email || 'Not provided'}`,
    `Time: ${new Date(timestamp || Date.now()).toLocaleString()}`,
    '',
    String(content || '').slice(0, 600)
  ].join('\n');
  return sendWhatsAppText(adminNumber, text);
};

module.exports = {
  normalizePhone,
  isWhatsAppConfigured,
  verifyWhatsAppWebhookSignature,
  sendWhatsAppText,
  sendWhatsAppInteractiveButtons,
  sendWhatsAppHandoverAlert,
  sendWhatsAppVisitorFollowup,
  sendWhatsAppNotification: exports.sendWhatsAppNotification
};
