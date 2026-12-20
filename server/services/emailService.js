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

function stripWrappingQuotes(value) {
  let s = String(value || '').trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function getSmtpConfig() {
  const host = stripWrappingQuotes(process.env.SMTP_HOST || 'smtp.gmail.com') || 'smtp.gmail.com';
  const rawPort = stripWrappingQuotes(process.env.SMTP_PORT || '');
  const parsedPort = Number(rawPort || 587);
  const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 587;
  const user = stripWrappingQuotes(process.env.SMTP_USER || '');
  const rawPass = stripWrappingQuotes(process.env.SMTP_PASS || '');
  const isLocal = host === '127.0.0.1' || host === 'localhost';
  const isGmail = /gmail\.com$/i.test(host) || /googlemail\.com$/i.test(host) || /@gmail\.com$/i.test(user);

  // Google displays App Passwords as "xxxx xxxx xxxx xxxx"; normalize 16-char grouped Gmail App Passwords
  const compactPass = rawPass.replace(/\s+/g, '');
  const pass = isGmail && /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(rawPass) ? compactPass : rawPass;

  let secure;
  if (port === 465) {
    secure = true;
  } else if (port === 587) {
    secure = false; // Port 587 uses STARTTLS, never implicit SSL
  } else {
    secure = stripWrappingQuotes(process.env.SMTP_SECURE || '').toLowerCase() === 'true';
  }

  return {
    host,
    port,
    secure,
    user,
    pass,
    rawPass,
    compactPass,
    isLocal,
    isGmail,
    allowUnauth: isLocal && stripWrappingQuotes(process.env.SMTP_ALLOW_UNAUTH || '').toLowerCase() === 'true'
  };
}

function getOwnerNotifyRecipient() {
  return stripWrappingQuotes(
    process.env.OWNER_NOTIFY_EMAIL || process.env.OWNER_ALERT_EMAIL || process.env.SMTP_USER || ''
  );
}

function isSmtpConfigured() {
  if (!nodemailer) return false;
  const cfg = getSmtpConfig();
  if (cfg.user && cfg.pass) return true;
  if (cfg.allowUnauth) return true;
  return false;
}

function buildTransportOptions(cfg, overrides = {}) {
  const host = overrides.host || cfg.host;
  const port = overrides.port || cfg.port;
  const secure = typeof overrides.secure === 'boolean' ? overrides.secure : cfg.secure;
  const pass = typeof overrides.pass === 'string' ? overrides.pass : cfg.pass;

  const opts = {
    host,
    port,
    secure,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000
  };
  if (!cfg.isLocal) {
    opts.family = 4;
    opts.requireTLS = !secure;
    opts.tls = { minVersion: 'TLSv1.2' };
  } else {
    opts.tls = { rejectUnauthorized: false };
  }
  if (cfg.user && pass) {
    opts.auth = { user: cfg.user, pass };
  }
  return opts;
}

function createTransporter(overrides = {}) {
  if (!isSmtpConfigured()) return null;
  const cfg = getSmtpConfig();
  return nodemailer.createTransport(buildTransportOptions(cfg, overrides));
}

function getFromAddress(displayName) {
  const cfg = getSmtpConfig();
  const rawFrom = stripWrappingQuotes(process.env.SMTP_FROM || '');
  let emailAddr = '';
  if (rawFrom) {
    const angleMatch = rawFrom.match(/<\s*([^<>\s]+@[^<>\s]+)\s*>/);
    emailAddr = angleMatch ? angleMatch[1] : rawFrom;
  }
  if (!emailAddr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddr)) {
    emailAddr = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.user) ? cfg.user : 'no-reply@geeooh.dev';
  }
  const cleanName = String(displayName || 'GEEOOH').replace(/[\r\n"<>]/g, '').trim() || 'GEEOOH';
  return { name: cleanName, address: emailAddr };
}

function classifySmtpFailure(err, cfg) {
  const msg = String(err?.message || 'SMTP delivery failed').replace(/\s+/g, ' ').trim();
  const code = String(err?.code || '').trim();
  const responseCode = Number(err?.responseCode) || null;
  const lower = msg.toLowerCase();

  if (
    responseCode === 535 ||
    responseCode === 534 ||
    code === 'EAUTH' ||
    /535|534|invalid login|username and password not accepted|authentication failed|application-specific password/i.test(lower)
  ) {
    return {
      category: 'auth',
      code: code || 'EAUTH',
      responseCode: responseCode || 535,
      error: msg.slice(0, 240),
      hint: cfg.isGmail
        ? 'Gmail rejected SMTP credentials. Enable 2-Step Verification on the Google account and set SMTP_PASS to a 16-character Google App Password (not your regular Gmail password).'
        : 'SMTP authentication failed. Verify SMTP_USER and SMTP_PASS.'
    };
  }

  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'ESOCKET' ||
    code === 'ENOTFOUND' ||
    /timeout|greeting never received|econnrefused|enetunreach|etimedout/i.test(lower)
  ) {
    return {
      category: 'connection',
      code: code || 'ECONNECTION',
      responseCode,
      error: msg.slice(0, 240),
      hint: `Could not reach ${cfg.host} on port ${cfg.port} (or fallback port). Check SMTP_HOST, SMTP_PORT (587 STARTTLS or 465 SSL), and outbound network access.`
    };
  }

  if (/wrong version number|tls|ssl|certificate|self signed/i.test(lower)) {
    return {
      category: 'tls',
      code: code || 'ETLS',
      responseCode,
      error: msg.slice(0, 240),
      hint: 'TLS/SSL negotiation failed. Use SMTP_PORT=587 with STARTTLS (SMTP_SECURE=false) or SMTP_PORT=465 with SSL (SMTP_SECURE=true).'
    };
  }

  if (responseCode === 550 || responseCode === 553 || responseCode === 501 || /invalid address|sender/i.test(lower)) {
    return {
      category: 'rejected',
      code: code || 'ESENDER',
      responseCode,
      error: msg.slice(0, 240),
      hint: 'SMTP server rejected the sender or recipient address. Ensure SMTP_FROM matches your authenticated SMTP_USER.'
    };
  }

  return {
    category: 'delivery',
    code: code || 'ESMTP',
    responseCode,
    error: msg.slice(0, 240),
    hint: 'Check SMTP configuration (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS) and try running the health probe.'
  };
}

