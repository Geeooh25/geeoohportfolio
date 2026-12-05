let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (_) {
  nodemailer = null;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createTransporter() {
  if (!nodemailer) return null;
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass }
  });
}

async function sendHandoverEmail({
  conversationId,
  shortRef,
  visitorName,
  visitorContact,
  consentMode,
  shareableContext,
  pageUrl,
  adminInboxUrl
}) {
  const to = process.env.OWNER_NOTIFY_EMAIL || process.env.SMTP_USER;
  const transporter = createTransporter();
  if (!transporter || !to) {
    return {
      ok: false,
      skipped: true,
      error: 'SMTP credentials or recipient not configured'
    };
  }

  const consentLabels = {
    full_history: 'Full AI chat history shared (visitor consented)',
    selected_or_summary: 'Selected messages / edited summary only (visitor approved)',
    summary_plus_latest: 'Summary + latest message only (visitor preference)',
    declined: 'Notification only — AI chat history NOT shared (visitor preference)'
  };

  const contactParts = [];
  if (visitorContact?.email) contactParts.push(`Email: ${visitorContact.email}`);
  if (visitorContact?.phone) contactParts.push(`Phone/WhatsApp: ${visitorContact.phone}`);
  if (visitorContact?.preferredMethod) contactParts.push(`Preferred: ${visitorContact.preferredMethod}`);
  if (visitorContact?.note) contactParts.push(`Note: ${visitorContact.note}`);

  const inboxLink =
    adminInboxUrl ||
    `${(process.env.PUBLIC_SITE_URL || 'https://geeoohdev.netlify.app').replace(/\/$/, '')}/admin/messages.html?cid=${encodeURIComponent(conversationId)}`;

  const subject = `🚨 [IMPORTANT] [GEEOOH Chat #${shortRef}] ${visitorName || 'Website Visitor'} wants to connect live`;

  const textLines = [
    `🚨 [IMPORTANT · LIVE CHAT HANDOVER] GEEOOH Portfolio (#${shortRef})`,
    `Visitor: ${visitorName || 'Website Visitor'}`,
    contactParts.length ? contactParts.join(' | ') : 'Contact info: Not provided (chatting on website)',
    `Page: ${pageUrl || 'Website'}`,
    `History Sharing: ${consentLabels[consentMode] || consentMode}`,
    '',
    shareableContext.textBlock,
    '',
    `Reply live from Admin Dashboard: ${inboxLink}`
  ];

  const htmlTranscript = shareableContext.messages.length
    ? shareableContext.messages
        .map(
          (m) =>
            `<div style="margin-bottom:8px;padding:8px 10px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;">
              <strong style="color:#0f172a;">${escapeHtml(m.senderLabel)}:</strong>
              <div style="color:#334155;margin-top:2px;white-space:pre-wrap;">${escapeHtml(m.content)}</div>
            </div>`
        )
        .join('')
    : `<p style="color:#475569;">${escapeHtml(shareableContext.textBlock)}</p>`;

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px;background:#ffffff;border:2px solid #ef4444;border-radius:12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid #e2e8f0;padding-bottom:12px;margin-bottom:16px;">
        <div>
          <span style="display:inline-block;background:#ef4444;color:#ffffff;font-size:11px;font-weight:800;letter-spacing:0.05em;padding:3px 8px;border-radius:6px;text-transform:uppercase;margin-bottom:6px;">IMPORTANT · LIVE CHAT HANDOVER</span>
          <h2 style="margin:0;color:#FF6B00;font-size:18px;">GEEOOH Live Chat Handover #${escapeHtml(shortRef)}</h2>
        </div>
      </div>
      <p style="margin:0 0 8px;color:#0f172a;"><strong>Visitor:</strong> ${escapeHtml(visitorName || 'Website Visitor')}</p>
      <p style="margin:0 0 8px;color:#334155;"><strong>Contact:</strong> ${escapeHtml(contactParts.join(' · ') || 'Not provided (on website chat)')}</p>
      <p style="margin:0 0 8px;color:#334155;"><strong>Page:</strong> ${escapeHtml(pageUrl || 'Website')}</p>
      <p style="margin:0 0 16px;color:#475569;font-size:13px;"><strong>Privacy Mode:</strong> ${escapeHtml(consentLabels[consentMode] || consentMode)}</p>
      <div style="margin-bottom:18px;">
        ${htmlTranscript}
      </div>
      <a href="${escapeHtml(inboxLink)}" style="display:inline-block;background:#FF6B00;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;">Reply Live in Admin Inbox</a>
    </div>
  `;

  try {
    const info = await transporter.sendMail({
      from: `"GEEOOH Assistant [IMPORTANT]" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text: textLines.join('\n'),
      html,
      priority: 'high',
      headers: {
        'X-Priority': '1 (Highest)',
        'X-MSMail-Priority': 'High',
        Importance: 'high'
      }
    });
    return {
      ok: true,
      providerMessageId: info.messageId,
      recipient: to
    };
  } catch (err) {
    return {
      ok: false,
      recipient: to,
      error: err.message
    };
  }
}

