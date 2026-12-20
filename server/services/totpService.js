const crypto = require('crypto');
const QRCode = require('qrcode');
const { sha256Hex } = require('./authSecurityStore');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const cleaned = String(str || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

function computeHotp(secretBuffer, counter, digits = 6) {
  const counterBuf = Buffer.alloc(8);
  let tmp = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    counterBuf[i] = Number(tmp & 0xffn);
    tmp >>= 8n;
  }
  const hmac = crypto.createHmac('sha1', secretBuffer).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(binCode % mod).padStart(digits, '0');
}

function generateTotpCode(secretBase32, timestampMs = Date.now(), stepSeconds = 30, digits = 6) {
  const keyBuf = base32Decode(secretBase32);
  const step = Math.floor(Math.floor(timestampMs / 1000) / stepSeconds);
  return computeHotp(keyBuf, step, digits);
}

function verifyTotpCode(secretBase32, rawCode, options = {}) {
  const cleaned = String(rawCode || '').replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(cleaned)) {
    return { valid: false, reason: 'format' };
  }
  const stepSeconds = Number(options.stepSeconds) || 30;
  const windowSteps = Number.isFinite(options.window) ? Math.max(0, Math.min(2, Number(options.window))) : 1;
  const nowMs = Number.isFinite(options.timestampMs) ? Number(options.timestampMs) : Date.now();
  const currentStep = Math.floor(Math.floor(nowMs / 1000) / stepSeconds);
  const lastUsedStep = Number.isFinite(options.lastUsedStep) ? Number(options.lastUsedStep) : null;
  const keyBuf = base32Decode(secretBase32);
  if (!keyBuf.length) {
    return { valid: false, reason: 'invalid_secret' };
  }

  const inputBuf = Buffer.from(cleaned, 'utf8');
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;
    const expected = computeHotp(keyBuf, candidateStep, 6);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(expectedBuf, inputBuf)) {
      if (lastUsedStep !== null && candidateStep <= lastUsedStep) {
        return { valid: false, reason: 'replay', step: candidateStep };
      }
      return { valid: true, step: candidateStep };
    }
  }

  return { valid: false, reason: 'mismatch' };
}

function buildOtpAuthUri({ secret, email, issuer = 'GEEOOH Admin' }) {
  const cleanIssuer = String(issuer || 'GEEOOH Admin').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanEmail)}`;
  const params = new URLSearchParams({
    secret,
    issuer: cleanIssuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

async function generateQrSvg(otpauthUri) {
  return QRCode.toString(String(otpauthUri), {
    type: 'svg',
    margin: 2,
    width: 220,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });
}

function generateRecoveryCodes(count = 8) {
  const plain = [];
  const hashes = [];
  for (let i = 0; i < count; i++) {
    let raw = '';
    for (let j = 0; j < 8; j++) {
      const idx = crypto.randomInt(0, RECOVERY_ALPHABET.length);
      raw += RECOVERY_ALPHABET[idx];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plain.push(formatted);
    hashes.push({
      hash: sha256Hex(raw),
      usedAt: null
    });
  }
  return { plain, hashes };
}

module.exports = {
  base32Encode,
  base32Decode,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  generateQrSvg,
  generateRecoveryCodes
};
