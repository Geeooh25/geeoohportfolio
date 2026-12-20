const fs = require('fs');

function unlinkSilently(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (_) {}
}

function readHeadBytes(filePath, maxBytes = 512) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

function matchesMagicSignature(buf, mimeType) {
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (!buf || buf.length === 0) return false;

  switch (mime) {
    case 'image/jpeg':
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/png':
      return (
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case 'image/gif': {
      const head = buf.subarray(0, 6).toString('ascii');
      return head === 'GIF87a' || head === 'GIF89a';
    }
    case 'image/webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf': {
      const sample = buf.subarray(0, 32).toString('latin1');
      return /^\s*%PDF-/.test(sample);
    }
    case 'application/msword': {
      const isOle2 =
        buf.length >= 8 &&
        buf[0] === 0xd0 &&
        buf[1] === 0xcf &&
        buf[2] === 0x11 &&
        buf[3] === 0xe0 &&
        buf[4] === 0xa1 &&
        buf[5] === 0xb1 &&
        buf[6] === 0x1a &&
        buf[7] === 0xe1;
      const isRtf = buf.subarray(0, 5).toString('ascii') === '{\\rtf';
      return isOle2 || isRtf;
    }
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06);
    case 'text/plain': {
      for (let i = 0; i < buf.length; i += 1) {
        if (buf[i] === 0x00) return false;
      }
      return true;
    }
    case 'audio/webm':
      return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    case 'audio/ogg':
      return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS';
    case 'audio/mpeg':
    case 'audio/mp3': {
      const isId3 = buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      return isId3 || isFrameSync;
    }
    case 'audio/wav':
    case 'audio/wave':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WAVE'
      );
    case 'audio/mp4':
    case 'audio/x-m4a':
    case 'video/mp4':
    case 'video/quicktime':
    case 'video/x-m4v':
      return buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
    case 'video/webm':
      return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    case 'video/ogg':
      return buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS';
    default:
      return false;
  }
}

function getEffectiveMimeType(file) {
  const rawMime = String(file?.mimetype || '').split(';')[0].trim().toLowerCase();
  if (rawMime && rawMime !== 'application/octet-stream') return rawMime;
  const orig = String(file?.originalname || '').toLowerCase();
  if (orig.endsWith('.mp4')) return 'video/mp4';
  if (orig.endsWith('.m4v')) return 'video/x-m4v';
  if (orig.endsWith('.mov')) return 'video/quicktime';
  if (orig.endsWith('.webm')) return 'video/webm';
  if (orig.endsWith('.ogv')) return 'video/ogg';
  return rawMime;
}

function validateUploadedFile(file, options = {}) {
  const { requireMime = null, allowVideo = false } = options;
  if (!file || !file.path) {
    return { ok: false, message: 'No uploaded file found.' };
  }

  const cleanMime = getEffectiveMimeType(file);
  const isVideo = cleanMime.startsWith('video/');
  if (isVideo && !allowVideo) {
    unlinkSilently(file.path);
    return { ok: false, message: 'Video uploads are not permitted on this endpoint.' };
  }

  const maxBytes = options.maxBytes ?? (isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024);

  if (requireMime && cleanMime !== requireMime) {
    unlinkSilently(file.path);
    return { ok: false, message: `Invalid file MIME type. Expected ${requireMime}.` };
  }

  let stat;
  try {
    stat = fs.statSync(file.path);
  } catch (_) {
    return { ok: false, message: 'Uploaded file could not be read from disk.' };
  }

  if (!stat.isFile() || stat.size <= 0) {
    unlinkSilently(file.path);
    return { ok: false, message: 'Uploaded file is empty (0 bytes).' };
  }

  if (stat.size > maxBytes) {
    unlinkSilently(file.path);
    return { ok: false, message: `File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).` };
  }

  let head;
  try {
    head = readHeadBytes(file.path, 512);
  } catch (_) {
    unlinkSilently(file.path);
    return { ok: false, message: 'Unable to inspect uploaded file header.' };
  }

  if (!matchesMagicSignature(head, cleanMime)) {
    unlinkSilently(file.path);
    return {
      ok: false,
      message: `File contents do not match declared type (${cleanMime || 'unknown'}). Upload rejected.`
    };
  }

  return { ok: true, size: stat.size, mimeType: cleanMime };
}

function cleanupUploadedFiles(files) {
  (Array.isArray(files) ? files : [files]).forEach((f) => {
    if (f && f.path) unlinkSilently(f.path);
  });
}

module.exports = {
  unlinkSilently,
  matchesMagicSignature,
  getEffectiveMimeType,
  validateUploadedFile,
  cleanupUploadedFiles
};
