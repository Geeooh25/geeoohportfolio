const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const UPLOADS_CANDIDATE_ROOTS = [
  path.resolve(__dirname, '../uploads'),
  path.resolve(__dirname, '../../uploads')
];

const MIRROR_INDEX_FILE = path.resolve(__dirname, '../../data/upload-mirrors.json');
let mirrorCache = null;

function isMongoReady() {
  try {
    const mongoose = require('mongoose');
    return Boolean(mongoose.connection && mongoose.connection.readyState === 1);
  } catch (_) {
    return false;
  }
}

function getUploadedFileModel() {
  try {
    return require('../models/UploadedFile');
  } catch (_) {
    return null;
  }
}

function sanitizeFilename(raw) {
  const base = path.basename(String(raw || '').split('?')[0].trim());
  if (!base || base === '.' || base === '..' || base.includes('\0') || base.includes('/') || base.includes('\\')) {
    return '';
  }
  return base;
}

function inferMimeFromFilename(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const map = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.webm': 'audio/webm',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/x-m4a',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.ogv': 'video/ogg',
    '.m4v': 'video/x-m4v'
  };
  return map[ext] || 'application/octet-stream';
}

function getCloudinaryConfig() {
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function isCloudinaryConfigured() {
  return Boolean(getCloudinaryConfig());
}

function loadMirrorIndex() {
  if (mirrorCache) return mirrorCache;
  try {
    if (fs.existsSync(MIRROR_INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MIRROR_INDEX_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        mirrorCache = parsed;
        return mirrorCache;
      }
    }
  } catch (_) {}
  mirrorCache = {};
  return mirrorCache;
}

function saveMirrorEntry(scope, filename, entry) {
  try {
    const map = loadMirrorIndex();
    const key = `${scope}/${filename}`;
    map[key] = {
      url: String(entry.url || ''),
      publicId: String(entry.publicId || ''),
      mimeType: String(entry.mimeType || ''),
      size: Number(entry.size || 0),
      updatedAt: new Date().toISOString()
    };
    const dir = path.dirname(MIRROR_INDEX_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(MIRROR_INDEX_FILE, JSON.stringify(map, null, 2), 'utf8');
  } catch (_) {}
}

function getMirrorEntry(scope, filename) {
  const map = loadMirrorIndex();
  const key = `${scope}/${filename}`;
  return map[key] || null;
}

async function uploadToCloudinary({ buffer, filename, scope = 'public', mimeType = '' }) {
  const cfg = getCloudinaryConfig();
  if (!cfg || !buffer || !buffer.length) return null;
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const cleanScope = ['public', 'team', 'media'].includes(scope) ? scope : 'public';
    const folder = `geeooh-portfolio/${cleanScope}`;
    const stem = path.basename(filename, path.extname(filename)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const publicId = stem || `file_${timestamp}`;

    const signBase = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${cfg.apiSecret}`;
    const signature = crypto.createHash('sha1').update(signBase).digest('hex');

    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
    form.append('file', blob, filename);
    form.append('api_key', cfg.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('public_id', publicId);
    form.append('signature', signature);

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/auto/upload`;
    const res = await fetch(endpoint, { method: 'POST', body: form });
    if (!res.ok) {
      return null;
    }
    const json = await res.json();
    const secureUrl = String(json?.secure_url || json?.url || '').trim();
    if (!secureUrl) return null;
    return {
      url: secureUrl,
      publicId: String(json?.public_id || `${folder}/${publicId}`),
      bytes: Number(json?.bytes || buffer.length)
    };
  } catch (err) {
    console.warn('[uploadedFileService] Cloudinary upload failed cleanly (falling back to Mongo/disk):', err?.message || err);
    return null;
  }
}

async function persistUploadedFile({
  filePath,
  buffer: rawBuffer = null,
  filename,
  scope = 'public',
  mimeType = '',
  originalName = '',
  size = 0,
  uploaderEmail = ''
} = {}) {
  const cleanScope = ['public', 'team', 'media'].includes(scope) ? scope : 'public';
  const cleanName = sanitizeFilename(filename);
  const localUrl =
    cleanScope === 'team'
      ? `/api/v1/comms/team/uploads/${encodeURIComponent(cleanName)}`
      : `/uploads/${cleanScope}/${encodeURIComponent(cleanName)}`;

  if (!cleanName) {
    return { ok: false, url: localUrl, localUrl, cloudinaryUrl: '', storage: 'disk' };
  }

  let buf = rawBuffer && Buffer.isBuffer(rawBuffer) ? rawBuffer : null;
  let actualSize = Number(size || (buf ? buf.length : 0));
  if (!buf && filePath && fs.existsSync(filePath)) {
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.size > 0) {
        buf = fs.readFileSync(filePath);
        actualSize = Number(size || stat.size);
      }
    } catch (_) {}
  }

  const normalizedMime = String(mimeType || inferMimeFromFilename(cleanName)).split(';')[0].trim().toLowerCase();

  let cloudResult = null;
  if (buf && isCloudinaryConfigured()) {
    cloudResult = await uploadToCloudinary({
      buffer: buf,
      filename: cleanName,
      scope: cleanScope,
      mimeType: normalizedMime
    });
    if (cloudResult?.url) {
      saveMirrorEntry(cleanScope, cleanName, {
        url: cloudResult.url,
        publicId: cloudResult.publicId,
        mimeType: normalizedMime,
        size: actualSize
      });
    }
  }

  let mongoSaved = false;
  const Model = getUploadedFileModel();
  const maxMongoBytes = 12 * 1024 * 1024;
  if (Model && isMongoReady() && buf && buf.length > 0 && buf.length <= maxMongoBytes) {
    try {
      await Model.findOneAndUpdate(
        { filename: cleanName },
        {
          $set: {
            filename: cleanName,
            scope: cleanScope,
            mimeType: normalizedMime,
            originalName: String(originalName || cleanName).slice(0, 180),
            size: actualSize,
            data: buf,
            cloudinaryUrl: cloudResult?.url || '',
            cloudinaryPublicId: cloudResult?.publicId || '',
            uploaderEmail: String(uploaderEmail || '').trim().toLowerCase()
          }
        },
        { upsert: true, new: true }
      );
      mongoSaved = true;
    } catch (_) {}
  }

  const publicUrl = cleanScope !== 'team' && cloudResult?.url ? cloudResult.url : localUrl;
  return {
    ok: Boolean(buf && buf.length > 0),
    url: publicUrl,
    localUrl,
    cloudinaryUrl: cloudResult?.url || '',
    cloudinaryPublicId: cloudResult?.publicId || '',
    mongoSaved,
    storage: cloudResult?.url ? 'cloudinary' : mongoSaved ? 'mongodb' : 'disk'
  };
}

