const DEFAULT_MAINTENANCE_SETTINGS = Object.freeze({
  enabled: false,
  statusLabel: 'Scheduled Maintenance',
  heading: "We'll be right back online.",
  message: 'Portfolio is undergoing scheduled maintenance. Please check back shortly.',
  supportingText: '',
  smallNote: '',
  showReturnEstimate: false,
  returnDate: '',
  returnTime: '',
  returnTimezone: 'UTC',
  showCountdown: false,
  autoDisableAtReturn: false,
  returnAtMs: null,
  returnAtIso: null,
  enabledBy: '',
  enabledAt: '',
  scheduleUpdatedBy: '',
  scheduleUpdatedAt: '',
  lastReopenedAt: '',
  lastReopenedMode: null,
  lastReopenedBy: '',
  contactEmail: 'ganiyuusman43@gmail.com',
  contactLink: '',
  contactLinkLabel: '',
  illustrationUrl: '',
  illustrationAlt: '',
  teamSignInLabel: 'Team Sign In'
});

function parseBooleanFlag(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'yes' || clean === 'on') return true;
    if (clean === 'false' || clean === '0' || clean === 'no' || clean === 'off' || clean === '') return false;
  }
  return Boolean(fallback);
}

function createBadRequestError(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function clampString(val, maxLen = 200) {
  if (val === undefined || val === null) return '';
  return String(val).replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch (_) {
    return false;
  }
}

function canonicalizeTimeZone(tz, fallback = 'UTC') {
  const raw = String(tz || '').trim();
  if (!raw) return fallback;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: raw }).resolvedOptions().timeZone || raw;
  } catch (_) {
    return fallback;
  }
}

function isValidCalendarDate(dateStr) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

function isValidClockTime(timeStr) {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(timeStr || '').trim());
}

function getTimeZoneOffsetMs(utcMs, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const parts = {};
  for (const part of dtf.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const hour = parts.hour === '24' ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - utcMs;
}

function zonedDateTimeToUtcMs(dateStr, timeStr, timeZone) {
  if (!isValidCalendarDate(dateStr) || !isValidClockTime(timeStr)) return null;
  const tz = canonicalizeTimeZone(timeZone, '');
  if (!tz) return null;
  const [y, m, d] = String(dateStr).trim().split('-').map(Number);
  const [hh, mm] = String(timeStr).trim().split(':').map(Number);
  const guessUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
  const off1 = getTimeZoneOffsetMs(guessUtc, tz);
  const candidate = guessUtc - off1;
  const off2 = getTimeZoneOffsetMs(candidate, tz);
  const finalMs = guessUtc - off2;
  return Number.isFinite(finalMs) ? finalMs : null;
}

function formatZonedReturnDetails(dateStr, timeStr, timeZone, nowMs = Date.now()) {
  const cleanDate = String(dateStr || '').trim();
  const cleanTime = String(timeStr || '').trim();
  const tz = canonicalizeTimeZone(timeZone, 'UTC');

  if (!cleanDate || !isValidCalendarDate(cleanDate)) {
    return {
      hasDate: false,
      hasTime: false,
      returnAtMs: null,
      returnAtIso: null,
      formattedDate: '',
      formattedTime: '',
      tzShort: '',
      formattedFull: '',
      isExpired: false
    };
  }

  if (cleanTime && isValidClockTime(cleanTime)) {
    const utcMs = zonedDateTimeToUtcMs(cleanDate, cleanTime, tz);
    if (utcMs === null) {
      return {
        hasDate: false,
        hasTime: false,
        returnAtMs: null,
        returnAtIso: null,
        formattedDate: '',
        formattedTime: '',
        tzShort: '',
        formattedFull: '',
        isExpired: false
      };
    }
    const dt = new Date(utcMs);
    const formattedDate = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(dt);
    const formattedTime = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(dt);
    let tzShort = '';
    try {
      const tzParts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'short'
      }).formatToParts(dt);
      tzShort = tzParts.find((p) => p.type === 'timeZoneName')?.value || '';
    } catch (_) {}
    const tzDisplay = tzShort && tzShort !== tz ? `${tzShort} (${tz})` : tz;
    return {
      hasDate: true,
      hasTime: true,
      returnAtMs: utcMs,
      returnAtIso: dt.toISOString(),
      formattedDate,
      formattedTime,
      tzShort: tzDisplay,
      formattedFull: `${formattedDate} · ${formattedTime} ${tzDisplay}`,
      isExpired: utcMs <= nowMs
    };
  }

  // Date-only estimate (render noon UTC formatted in UTC date cleanly without fake clock time)
  const [y, m, d] = cleanDate.split('-').map(Number);
  const dateOnly = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const formattedDate = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(dateOnly);

  // Check if calendar date has passed in target timezone
  const todayInTz = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(nowMs));

  return {
    hasDate: true,
    hasTime: false,
    returnAtMs: null,
    returnAtIso: null,
    formattedDate,
    formattedTime: '',
    tzShort: tz,
    formattedFull: `${formattedDate} (${tz})`,
    isExpired: cleanDate < todayInTz
  };
}