function isRetryableNetworkOrTlsError(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'EHOSTUNREACH', 'ESOCKET', 'EPROTO'].includes(code)) {
    return true;
  }
  return /timeout|greeting never received|wrong version number|econnrefused|enetunreach|socket close/i.test(msg);
}

async function sendMailWithResilience(mailOptions) {
  const cfg = getSmtpConfig();
  if (!isSmtpConfigured()) {
    return {
      ok: false,
      skipped: true,
      category: 'unconfigured',
      host: cfg.host,
      port: cfg.port,
      triedPorts: [],
      error: 'SMTP credentials or recipient not configured',
      hint: 'Configure SMTP_USER and SMTP_PASS (Gmail 16-character App Password) on the server.'
    };
  }

  const attempts = [{ port: cfg.port, secure: cfg.secure, pass: cfg.pass, label: `${cfg.port}:${cfg.secure ? 'ssl' : 'starttls'}` }];
  if (!cfg.isLocal && (cfg.port === 587 || cfg.port === 465)) {
    const altPort = cfg.port === 587 ? 465 : 587;
    const altSecure = altPort === 465;
    attempts.push({ port: altPort, secure: altSecure, pass: cfg.pass, label: `${altPort}:${altSecure ? 'ssl' : 'starttls'}` });
  }

  const triedPorts = [];
  let lastErr = null;
  let lastPort = cfg.port;

  for (let i = 0; i < attempts.length; i++) {
    const att = attempts[i];
    triedPorts.push(att.label);
    lastPort = att.port;
    const transporter = createTransporter(att);
    try {
      const info = await transporter.sendMail(mailOptions);
      return {
        ok: true,
        providerMessageId: info.messageId,
        recipient: mailOptions.to,
        host: cfg.host,
        port: att.port,
        triedPorts
      };
    } catch (err) {
      lastErr = err;
      const isAuthErr = err?.responseCode === 535 || err?.code === 'EAUTH' || /535|invalid login|username and password/i.test(String(err?.message || ''));
      if (isAuthErr && cfg.compactPass && cfg.compactPass !== att.pass) {
        try {
          triedPorts.push(`${att.label}:compact-pass`);
          const retryTransporter = createTransporter({ ...att, pass: cfg.compactPass });
          const info = await retryTransporter.sendMail(mailOptions);
          return {
            ok: true,
            providerMessageId: info.messageId,
            recipient: mailOptions.to,
            host: cfg.host,
            port: att.port,
            triedPorts
          };
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
      if (!isRetryableNetworkOrTlsError(lastErr)) {
        break;
      }
    }
  }

  const classified = classifySmtpFailure(lastErr, { ...cfg, port: lastPort });
  return {
    ok: false,
    recipient: mailOptions.to,
    host: cfg.host,
    port: lastPort,
    triedPorts,
    ...classified
  };
}


const emailTemplateService = require('./emailTemplateService');

function resolveBrandedSenderLabel(suffix = '', brandingOverride = null) {
  try {
    const cfg = emailTemplateService.resolveEmailBrandConfig(brandingOverride);
    const base = cfg.branding.senderName || 'GEEOOH';
    return suffix ? `${base} · ${suffix}` : base;
  } catch (_) {
    return suffix ? `GEEOOH · ${suffix}` : 'GEEOOH';
  }
}

function getEmailAttachments(rendered) {
  return Array.isArray(rendered?.attachments) && rendered.attachments.length
    ? rendered.attachments
    : undefined;
}

async function sendHandoverEmail({
  conversationId,
  shortRef,
  visitorName,
  visitorContact,
  consentMode,
  shareableContext,
  pageUrl,
  adminInboxUrl,
  siteOrigin = ''
}) {
  const to = getOwnerNotifyRecipient();
  if (!isSmtpConfigured() || !to) {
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

  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const inboxLink =
    adminInboxUrl ||
    `${baseOrigin}/admin/messages.html?cid=${encodeURIComponent(conversationId)}`;

  const subject = `[IMPORTANT] [GEEOOH Chat #${shortRef}] ${visitorName || 'Website Visitor'} wants to connect live`;
  const transcriptItems = Array.isArray(shareableContext?.messages)
    ? shareableContext.messages.map((m) => ({
        title: m.senderLabel || 'Message',
        meta: m.createdAt ? new Date(m.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '',
        body: m.content || ''
      }))
    : [];

  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'handover',
    preheader: `${visitorName || 'Website Visitor'} requested live human assistance (#${shortRef}).`,
    eyebrow: 'Live Handover',
    tone: 'critical',
    title: `Visitor Handover Request #${shortRef}`,
    greeting: 'Hello Ganiyu,',
    paragraphs: [
      `${visitorName || 'Website Visitor'} requested to speak with you directly in live portfolio chat.`
    ],
    cta: {
      label: 'Reply Live in Admin Inbox',
      url: inboxLink
    },
    keyValues: [
      { label: 'Visitor', value: visitorName || 'Website Visitor' },
      { label: 'Contact', value: contactParts.join(' | ') || 'Not provided (chatting on website)' },
      { label: 'Source', value: pageUrl || 'Portfolio Website' },
      { label: 'Consent', value: consentLabels[consentMode] || consentMode || 'Standard' }
    ],
    items: transcriptItems,
    callout: !transcriptItems.length
      ? {
          title: 'Handover Context',
          body: String(shareableContext?.textBlock || 'Visitor opted for notification-only handover without AI chat transcript.'),
          tone: 'brand'
        }
      : null,
    footerLine: 'Live visitor chat notification.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Live Handover [IMPORTANT]')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered),
    priority: 'high',
    headers: {
      'X-Priority': '1 (Highest)',
      'X-MSMail-Priority': 'High',
      Importance: 'high'
    }
  });
}

