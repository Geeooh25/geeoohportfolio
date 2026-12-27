const TELEGRAM_API = 'https://api.telegram.org/bot';

function isTelegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_OWNER_ID);
}

async function callTelegramApi(method, payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return { ok: false, skipped: true, error: 'TELEGRAM_BOT_TOKEN not configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${TELEGRAM_API}${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data?.description || `Telegram HTTP ${res.status}`
      };
    }
    return {
      ok: true,
      result: data.result,
      providerMessageId: data.result?.message_id ? String(data.result.message_id) : undefined
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function escapeTelegramHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getSafeDashboardUrl(conversationId) {
  const base = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/$/, '');
  if (!base || /localhost|127\.0\.0\.1/i.test(base) || !/^https:\/\//i.test(base)) {
    return null;
  }
  return `${base}/pages/admin/messages?cid=${encodeURIComponent(conversationId)}`;
}

function buildHandoverKeyboard(shortRef, conversationId) {
  const rows = [
    [
      { text: 'Mark Resolved', callback_data: `act:resolve:${shortRef}` },
      { text: 'Return to AI', callback_data: `act:ai:${shortRef}` }
    ],
    [{ text: 'Reply Guide', callback_data: `act:help:${shortRef}` }]
  ];
  const dashUrl = getSafeDashboardUrl(conversationId);
  if (dashUrl) {
    rows[1].push({ text: 'Open Dashboard', url: dashUrl });
  }
  return { inline_keyboard: rows };
}

async function sendTelegramOwnerMessage(text, options = {}) {
  const ownerId = process.env.TELEGRAM_OWNER_ID;
  if (!isTelegramConfigured()) {
    return { ok: false, skipped: true, error: 'Telegram bot credentials not configured' };
  }

  const payload = {
    chat_id: ownerId,
    text: String(text || '').slice(0, 4000),
    disable_web_page_preview: true,
    disable_notification: Boolean(options.silent),
    ...(options.parseMode ? { parse_mode: options.parseMode } : {}),
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
    ...(options.replyToMessageId ? { reply_to_message_id: Number(options.replyToMessageId) } : {})
  };

  const res = await callTelegramApi('sendMessage', payload);
  return {
    ...res,
    recipient: String(ownerId)
  };
}

async function answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
  if (!callbackQueryId || !isTelegramConfigured()) {
    return { ok: false, skipped: true };
  }
  return callTelegramApi('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text: String(text || '').slice(0, 190),
    show_alert: Boolean(showAlert)
  });
}

async function editTelegramMessageReplyMarkup(chatId, messageId, replyMarkup) {
  if (!chatId || !messageId || !isTelegramConfigured()) {
    return { ok: false, skipped: true };
  }
  return callTelegramApi('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: Number(messageId),
    reply_markup: replyMarkup || { inline_keyboard: [] }
  });
}

async function sendTelegramHandoverAlert({
  conversationId,
  shortRef,
  visitorName,
  visitorContact,
  consentMode,
  shareableContext,
  pageUrl
}) {
  const inboxBase = (process.env.PUBLIC_SITE_URL || 'https://geeoohdev.netlify.app').replace(/\/$/, '');
  const inboxLink = `${inboxBase}/pages/admin/messages?cid=${encodeURIComponent(conversationId)}`;

  const contactBits = [];
  if (visitorContact?.email) contactBits.push(`Email: ${visitorContact.email}`);
  if (visitorContact?.phone) contactBits.push(`Phone: ${visitorContact.phone}`);
  if (visitorContact?.preferredMethod) contactBits.push(`Via: ${visitorContact.preferredMethod}`);

  const lines = [
    `🚨 <b>[IMPORTANT] GEEOOH Live Chat Handover (#${escapeTelegramHtml(shortRef)})</b>`,
    `<b>Visitor:</b> ${escapeTelegramHtml(visitorName || 'Website Visitor')}`,
    `<b>Contact:</b> ${escapeTelegramHtml(contactBits.length ? contactBits.join(' | ') : 'Website live chat')}`,
    pageUrl ? `<b>Page:</b> ${escapeTelegramHtml(pageUrl)}` : null,
    `<b>Privacy:</b> ${escapeTelegramHtml(consentMode)}`,
    '',
    escapeTelegramHtml(shareableContext.textBlock.slice(0, 2600)),
    '',
    `<i>Swipe/reply directly to this message in Telegram to answer the visitor live!</i>`,
    `Or run: <code>/reply ${escapeTelegramHtml(shortRef)} your message</code>`,
    `Admin Inbox: ${escapeTelegramHtml(inboxLink)}`
  ].filter((x) => x !== null);

  return sendTelegramOwnerMessage(lines.join('\n'), {
    parseMode: 'HTML',
    replyMarkup: buildHandoverKeyboard(shortRef, conversationId)
  });
}