function sanitizeSafeEmail(raw, { strict = false } = {}) {
  const val = clampString(raw, 160);
  if (!val) return '';
  const ok = /^[^\s@<>()[\]\\,;:\s@"]+@[^\s@<>()[\]\\,;:\s@"]+\.[^\s@<>()[\]\\,;:\s@"]{2,}$/.test(val);
  if (!ok) {
    if (strict) throw createBadRequestError('Maintenance contact email must be a valid email address.');
    return '';
  }
  return val;
}

function sanitizeMaintenanceLink(raw, { strict = false } = {}) {
  const val = clampString(raw, 360);
  if (!val || val === '#') return '';
  if (/^(javascript|data|vbscript|file):/i.test(val)) {
    if (strict) throw createBadRequestError('Maintenance contact link uses an unsupported protocol.');
    return '';
  }
  if (val.startsWith('/') && !val.startsWith('//') && !val.includes('..') && !val.startsWith('/admin')) {
    return val;
  }
  if (/^https?:\/\//i.test(val) || /^mailto:[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(val) || /^tel:[+0-9()\-\s]{5,}$/i.test(val)) {
    return val;
  }
  if (strict) {
    throw createBadRequestError('Maintenance contact link must start with https://, http://, mailto:, tel:, or /.');
  }
  return '';
}

function sanitizeMaintenanceIllustrationUrl(raw, { strict = false } = {}) {
  const val = clampString(raw, 400);
  if (!val) return '';
  if (/^(javascript|data|vbscript|file):/i.test(val)) {
    if (strict) throw createBadRequestError('Maintenance illustration URL uses an unsupported protocol.');
    return '';
  }
  if (val.includes('..') || val.includes('\0')) {
    if (strict) throw createBadRequestError('Maintenance illustration path is invalid.');
    return '';
  }
  // Only allow safe public/uploaded image paths or https/http URLs; block internal/admin paths
  if (val.startsWith('/uploads/') || val.startsWith('/assets/')) {
    return val;
  }
  if (/^https?:\/\//i.test(val)) {
    return val;
  }
  if (strict) {
    throw createBadRequestError('Maintenance illustration URL must be a valid /uploads/..., /assets/..., or https:// image URL.');
  }
  return '';
}

function computeScheduledReturnTimestamp(maintenance = {}, nowMs = Date.now()) {
  const cleanDate = clampString(maintenance.returnDate, 20);
  const cleanTime = clampString(maintenance.returnTime, 10);
  const tz = canonicalizeTimeZone(maintenance.returnTimezone || 'UTC', 'UTC');
  const hasValidDate = Boolean(cleanDate && isValidCalendarDate(cleanDate));
  const hasValidTime = Boolean(hasValidDate && cleanTime && isValidClockTime(cleanTime));

  if (!hasValidDate) {
    return {
      hasDate: false,
      hasExactTime: false,
      returnAtMs: null,
      returnAtIso: null,
      timezone: tz,
      isExpired: false
    };
  }

  if (hasValidTime) {
    const utcMs = zonedDateTimeToUtcMs(cleanDate, cleanTime, tz);
    if (utcMs !== null && Number.isFinite(utcMs)) {
      return {
        hasDate: true,
        hasExactTime: true,
        returnAtMs: utcMs,
        returnAtIso: new Date(utcMs).toISOString(),
        timezone: tz,
        isExpired: utcMs <= nowMs
      };
    }
  }

  const todayInTz = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(nowMs));

  return {
    hasDate: true,
    hasExactTime: false,
    returnAtMs: null,
    returnAtIso: null,
    timezone: tz,
    isExpired: cleanDate < todayInTz
  };
}

