const fs = require('fs');
const path = require('path');

const UPLOADS_CANDIDATE_ROOTS = [
  path.resolve(__dirname, '../uploads'),
  path.resolve(__dirname, '../../uploads')
];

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
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.webm': 'audio/webm',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/x-m4a',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4'
  };
  return map[ext] || 'application/octet-stream';
}

async function persistUploadedFileToMongo({ filePath, filename, scope = 'public', mimeType = '', originalName = '', size = 0, uploaderEmail = '' } = {}) {
  const Model = getUploadedFileModel();
  const cleanName = sanitizeFilename(filename);
  if (!Model || !cleanName || !isMongoReady()) return false;
  try {
    const maxMongoBytes = 10 * 1024 * 1024;
    if (!filePath || !fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxMongoBytes) return false;
    const buf = fs.readFileSync(filePath);
    await Model.findOneAndUpdate(
      { filename: cleanName },
      {
        $set: {
          filename: cleanName,
          scope: ['public', 'team', 'media'].includes(scope) ? scope : 'public',
          mimeType: String(mimeType || inferMimeFromFilename(cleanName)).split(';')[0].trim().toLowerCase(),
          originalName: String(originalName || cleanName).slice(0, 180),
          size: Number(size || stat.size),
          data: buf,
          uploaderEmail: String(uploaderEmail || '').trim().toLowerCase()
        }
      },
      { upsert: true, new: true }
    );
    return true;
  } catch (_) {
    return false;
  }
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

async function getStoredFileBuffer({ scope = 'public', filename = '' } = {}) {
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

  const Model = getUploadedFileModel();
  if (Model && isMongoReady()) {
    try {
      const doc = await Model.findOne({ filename: cleanName, scope: cleanScope }).lean();
      if (doc && doc.data) {
        const buffer = Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
        if (buffer.length > 0) {
          return {
            buffer,
            mimeType: doc.mimeType || inferMimeFromFilename(cleanName),
            originalName: doc.originalName || cleanName,
            filePath: null,
            source: 'mongodb'
          };
        }
      }
    } catch (_) {}
  }

  return null;
}

const VISION_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

async function readChatAttachmentForVision(fileUrl, fallbackMime = '') {
  const raw = String(fileUrl || '').trim();
  if (!raw) return null;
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

  const resolved = await getStoredFileBuffer({ scope, filename });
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
  persistUploadedFileToMongo,
  findDiskUploadPath,
  getStoredFileBuffer,
  readChatAttachmentForVision
};