async function sendContactFormEmail({ name, email, subject = '', content, siteOrigin = '' }) {
  const to = getOwnerNotifyRecipient();
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      error: 'SMTP credentials or recipient not configured'
    };
  }

  const mailSubject = subject
    ? `[IMPORTANT] [GEEOOH Contact] ${String(subject).trim().slice(0, 120)} — from ${name || 'Visitor'}`
    : `[IMPORTANT] [GEEOOH Contact] New inquiry from ${name || 'Visitor'}`;

  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'contact',
    preheader: `Direct portfolio contact message from ${name || 'Visitor'}.`,
    eyebrow: 'Inquiry',
    tone: 'brand',
    title: 'New Portfolio Contact Message',
    greeting: 'Hello Ganiyu,',
    paragraphs: [
      `${name || 'A visitor'} submitted a new inquiry directly from your portfolio contact form.`
    ],
    cta: {
      label: 'Open Messages Inbox',
      url: `${baseOrigin}/admin/messages.html`
    },
    keyValues: [
      { label: 'Sender', value: name || 'Visitor' },
      { label: 'Reply Email', value: email || 'Not provided' },
      subject ? { label: 'Topic', value: subject } : null
    ].filter(Boolean),
    callout: {
      title: 'Message Content',
      body: String(content || '').slice(0, 4000),
      tone: 'brand'
    },
    footerLine: 'Portfolio contact notification.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Portfolio Contact [IMPORTANT]')),
    replyTo: email || undefined,
    to,
    subject: mailSubject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered),
    priority: 'high',
    headers: {
      'X-Priority': '1 (Highest)',
      'X-MSMail-Priority': 'High',
      Importance: 'high'
    }
  });
}