function getMaintenanceLifecycleState(maintenance = {}, nowMs = Date.now()) {
  const m = maintenance && typeof maintenance === 'object' ? maintenance : {};
  const enabled = parseBooleanFlag(m.enabled, false);
  const autoDisableAtReturn = parseBooleanFlag(m.autoDisableAtReturn, false);
  const sched = computeScheduledReturnTimestamp(m, nowMs);

  let state = 'disabled';
  if (enabled) {
    if (!sched.hasDate) {
      state = 'indefinite';
    } else if (autoDisableAtReturn) {
      if (!sched.hasExactTime || sched.returnAtMs === null) {
        state = 'indefinite_missing_time';
      } else if (sched.returnAtMs <= nowMs) {
        state = 'expired_auto_reopen';
      } else {
        state = 'scheduled_auto_reopen';
      }
    } else if (sched.isExpired) {
      state = 'expired_manual';
    } else {
      state = 'scheduled_manual';
    }
  }

  return {
    state,
    enabled,
    autoDisableAtReturn,
    hasDate: sched.hasDate,
    hasExactTime: sched.hasExactTime,
    returnAtMs: sched.returnAtMs,
    returnAtIso: sched.returnAtIso,
    timezone: sched.timezone,
    isExpired: sched.isExpired,
    autoReopenDue: Boolean(enabled && autoDisableAtReturn && sched.hasExactTime && sched.returnAtMs !== null && nowMs >= sched.returnAtMs)
  };
}