async function sendContactFormEmail({ name, email, subject = '', content }) {
  const to = process.env.OWNER_NOTIFY_EMAIL || process.env.SMTP_USER;
  const transporter = createTransporter();
  if (!transporter || !to) {
    return {
      ok: false,
      skipped: true,
      error: 'SMTP credentials or recipient not configured'
    };
  }

  const mailSubject = subject
    ? `🚨 [IMPORTANT] [GEEOOH Contact] ${String(subject).trim().slice(0, 120)} — from ${name || 'Visitor'}`
    : `🚨 [IMPORTANT] [GEEOOH Contact] New inquiry from ${name || 'Visitor'}`;

  const text = [
    '🚨 [IMPORTANT] GEEOOH Portfolio — Direct Contact Inquiry',
    `From: ${name || 'Visitor'} <${email || 'no-email'}>`,
    subject ? `Subject: ${subject}` : null,
    '',
    String(content || '').slice(0, 4000)
  ]
    .filter((x) => x !== null)
    .join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:620px;margin:0 auto;padding:20px;background:#ffffff;border:2px solid #ef4444;border-radius:12px;">
      <span style="display:inline-block;background:#ef4444;color:#ffffff;font-size:11px;font-weight:800;letter-spacing:0.05em;padding:3px 8px;border-radius:6px;text-transform:uppercase;margin-bottom:8px;">IMPORTANT · DIRECT INQUIRY</span>
      <h2 style="margin:0 0 12px;color:#0f172a;font-size:18px;">New Portfolio Contact Inquiry</h2>
      <p style="margin:0 0 6px;color:#334155;"><strong>Name:</strong> ${escapeHtml(name || 'Visitor')}</p>
      <p style="margin:0 0 6px;color:#334155;"><strong>Email:</strong> ${escapeHtml(email || 'Not provided')}</p>
      ${subject ? `<p style="margin:0 0 12px;color:#334155;"><strong>Subject / Project Type:</strong> ${escapeHtml(subject)}</p>` : ''}
      <div style="padding:12px 14px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;color:#0f172a;white-space:pre-wrap;">${escapeHtml(content || '')}</div>
    </div>
  `;

  try {
    const info = await transporter.sendMail({
      from: `"GEEOOH Portfolio Contact [IMPORTANT]" <${process.env.SMTP_USER}>`,
      replyTo: email || undefined,
      to,
      subject: mailSubject,
      text,
      html,
      priority: 'high',
      headers: {
        'X-Priority': '1 (Highest)',
        'X-MSMail-Priority': 'High',
        Importance: 'high'
      }
    });
    return { ok: true, providerMessageId: info.messageId, recipient: to };
  } catch (err) {
    return { ok: false, recipient: to, error: err.message };
  }
}

module.exports = {
  sendHandoverEmail,
  sendContactFormEmail
};