async function sendPasswordResetEmail({ to, name, resetUrl, expiresMinutes = 30, siteOrigin = '' }) {
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      category: 'unconfigured',
      error: 'SMTP credentials or recipient not configured'
    };
  }

  const displayName = name || 'Admin Team Member';
  const subject = 'Reset your GEEOOH Admin password';
  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin,
    embedCidLogo: true,
    scenario: 'reset',
    preheader: `Single-use password reset link valid for ${Number(expiresMinutes)} minutes.`,
    eyebrow: 'Security',
    tone: 'brand',
    title: 'Reset Your Password',
    greeting: `Hello ${displayName},`,
    paragraphs: [
      'We received a request to reset your GEEOOH Admin password. Click the button below to choose a new password.'
    ],
    cta: {
      label: 'Reset Password',
      url: resetUrl,
      showFallbackUrl: true
    },
    infoCard: {
      iconGlyph: 'i',
      lines: [
        { label: 'Validity', text: `Expires in ${Number(expiresMinutes)} minutes (Single-use)` },
        { label: 'Account', text: to }
      ]
    },
    secondaryNote: "If you didn't request this, you can safely ignore this email.",
    footerLine: 'Automated security notification.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Admin Security')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendAdminInviteEmail({
  to,
  name,
  role = 'editor',
  invitedBy = 'Portfolio Owner',
  inviteUrl,
  expiresHours = 24,
  isTemporary = false,
  accessExpiresAt = '',
  durationLabel = '',
  siteOrigin = ''
}) {
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      category: 'unconfigured',
      error: 'SMTP credentials or recipient not configured'
    };
  }

  const displayName = name || 'Team Member';
  const roleLabel = String(role || 'editor').replace(/^\w/, (c) => c.toUpperCase());
  const roleArticle = /^[aeiou]/i.test(roleLabel) ? 'an' : 'a';
  const tempExpiresText = isTemporary && accessExpiresAt
    ? new Date(accessExpiresAt).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
    : '';
  const subject = isTemporary
    ? `Temporary GEEOOH Admin Access Invitation (${roleLabel})`
    : `You're invited to the GEEOOH Admin Workspace (${roleLabel})`;

  const infoLines = [
    { label: 'Role', text: isTemporary ? `${roleLabel} (Temporary Access)` : roleLabel },
    isTemporary && tempExpiresText
      ? { label: 'Access Ends', text: `${tempExpiresText}${durationLabel ? ` (${durationLabel})` : ''}` }
      : null,
    { label: 'Invite Link', text: `Valid for ${Number(expiresHours)} hours (Single-use)` },
    { label: 'Account', text: to }
  ].filter(Boolean);

  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin,
    embedCidLogo: true,
    scenario: 'invite',
    preheader: `${invitedBy} invited you to collaborate on GEEOOH Admin as ${roleLabel}${isTemporary ? ' (temporary access)' : ''}.`,
    eyebrow: isTemporary ? 'Temporary Access Invite' : 'Team Invite',
    tone: 'brand',
    title: isTemporary ? 'Temporary GEEOOH Workspace Access' : 'Join the GEEOOH Admin Workspace',
    greeting: `Hi ${displayName},`,
    paragraphs: [
      isTemporary
        ? `${invitedBy} granted you temporary access to the GEEOOH Admin Workspace as ${roleArticle} ${roleLabel}${tempExpiresText ? ` until ${tempExpiresText}` : ''}. Accept your invitation below to create your password and sign in.`
        : `${invitedBy} invited you to join the GEEOOH Admin Workspace as ${roleArticle} ${roleLabel}. Accept your invitation below to create your password and activate your account.`
    ],
    cta: {
      label: 'Accept Invitation',
      url: inviteUrl,
      showFallbackUrl: true
    },
    infoCard: {
      iconGlyph: 'i',
      lines: infoLines
    },
    secondaryNote: isTemporary
      ? 'This temporary account automatically loses access at the expiration time above unless extended by the Portfolio Owner.'
      : 'Two-factor authentication via Google Authenticator may be required on first sign-in for elevated roles.',
    footerLine: 'Thank you for being part of our team.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Team Access')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendPasswordChangedEmail({ to, name, mode = 'reset', siteOrigin = '' }) {
  if (!isSmtpConfigured() || !to) {
    return { ok: false, skipped: true };
  }
  const displayName = name || 'Admin Team Member';
  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const isInvite = mode === 'invite';
  const subject = isInvite
    ? 'Welcome to GEEOOH Admin | Account Password Configured'
    : 'Your GEEOOH Admin password was changed';
  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'password-changed',
    preheader: isInvite
      ? 'Your GEEOOH Admin team account password has been set.'
      : 'Confirmation that your GEEOOH Admin password was updated.',
    eyebrow: 'Confirmed',
    tone: 'success',
    title: isInvite ? 'Your Account Is Ready' : 'Your Password Has Been Updated',
    greeting: `Hello ${displayName},`,
    paragraphs: [
      isInvite
        ? 'Your invitation has been accepted and your GEEOOH Admin password is now configured. You can sign in anytime using the workspace link below.'
        : 'Your GEEOOH Admin password was updated using your recovery link and all previous active sessions were signed out automatically.'
    ],
    cta: {
      label: 'Sign In to Admin',
      url: `${baseOrigin}/pages/admin/login`
    },
    infoCard: {
      iconGlyph: 'i',
      lines: [
        { label: 'Account', text: to },
        { label: 'Security', text: isInvite ? 'Invitation completed · Single-use token consumed' : 'All prior sessions revoked automatically' }
      ]
    },
    secondaryNote: "If you did not authorize this change, contact the workspace owner immediately.",
    footerLine: 'Automated password change confirmation.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Admin Security')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendSecurityAlertEmail({ to, name, eventTitle, summary, siteOrigin = '' }) {
  if (!isSmtpConfigured() || !to) {
    return { ok: false, skipped: true };
  }
  const displayName = name || 'Admin Team Member';
  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const subject = `[GEEOOH Admin Security] ${eventTitle}`;
  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'security',
    preheader: eventTitle,
    eyebrow: 'Security Alert',
    tone: 'critical',
    title: eventTitle,
    greeting: `Hello ${displayName},`,
    paragraphs: [
      summary,
      "If you did not authorize this activity, review and secure your account immediately."
    ],
    cta: {
      label: 'Review Account Activity',
      url: `${baseOrigin}/admin/settings.html`
    },
    infoCard: {
      iconGlyph: '!',
      tinted: true,
      lines: [
        { label: 'Account', text: to },
        { label: 'Action', text: 'Sessions & security credentials monitored automatically' }
      ]
    },
    footerLine: 'Stay safe. The GEEOOH Team'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Admin Security')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function verifySmtpConnection() {
  if (!isSmtpConfigured()) {
    return {
      configured: false,
      ok: false,
      status: 'unconfigured',
      error: 'SMTP_USER / SMTP_PASS not configured'
    };
  }
  const cfg = getSmtpConfig();
  const attempts = [{ port: cfg.port, secure: cfg.secure, pass: cfg.pass, label: `${cfg.port}:${cfg.secure ? 'ssl' : 'starttls'}` }];
  if (!cfg.isLocal && (cfg.port === 587 || cfg.port === 465)) {
    const altPort = cfg.port === 587 ? 465 : 587;
    const altSecure = altPort === 465;
    attempts.push({ port: altPort, secure: altSecure, pass: cfg.pass, label: `${altPort}:${altSecure ? 'ssl' : 'starttls'}` });
  }

  const start = Date.now();
  let lastErr = null;
  let lastPort = cfg.port;

  for (let i = 0; i < attempts.length; i++) {
    const att = attempts[i];
    lastPort = att.port;
    const transporter = createTransporter(att);
    if (!transporter) continue;
    try {
      await Promise.race([
        transporter.verify(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('SMTP verify timeout')), 6500))
      ]);
      return {
        configured: true,
        ok: true,
        status: 'healthy',
        host: cfg.host,
        port: att.port,
        latencyMs: Date.now() - start,
        recipientConfigured: Boolean(getOwnerNotifyRecipient())
      };
    } catch (err) {
      lastErr = err;
      const isAuthErr = err?.responseCode === 535 || err?.code === 'EAUTH' || /535|invalid login|username and password/i.test(String(err?.message || ''));
      if (isAuthErr && cfg.compactPass && cfg.compactPass !== att.pass) {
        try {
          const retryTransporter = createTransporter({ ...att, pass: cfg.compactPass });
          await Promise.race([
            retryTransporter.verify(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('SMTP verify timeout')), 6500))
          ]);
          return {
            configured: true,
            ok: true,
            status: 'healthy',
            host: cfg.host,
            port: att.port,
            latencyMs: Date.now() - start,
            recipientConfigured: Boolean(getOwnerNotifyRecipient())
          };
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
      if (!isRetryableNetworkOrTlsError(lastErr)) {
        break;
      }
    }
  }

  const classified = classifySmtpFailure(lastErr, { ...cfg, port: lastPort });
  return {
    configured: true,
    ok: false,
    status: 'down',
    host: cfg.host,
    port: lastPort,
    latencyMs: Date.now() - start,
    error: `${classified.error}${classified.hint ? ` — ${classified.hint}` : ''}`.slice(0, 320),
    category: classified.category
  };
}