async function sendTelegramVisitorFollowup({ shortRef, visitorName, content }) {
  const text = [
    `🔔 <b>[IMPORTANT] New live message (#${escapeTelegramHtml(shortRef)})</b> from <b>${escapeTelegramHtml(visitorName || 'Website Visitor')}</b>:`,
    '',
    escapeTelegramHtml(String(content || '').slice(0, 2800)),
    '',
    `<i>(Swipe/reply to this message or /reply ${escapeTelegramHtml(shortRef)} &lt;text&gt;)</i>`
  ].join('\n');

  return sendTelegramOwnerMessage(text, {
    parseMode: 'HTML',
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Mark Resolved', callback_data: `act:resolve:${shortRef}` },
          { text: 'Return to AI', callback_data: `act:ai:${shortRef}` }
        ]
      ]
    }
  });
}

async function verifyTelegramBot() {
  if (!isTelegramConfigured()) {
    return {
      configured: false,
      ok: false,
      status: 'unconfigured',
      error: 'TELEGRAM_BOT_TOKEN / TELEGRAM_OWNER_ID not configured'
    };
  }
  const start = Date.now();
  const res = await callTelegramApi('getMe', {});
  const latencyMs = Date.now() - start;
  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'down',
      latencyMs,
      error: res.error || 'Telegram getMe check failed'
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'healthy',
    latencyMs,
    botUsername: res.result?.username || ''
  };
}