async function persistUploadedFileToMongo(opts = {}) {
  const res = await persistUploadedFile(opts);
  return Boolean(res.mongoSaved || res.cloudinaryUrl);
}

function findDiskUploadPath(scope, filename) {
  const cleanScope = ['public', 'team', 'media'].includes(scope) ? scope : '';
  const cleanName = sanitizeFilename(filename);
  if (!cleanScope || !cleanName) return null;
  for (const root of UPLOADS_CANDIDATE_ROOTS) {
    const scopedRoot = path.resolve(root, cleanScope);
    const candidate = path.resolve(scopedRoot, cleanName);
    if (candidate.startsWith(scopedRoot + path.sep) && fs.existsSync(candidate)) {
      try {
        const st = fs.statSync(candidate);
        if (st.isFile() && st.size > 0) return candidate;
      } catch (_) {}
    }
  }
  return null;
}

async function getStoredFileBuffer({ scope = 'public', filename = '', fetchRemote = false } = {}) {
  const cleanScope = ['public', 'team', 'media'].includes(scope) ? scope : 'public';
  const cleanName = sanitizeFilename(filename);
  if (!cleanName) return null;

  const diskPath = findDiskUploadPath(cleanScope, cleanName);
  if (diskPath) {
    try {
      const buffer = fs.readFileSync(diskPath);
      if (buffer && buffer.length > 0) {
        return {
          buffer,
          mimeType: inferMimeFromFilename(cleanName),
          originalName: cleanName,
          filePath: diskPath,
          source: 'disk'
        };
      }
    } catch (_) {}
  }

  let remoteMirrorUrl = '';
  let remoteMime = inferMimeFromFilename(cleanName);

  const Model = getUploadedFileModel();
  if (Model && isMongoReady()) {
    try {
      const doc = await Model.findOne({ filename: cleanName, scope: cleanScope }).lean();
      if (doc) {
        if (doc.mimeType) remoteMime = doc.mimeType;
        if (doc.cloudinaryUrl) remoteMirrorUrl = doc.cloudinaryUrl;
        if (doc.data) {
          const buffer = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
          if (buffer.length > 0) {
            return {
              buffer,
              mimeType: remoteMime,
              originalName: doc.originalName || cleanName,
              filePath: null,
              cloudinaryUrl: remoteMirrorUrl,
              source: 'mongodb'
            };
          }
        }
      }
    } catch (_) {}
  }

  if (!remoteMirrorUrl) {
    const mirror = getMirrorEntry(cleanScope, cleanName);
    if (mirror?.url) {
      remoteMirrorUrl = mirror.url;
      if (mirror.mimeType) remoteMime = mirror.mimeType;
    }
  }

  if (remoteMirrorUrl) {
    if (fetchRemote || cleanScope === 'team') {
      try {
        const res = await fetch(remoteMirrorUrl);
        if (res.ok) {
          const arrBuf = await res.arrayBuffer();
          const buffer = Buffer.from(arrBuf);
          if (buffer.length > 0) {
            return {
              buffer,
              mimeType: res.headers.get('content-type') || remoteMime,
              originalName: cleanName,
              filePath: null,
              redirectUrl: remoteMirrorUrl,
              source: 'cloudinary'
            };
          }
        }
      } catch (_) {}
    }
    return {
      buffer: null,
      redirectUrl: remoteMirrorUrl,
      mimeType: remoteMime,
      originalName: cleanName,
      filePath: null,
      source: 'cloudinary'
    };
  }

  return null;
}