async function sendMonitoringAlertEmail({
  title,
  severity = 'error',
  category = 'system',
  module = 'core',
  summary = '',
  count = 1,
  route = '',
  requestId = '',
  dashboardUrl = '',
  isTest = false,
  siteOrigin = ''
}) {
  const to = getOwnerNotifyRecipient();
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      error: 'SMTP credentials or owner recipient not configured'
    };
  }

  const sevLabel = String(severity || 'error').toUpperCase();
  const prefix = isTest ? '[TEST ALERT]' : `[${sevLabel}]`;
  const subject = `${prefix} GEEOOH Monitoring | ${String(title || 'System Alert').slice(0, 120)}`;
  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const targetUrl = dashboardUrl || `${baseOrigin}/admin/monitoring.html`;

  const tone =
    severity === 'critical' || severity === 'security'
      ? 'critical'
      : severity === 'warning'
        ? 'warning'
        : severity === 'info'
          ? 'success'
          : 'brand';

  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'monitoring',
    preheader: `${sevLabel}: ${title}`,
    eyebrow: isTest ? 'Monitoring (Test)' : 'Monitoring',
    tone,
    title: title || 'System Monitoring Alert',
    greeting: 'Hello Ganiyu,',
    paragraphs: [
      isTest
        ? 'Manual test notification from GEEOOH System & Monitoring.'
        : 'Automated System & Monitoring detected an issue that requires inspection.'
    ],
    cta: {
      label: 'Open System & Monitoring',
      url: targetUrl
    },
    keyValues: [
      { label: 'Severity', value: sevLabel },
      { label: 'Category', value: category },
      { label: 'Module', value: module },
      { label: 'Occurrences', value: String(Number(count) || 1) },
      route ? { label: 'Endpoint', value: route } : null,
      requestId ? { label: 'Correlation', value: requestId } : null
    ].filter(Boolean),
    codeBox: {
      label: 'Diagnostic Detail',
      content: String(summary || 'No diagnostic details recorded.').slice(0, 1500)
    },
    footerLine: 'Automated monitoring notification.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('System Monitoring')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendNewsletterWelcomeEmail({
  to,
  name = '',
  confirmUrl = '',
  unsubscribeUrl = '',
  requireConfirm = false,
  siteOrigin = ''
}) {
  if (!isSmtpConfigured() || !to) {
    return { ok: false, skipped: true, category: 'unconfigured', error: 'SMTP credentials or recipient not configured' };
  }
  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const displayName = name || 'there';
  const subject = requireConfirm
    ? 'Confirm your Stay in the Loop subscription | GEEOOH'
    : "You're in the loop | Welcome to GEEOOH";

  const rendered = emailTemplateService.renderEmailDocument({
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'newsletter',
    preheader: requireConfirm ? 'Confirm your email to receive GEEOOH engineering notes.' : 'Subscribed to GEEOOH engineering notes & new builds.',
    eyebrow: 'Stay in the Loop',
    tone: 'brand',
    title: requireConfirm ? 'Confirm Your Subscription' : 'Welcome to Stay in the Loop',
    greeting: `Hi ${displayName},`,
    paragraphs: requireConfirm
      ? [
          'Thanks for subscribing to Stay in the Loop on GEEOOH. Confirm your email address below to activate engineering updates.'
        ]
      : [
          'Thanks for subscribing to Stay in the Loop on GEEOOH. You will occasionally receive engineering deep dives, architecture notes, and new project announcements.'
        ],
    cta: requireConfirm && confirmUrl
      ? { label: 'Confirm Subscription', url: confirmUrl }
      : { label: 'Explore Latest Articles', url: `${baseOrigin}/blog.html` },
    infoCard: {
      iconGlyph: 'i',
      text: 'Engineering notes, architecture deep dives, and new builds from GEEOOH.'
    },
    unsubscribeUrl: unsubscribeUrl || undefined,
    footerLine: 'Stay in the Loop Newsletter.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Stay in the Loop')),
    to,
    subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendNewsletterCampaignEmail({
  to,
  name = '',
  subject,
  previewText = '',
  eyebrow = 'Stay in the Loop',
  heading,
  intro = '',
  body = '',
  ctaLabel = '',
  ctaUrl = '',
  footerNote = '',
  unsubscribeUrl = '',
  siteOrigin = '',
  brandingOverride = null,
  isTest = false
}) {
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      category: 'unconfigured',
      error: 'SMTP credentials or recipient not configured'
    };
  }
  const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
  const bodyParagraphs = String(body || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const paragraphs = [intro ? String(intro).trim() : '', ...bodyParagraphs].filter(Boolean);
  const cleanCtaUrl = ctaUrl
    ? (ctaUrl.startsWith('/') ? `${baseOrigin}${ctaUrl}` : ctaUrl)
    : '';
  const cleanEyebrow = String(eyebrow || 'Stay in the Loop').trim() || 'Stay in the Loop';

  const rendered = emailTemplateService.renderEmailDocument({
    brandingOverride,
    siteOrigin: baseOrigin,
    embedCidLogo: true,
    scenario: 'newsletter',
    preheader: previewText || intro || heading || subject,
    eyebrow: isTest ? `${cleanEyebrow} (Test)` : cleanEyebrow,
    tone: 'brand',
    title: heading || subject || 'GEEOOH Engineering Update',
    subtitle: previewText || '',
    greeting: name ? `Hi ${name},` : 'Hi there,',
    paragraphs,
    cta: ctaLabel && cleanCtaUrl ? { label: ctaLabel, url: cleanCtaUrl } : null,
    secondaryNote: footerNote || '',
    unsubscribeUrl: unsubscribeUrl || undefined,
    footerLine: 'Stay in the Loop Newsletter.'
  });

  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('', brandingOverride)),
    to,
    subject: isTest ? `[TEST] ${subject}` : subject,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