function sanitizeTelegramSummary(rawSummary = '', maxLen = 260) {
  let text = String(rawSummary || '').replace(/\r\n/g, '\n').trim();
  if (!text) return 'No additional details.';

  // Strip stack trace frames ("at fn (/path/file.js:10:5)")
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^at\s+.+\(.+:\d+:\d+\)$/i.test(line) && !/^at\s+[^\s]+:\d+:\d+$/i.test(line));
  text = lines.join(' ').replace(/\s+/g, ' ').trim();

  // Redact secrets, tokens, auth blobs, URLs with credentials, and noisy Gmail ESMTP trace suffixes
  text = text
    .replace(/\b(GEMINI_API_KEY|GROQ_API_KEY|JWT_SECRET|ADMIN_PASSWORD|GOOGLE_CLIENT_SECRET|GOOGLE_REFRESH_TOKEN|GMAIL_SENDER_EMAIL|SMTP_PASS|SMTP_USER|SMTP_FROM|OWNER_NOTIFY_EMAIL|OWNER_ALERT_EMAIL|CLOUDINARY_API_SECRET|TELEGRAM_BOT_TOKEN|TELEGRAM_WEBHOOK_SECRET|WHATSAPP_CLOUD_TOKEN|WHATSAPP_APP_SECRET|MONGODB_URI|TOTP_ENCRYPTION_KEY|GITHUB_TOKEN|client_secret|refresh_token|access_token)\s*[:=]\s*[^\s\n,"'`]+/gi, '$1=[REDACTED]')
    .replace(/\bya29\.[0-9A-Za-z._-]{10,}\b/g, '[REDACTED_GOOGLE_TOKEN]')
    .replace(/\b1\/\/[0-9A-Za-z._-]{10,}\b/g, '[REDACTED_REFRESH_TOKEN]')
    .replace(/\bAUTH\s+(?:PLAIN|LOGIN)\s+[A-Za-z0-9+/=]{6,}/gi, 'AUTH [REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]')
    .replace(/([a-z]+:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[user]:[REDACTED]@')
    .replace(/\bFor more information,?\s*go to\s*(?:535\s+5\.7\.8\s+)?https?:\/\/support\.google\.com\/mail\/\S*/gi, '')
    .replace(/\b[a-z0-9._-]{2,}\s*-\s*gsmtp\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim();

  if (process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_CLIENT_SECRET.length >= 4) {
    text = text.split(process.env.GOOGLE_CLIENT_SECRET).join('[REDACTED]');
  }
  if (process.env.GOOGLE_REFRESH_TOKEN && process.env.GOOGLE_REFRESH_TOKEN.length >= 4) {
    text = text.split(process.env.GOOGLE_REFRESH_TOKEN).join('[REDACTED]');
  }
  if (process.env.SMTP_PASS && process.env.SMTP_PASS.length >= 4) {
    text = text.split(process.env.SMTP_PASS).join('[REDACTED]');
  }
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_TOKEN.length >= 8) {
    text = text.split(process.env.TELEGRAM_BOT_TOKEN).join('[REDACTED]');
  }

  if (text.length > maxLen) {
    text = `${text.slice(0, maxLen - 1).trimEnd()}…`;
  }
  return text || 'No additional details.';
}

function formatDurationCompact(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return '';
  const totalSec = Math.round(num / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

async function sendTelegramMonitoringAlert({
  title,
  severity = 'error',
  category = 'system',
  module = 'core',
  summary = '',
  count = 1,
  suppressedCount = 0,
  alertKind = 'initial',
  durationMs = null,
  route = '',
  dashboardUrl = '',
  isTest = false
}) {
  if (!isTelegramConfigured()) {
    return { ok: false, skipped: true, error: 'Telegram bot credentials not configured' };
  }
  const kind = isTest ? 'test' : String(alertKind || 'initial').toLowerCase();
  const sev = String(severity || 'error').toUpperCase();
  const icon =
    kind === 'recovered'
      ? '✅'
      : kind === 'summary'
        ? '📊'
        : kind === 'test'
          ? '🧪'
          : severity === 'critical' || severity === 'security'
            ? '🚨'
            : severity === 'warning'
              ? '⚠️'
              : '❗';

  const statusTag =
    kind === 'recovered'
      ? '[RECOVERED]'
      : kind === 'summary'
        ? `[${sev} · SUMMARY]`
        : kind === 'test'
          ? '[TEST]'
          : `[${sev} · INCIDENT]`;

  const cleanTitle = sanitizeTelegramSummary(title || 'System Alert', 120);
  const cleanSummary = sanitizeTelegramSummary(summary || '', 260);
  const occCount = Math.max(1, Number(count) || 1);
  const supCount = Math.max(0, Number(suppressedCount) || 0);
  const durationStr = formatDurationCompact(durationMs);

  const metaParts = [
    `<b>Module:</b> ${escapeTelegramHtml(module)}`,
    `<b>Category:</b> ${escapeTelegramHtml(category)}`,
    `<b>Severity:</b> ${escapeTelegramHtml(sev)}`,
    `<b>Occurrences:</b> ${occCount}`
  ];
  if (supCount > 0) {
    metaParts.push(`<b>Suppressed:</b> ${supCount}`);
  }
  if (kind === 'recovered' && durationStr) {
    metaParts.push(`<b>Duration:</b> ${escapeTelegramHtml(durationStr)}`);
  }

  const base = String(dashboardUrl || process.env.PUBLIC_SITE_URL || '').trim().replace(/\/$/, '');
  const link = base && /^https?:\/\//i.test(base)
    ? `${base}${base.includes('/admin/monitoring') ? '' : '/pages/admin/monitoring'}`
    : '';

  const lines = [
    `${icon} <b>${escapeTelegramHtml(statusTag)} GEEOOH Monitoring</b>`,
    `<b>${escapeTelegramHtml(cleanTitle)}</b>`,
    metaParts.join(' · '),
    route ? `<b>Route:</b> <code>${escapeTelegramHtml(sanitizeTelegramSummary(route, 100))}</code>` : null,
    cleanSummary ? `<b>Detail:</b> ${escapeTelegramHtml(cleanSummary)}` : null,
    link ? `Console: ${escapeTelegramHtml(link)}` : null
  ].filter((x) => x !== null);

  return sendTelegramOwnerMessage(lines.join('\n'), { parseMode: 'HTML' });
}

module.exports = {
  isTelegramConfigured,
  callTelegramApi,
  verifyTelegramBot,
  sanitizeTelegramSummary,
  sendTelegramOwnerMessage,
  sendTelegramHandoverAlert,
  sendTelegramVisitorFollowup,
  sendTelegramMonitoringAlert,
  answerCallbackQuery,
  editTelegramMessageReplyMarkup
};
