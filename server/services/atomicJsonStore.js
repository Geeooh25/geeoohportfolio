const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RETRYABLE_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'EXDEV']);
const RETRY_DELAYS_MS = [15, 40, 80, 140];

function sleepSync(ms) {
  const waitMs = Math.max(1, Math.min(Number(ms) || 10, 500));
  try {
    if (typeof SharedArrayBuffer !== 'undefined' && typeof Atomics !== 'undefined') {
      const sab = new SharedArrayBuffer(4);
      const view = new Int32Array(sab);
      Atomics.wait(view, 0, 0, waitMs);
      return;
    }
  } catch (_) {}
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    // bounded short busy fallback only if Atomics is unavailable
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (_) {}
}

function sanitizePersistenceError(err, publicMessage = 'Unable to save application state right now. Please try again.') {
  const wrapped = new Error(publicMessage);
  wrapped.code = 'PERSISTENCE_WRITE_FAILED';
  wrapped.status = 503;
  wrapped.originalCode = err?.code || null;
  return wrapped;
}

/**
 * Atomically writes UTF-8 JSON (or raw string) to `filePath`.
 * - Uses process-unique + nonce `.tmp` paths so rapid concurrent writes never collide.
 * - Retries transient Windows/OneDrive file-lock rename errors (`EPERM`, `EBUSY`, `EACCES`, `EXDEV`).
 * - Falls back cleanly to a verified direct write if rename remains blocked by external AV/OneDrive locks,
 *   while preserving prior data on failure (writing a temporary rollback backup before direct overwrite).
 */
function writeAtomicSync(filePath, data, options = {}) {
  const dir = path.dirname(filePath);
  ensureDir(dir);

  const raw = Boolean(options.raw);
  const mode = options.mode;
  const payload = raw ? String(data ?? '') : JSON.stringify(data, null, 2);
  const nonce = `${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = `${filePath}.${nonce}.tmp`;
  const backupPath = `${filePath}.${nonce}.bak`;

  let wroteTmp = false;
  try {
    const writeOpts = mode ? { encoding: 'utf8', mode } : { encoding: 'utf8' };
    fs.writeFileSync(tmpPath, payload, writeOpts);
    wroteTmp = true;

    let lastRenameErr = null;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        if (mode) {
          try { fs.chmodSync(filePath, mode); } catch (_) {}
        }
        return true;
      } catch (err) {
        lastRenameErr = err;
        if (!RETRYABLE_CODES.has(err?.code)) {
          throw err;
        }
        if (attempt < RETRY_DELAYS_MS.length) {
          sleepSync(RETRY_DELAYS_MS[attempt]);
        }
      }
    }

    // Rename stayed blocked (e.g., Windows Defender / OneDrive file handle lock):
    // Preserve previous file in a short-lived backup, write directly with retry, and verify parse.
    let hadExisting = false;
    try {
      if (fs.existsSync(filePath)) {
        fs.copyFileSync(filePath, backupPath);
        hadExisting = true;
      }
    } catch (_) {}

    let lastDirectErr = lastRenameErr;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      try {
        fs.writeFileSync(filePath, payload, writeOpts);
        if (mode) {
          try { fs.chmodSync(filePath, mode); } catch (_) {}
        }
        if (!raw) {
          JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
        safeUnlink(backupPath);
        return true;
      } catch (directErr) {
        lastDirectErr = directErr;
        if (attempt < RETRY_DELAYS_MS.length && RETRYABLE_CODES.has(directErr?.code)) {
          sleepSync(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        break;
      }
    }

    // Restore prior valid file if direct overwrite left corrupt/partial content
    if (hadExisting && fs.existsSync(backupPath)) {
      try {
        fs.copyFileSync(backupPath, filePath);
      } catch (_) {}
      safeUnlink(backupPath);
    }

    console.error('[atomicJsonStore] Atomic write failed:', {
      file: path.basename(filePath),
      code: lastDirectErr?.code || lastRenameErr?.code || 'WRITE_ERROR',
      message: lastDirectErr?.message || lastRenameErr?.message || 'Unknown write failure'
    });
    throw sanitizePersistenceError(lastDirectErr || lastRenameErr, options.publicErrorMessage);
  } catch (err) {
    if (err && err.code === 'PERSISTENCE_WRITE_FAILED') {
      throw err;
    }
    console.error('[atomicJsonStore] Unexpected persistence failure:', {
      file: path.basename(filePath),
      code: err?.code || 'WRITE_ERROR',
      message: err?.message || 'Unknown write failure'
    });
    throw sanitizePersistenceError(err, options.publicErrorMessage);
  } finally {
    if (wroteTmp) {
      safeUnlink(tmpPath);
    }
    safeUnlink(backupPath);
  }
}

module.exports = {
  writeAtomicSync,
  sanitizePersistenceError,
  RETRYABLE_CODES
};
