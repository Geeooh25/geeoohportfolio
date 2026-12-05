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
  return `${base}/admin/messages.html?cid=${encodeURIComponent(conversationId)}`;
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
  const inboxLink = `${inboxBase}/admin/messages.html?cid=${encodeURIComponent(conversationId)}`;

  const contactBits = [];
  if (visitorContact?.email) contactBits.push(`Email: ${visitorContact.email}`);
  if (visitorContact?.phone) contactBits.push(`Phone: ${visitorContact.phone}`);
  if (visitorContact?.preferredMethod) contactBits.push(`Via: ${visitorContact.preferredMethod}`);

  const lines = [
    `<b>GEEOOH Human Handover (#${escapeTelegramHtml(shortRef)})</b>`,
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
    `<b>New message (#${escapeTelegramHtml(shortRef)})</b> from <b>${escapeTelegramHtml(visitorName || 'Website Visitor')}</b>:`,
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

module.exports = {
  isTelegramConfigured,
  callTelegramApi,
  sendTelegramOwnerMessage,
  sendTelegramHandoverAlert,
  sendTelegramVisitorFollowup,
  answerCallbackQuery,
  editTelegramMessageReplyMarkup
};