async function sendTestBrandingEmail({ to, scenario = 'reset', brandingOverride = null, siteOrigin = '' }) {
  if (!isSmtpConfigured() || !to) {
    return {
      ok: false,
      skipped: true,
      category: 'unconfigured',
      error: 'SMTP credentials or recipient not configured',
      hint: 'Configure SMTP_USER and SMTP_PASS in the server environment to deliver live test emails.'
    };
  }
  const rendered = emailTemplateService.buildPreviewSample(scenario, brandingOverride, siteOrigin, {
    isPreview: false,
    embedCidLogo: true
  });
  return sendMailWithResilience({
    from: getFromAddress(resolveBrandedSenderLabel('Email Branding Test', brandingOverride)),
    to,
    subject: `[TEST - ${String(scenario || 'reset').toUpperCase()}] GEEOOH Branded Email Preview`,
    text: rendered.text,
    html: rendered.html,
    attachments: getEmailAttachments(rendered)
  });
}

function renderEmailPreview({ scenario = 'reset', brandingOverride = null, siteOrigin = '', assetOrigin = '', campaign = null }) {
  if (campaign && typeof campaign === 'object') {
    const baseOrigin = emailTemplateService.getCanonicalSiteOrigin(null, siteOrigin);
    const bodyParagraphs = String(campaign.body || '')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const paragraphs = [campaign.intro ? String(campaign.intro).trim() : '', ...bodyParagraphs].filter(Boolean);
    const cleanCtaUrl = campaign.ctaUrl
      ? (campaign.ctaUrl.startsWith('/') ? `${baseOrigin}${campaign.ctaUrl}` : campaign.ctaUrl)
      : '';
    return emailTemplateService.renderEmailDocument({
      brandingOverride,
      siteOrigin: baseOrigin,
      assetOrigin,
      isPreview: true,
      embedCidLogo: false,
      scenario: 'newsletter',
      preheader: campaign.previewText || campaign.intro || campaign.heading || campaign.subject || '',
      eyebrow: campaign.eyebrow || 'Stay in the Loop',
      tone: 'brand',
      title: campaign.heading || campaign.subject || 'Your Campaign Headline',
      subtitle: campaign.previewText || '',
      greeting: 'Hi Subscriber,',
      paragraphs: paragraphs.length ? paragraphs : ['Write your newsletter content on the left to preview how it renders with your GEEOOH email branding.'],
      cta: campaign.ctaLabel && cleanCtaUrl ? { label: campaign.ctaLabel, url: cleanCtaUrl } : null,
      secondaryNote: campaign.footerNote || '',
      unsubscribeUrl: `${baseOrigin}/api/v1/public/newsletter/unsubscribe?token=preview`,
      footerLine: 'Stay in the Loop Newsletter.'
    });
  }
  return emailTemplateService.buildPreviewSample(scenario, brandingOverride, siteOrigin, {
    isPreview: true,
    embedCidLogo: false,
    assetOrigin
  });
}

module.exports = {
  isSmtpConfigured,
  getOwnerNotifyRecipient,
  verifySmtpConnection,
  sendHandoverEmail,
  sendContactFormEmail,
  sendPasswordResetEmail,
  sendPasswordChangedEmail,
  sendAdminInviteEmail,
  sendSecurityAlertEmail,
  sendMonitoringAlertEmail,
  sendNewsletterWelcomeEmail,
  sendNewsletterCampaignEmail,
  sendTestBrandingEmail,
  renderEmailPreview
};