const VISION_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

async function readChatAttachmentForVision(fileUrl, fallbackMime = '') {
  const raw = String(fileUrl || '').trim();
  if (!raw) return null;

  // Direct Cloudinary / HTTPS URL support for AI vision
  if (/^https:\/\/res\.cloudinary\.com\//i.test(raw)) {
    try {
      const res = await fetch(raw);
      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        const buffer = Buffer.from(arrBuf);
        const detectedMime = String(fallbackMime || res.headers.get('content-type') || inferMimeFromFilename(raw))
          .split(';')[0]
          .trim()
          .toLowerCase();
        const isImage = VISION_IMAGE_MIMES.has(detectedMime);
        if (buffer.length > 0 && buffer.length <= 8 * 1024 * 1024) {
          return {
            filename: sanitizeFilename(raw) || 'attachment',
            scope: 'cloudinary',
            mimeType: detectedMime,
            isImage,
            size: buffer.length,
            base64Data: isImage ? buffer.toString('base64') : null
          };
        }
      }
    } catch (_) {}
  }

  let relPath = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      relPath = new URL(raw).pathname;
    } catch (_) {
      return null;
    }
  }
  const m = relPath.match(/^\/uploads\/(public|media)\/([^/?#]+)$/);
  if (!m) return null;
  const scope = m[1];
  const filename = sanitizeFilename(decodeURIComponent(m[2]));
  if (!filename) return null;

  const resolved = await getStoredFileBuffer({ scope, filename, fetchRemote: true });
  if (!resolved || !resolved.buffer) return null;

  const detectedMime = String(fallbackMime || resolved.mimeType || inferMimeFromFilename(filename))
    .split(';')[0]
    .trim()
    .toLowerCase();
  const isImage = VISION_IMAGE_MIMES.has(detectedMime);

  return {
    filename,
    scope,
    mimeType: detectedMime,
    isImage,
    size: resolved.buffer.length,
    base64Data: isImage ? resolved.buffer.toString('base64') : null
  };
}

module.exports = {
  sanitizeFilename,
  inferMimeFromFilename,
  isCloudinaryConfigured,
  persistUploadedFile,
  persistUploadedFileToMongo,
  findDiskUploadPath,
  getStoredFileBuffer,
  readChatAttachmentForVision
};