function normalizeMaintenanceSettings(rawPatch = {}, existing = {}, { strict = false, fallbackEmail = '' } = {}) {
  const base = {
    ...DEFAULT_MAINTENANCE_SETTINGS,
    ...(existing && typeof existing === 'object' ? existing : {})
  };
  if (existing && !Object.prototype.hasOwnProperty.call(existing, 'contactEmail')) {
    base.contactEmail = sanitizeSafeEmail(fallbackEmail, { strict: false }) || DEFAULT_MAINTENANCE_SETTINGS.contactEmail;
  }

  const patch = rawPatch && typeof rawPatch === 'object' ? rawPatch : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(patch, k);

  const enabled = has('enabled') ? parseBooleanFlag(patch.enabled, false) : parseBooleanFlag(base.enabled, false);
  const statusLabel = clampString(has('statusLabel') ? patch.statusLabel : base.statusLabel, 80);
  const heading = clampString(has('heading') ? patch.heading : base.heading, 140);
  const message = clampString(has('message') ? patch.message : base.message, 600);
  const supportingText = clampString(has('supportingText') ? patch.supportingText : base.supportingText, 600);
  const smallNote = clampString(has('smallNote') ? patch.smallNote : base.smallNote, 240);
  const teamSignInLabel = clampString(has('teamSignInLabel') ? patch.teamSignInLabel : base.teamSignInLabel, 50);

  let returnDate = clampString(has('returnDate') ? patch.returnDate : base.returnDate, 20);
  let returnTime = clampString(has('returnTime') ? patch.returnTime : base.returnTime, 10);
  let returnTimezone = clampString(has('returnTimezone') ? patch.returnTimezone : base.returnTimezone, 80) || 'UTC';

  if (returnDate && !isValidCalendarDate(returnDate)) {
    if (strict) throw createBadRequestError('Expected return date must be a valid YYYY-MM-DD calendar date.');
    returnDate = '';
  }

  if (returnTime && !isValidClockTime(returnTime)) {
    if (strict) throw createBadRequestError('Expected return time must be in valid 24-hour HH:MM format.');
    returnTime = '';
  }

  if (returnTime && !returnDate) {
    if (strict) throw createBadRequestError('Please specify an expected return date along with the return time.');
    returnTime = '';
  }

  if (!isValidTimeZone(returnTimezone)) {
    if (strict) throw createBadRequestError(`Invalid IANA timezone "${returnTimezone}".`);
    returnTimezone = 'UTC';
  } else {
    returnTimezone = canonicalizeTimeZone(returnTimezone, 'UTC');
  }

  const showReturnEstimate = has('showReturnEstimate')
    ? parseBooleanFlag(patch.showReturnEstimate, false)
    : parseBooleanFlag(base.showReturnEstimate, false);

  const showCountdown = has('showCountdown')
    ? parseBooleanFlag(patch.showCountdown, false)
    : parseBooleanFlag(base.showCountdown, false);

  const autoDisableAtReturn = has('autoDisableAtReturn')
    ? parseBooleanFlag(patch.autoDisableAtReturn, false)
    : parseBooleanFlag(base.autoDisableAtReturn, false);

  const scheduleMeta = computeScheduledReturnTimestamp({
    returnDate,
    returnTime,
    returnTimezone
  });

  const contactEmail = has('contactEmail')
    ? sanitizeSafeEmail(patch.contactEmail, { strict })
    : sanitizeSafeEmail(base.contactEmail, { strict: false });

  const contactLink = has('contactLink')
    ? sanitizeMaintenanceLink(patch.contactLink, { strict })
    : sanitizeMaintenanceLink(base.contactLink, { strict: false });

  const contactLinkLabel = clampString(
    has('contactLinkLabel') ? patch.contactLinkLabel : base.contactLinkLabel,
    60
  );

  const illustrationUrl = has('illustrationUrl')
    ? sanitizeMaintenanceIllustrationUrl(patch.illustrationUrl, { strict })
    : sanitizeMaintenanceIllustrationUrl(base.illustrationUrl, { strict: false });

  const illustrationAlt = clampString(
    has('illustrationAlt') ? patch.illustrationAlt : base.illustrationAlt,
    140
  );

  const enabledBy = clampString(has('enabledBy') ? patch.enabledBy : base.enabledBy, 120);
  const enabledAt = clampString(has('enabledAt') ? patch.enabledAt : base.enabledAt, 40);
  const scheduleUpdatedBy = clampString(has('scheduleUpdatedBy') ? patch.scheduleUpdatedBy : base.scheduleUpdatedBy, 120);
  const scheduleUpdatedAt = clampString(has('scheduleUpdatedAt') ? patch.scheduleUpdatedAt : base.scheduleUpdatedAt, 40);
  const lastReopenedAt = clampString(has('lastReopenedAt') ? patch.lastReopenedAt : base.lastReopenedAt, 40);
  const rawReopenMode = has('lastReopenedMode') ? patch.lastReopenedMode : base.lastReopenedMode;
  const lastReopenedMode = rawReopenMode === 'automatic' || rawReopenMode === 'manual' ? rawReopenMode : null;
  const lastReopenedBy = clampString(has('lastReopenedBy') ? patch.lastReopenedBy : base.lastReopenedBy, 120);

  return {
    enabled,
    statusLabel,
    heading,
    message,
    supportingText,
    smallNote,
    showReturnEstimate,
    returnDate,
    returnTime,
    returnTimezone,
    showCountdown,
    autoDisableAtReturn,
    returnAtMs: scheduleMeta.returnAtMs,
    returnAtIso: scheduleMeta.returnAtIso,
    enabledBy,
    enabledAt,
    scheduleUpdatedBy,
    scheduleUpdatedAt,
    lastReopenedAt,
    lastReopenedMode,
    lastReopenedBy,
    contactEmail,
    contactLink,
    contactLinkLabel,
    illustrationUrl,
    illustrationAlt,
    teamSignInLabel
  };
}

function getPublicMaintenanceView(settings = {}, nowMs = Date.now()) {
  const normalized = normalizeMaintenanceSettings(
    settings.maintenance || {},
    settings.maintenance || {},
    { strict: false, fallbackEmail: settings.contactInfo?.email || '' }
  );

  const statusLabel = normalized.statusLabel || DEFAULT_MAINTENANCE_SETTINGS.statusLabel;
  const heading = normalized.heading || DEFAULT_MAINTENANCE_SETTINGS.heading;
  const message = normalized.message || DEFAULT_MAINTENANCE_SETTINGS.message;
  const teamSignInLabel = normalized.teamSignInLabel || DEFAULT_MAINTENANCE_SETTINGS.teamSignInLabel;

  const estimateDetails = normalized.showReturnEstimate
    ? formatZonedReturnDetails(normalized.returnDate, normalized.returnTime, normalized.returnTimezone, nowMs)
    : {
        hasDate: false,
        hasTime: false,
        returnAtMs: null,
        returnAtIso: null,
        formattedDate: '',
        formattedTime: '',
        tzShort: '',
        formattedFull: '',
        isExpired: false
      };

  const canShowEstimate = Boolean(normalized.showReturnEstimate && estimateDetails.hasDate);
  const canShowCountdown = Boolean(canShowEstimate && normalized.showCountdown && estimateDetails.hasTime && estimateDetails.returnAtMs !== null);

  let retryAfterSeconds = null;
  if (canShowEstimate && estimateDetails.returnAtMs !== null && estimateDetails.returnAtMs > nowMs) {
    const diffSec = Math.ceil((estimateDetails.returnAtMs - nowMs) / 1000);
    retryAfterSeconds = Math.max(1, Math.min(diffSec, 2592000));
  }

  return {
    enabled: normalized.enabled,
    statusLabel,
    heading,
    message,
    supportingText: normalized.supportingText,
    smallNote: normalized.smallNote,
    showReturnEstimate: canShowEstimate,
    autoDisableAtReturn: normalized.autoDisableAtReturn,
    returnDate: canShowEstimate ? normalized.returnDate : '',
    returnTime: canShowEstimate ? normalized.returnTime : '',
    returnTimezone: normalized.returnTimezone,
    returnAtMs: canShowEstimate ? estimateDetails.returnAtMs : null,
    returnAtIso: canShowEstimate ? estimateDetails.returnAtIso : null,
    formattedDate: canShowEstimate ? estimateDetails.formattedDate : '',
    formattedTime: canShowEstimate ? estimateDetails.formattedTime : '',
    tzShort: canShowEstimate ? estimateDetails.tzShort : '',
    formattedFull: canShowEstimate ? estimateDetails.formattedFull : '',
    isExpired: canShowEstimate ? estimateDetails.isExpired : false,
    showCountdown: canShowCountdown,
    retryAfterSeconds,
    contactEmail: normalized.contactEmail,
    contactLink: normalized.contactLink,
    contactLinkLabel: normalized.contactLinkLabel || (normalized.contactLink ? 'Support & Updates' : ''),
    illustrationUrl: normalized.illustrationUrl,
    illustrationAlt: normalized.illustrationAlt || `${settings.siteName || 'GEEOOH'} maintenance visual`,
    teamSignInLabel
  };
}

module.exports = {
  DEFAULT_MAINTENANCE_SETTINGS,
  parseBooleanFlag,
  isValidTimeZone,
  canonicalizeTimeZone,
  isValidCalendarDate,
  isValidClockTime,
  zonedDateTimeToUtcMs,
  formatZonedReturnDetails,
  computeScheduledReturnTimestamp,
  getMaintenanceLifecycleState,
  sanitizeSafeEmail,
  sanitizeMaintenanceLink,
  sanitizeMaintenanceIllustrationUrl,
  normalizeMaintenanceSettings,
  getPublicMaintenanceView
};
