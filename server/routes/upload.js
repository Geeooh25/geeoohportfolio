const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const cmsStore = require('../services/cmsStoreService');
const {
  validateUploadedFile,
  cleanupUploadedFiles,
  unlinkSilently
} = require('../services/uploadValidationService');
const { persistUploadedFile } = require('../services/uploadedFileService');

const router = express.Router();

const UPLOADS_BASE_DIR = fs.existsSync(path.resolve(__dirname, '../uploads'))
  ? path.resolve(__dirname, '../uploads')
  : path.resolve(__dirname, '../../uploads');
const UPLOAD_PUBLIC_DIR = path.join(UPLOADS_BASE_DIR, 'public');
const UPLOAD_MEDIA_DIR = path.join(UPLOADS_BASE_DIR, 'media');
[UPLOAD_PUBLIC_DIR, UPLOAD_MEDIA_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/wave'
]);

const ALLOWED_ADMIN_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v'
]);

const VIDEO_EXT_TO_MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.m4v': 'video/x-m4v'
};

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.mp4',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
  'video/x-m4v': '.m4v'
};

function resolveMimeForFilter(file, allowVideo) {
  let cleanMime = String(file?.mimetype || '').split(';')[0].trim().toLowerCase();
  if (allowVideo && (!cleanMime || cleanMime === 'application/octet-stream')) {
    const ext = path.extname(file?.originalname || '').toLowerCase();
    if (VIDEO_EXT_TO_MIME[ext]) cleanMime = VIDEO_EXT_TO_MIME[ext];
  }
  return cleanMime;
}

function makeUploader(destDir, options = {}) {
  const { allowVideo = false, maxFileSize = 10 * 1024 * 1024 } = options;
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, destDir),
      filename: (_req, file, cb) => {
        const cleanMime = resolveMimeForFilter(file, allowVideo);
        const safeExt =
          MIME_TO_EXT[cleanMime] ||
          path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') ||
          '.bin';
        cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
      }
    }),
    limits: { fileSize: maxFileSize },
    fileFilter: (_req, file, cb) => {
      const cleanMime = resolveMimeForFilter(file, allowVideo);
      const ok = ALLOWED_MIME_TYPES.has(cleanMime) || (allowVideo && ALLOWED_ADMIN_VIDEO_MIME_TYPES.has(cleanMime));
      if (!ok) {
        return cb(
          new Error(
            allowVideo
              ? 'Unsupported file type. Allowed: images, video (MP4/WebM/MOV/OGV), audio, PDF, DOC, TXT.'
              : 'Unsupported file type. Allowed: images, audio voice notes, PDF, DOC, TXT.'
          )
        );
      }
      cb(null, true);
    }
  });
}

const publicUpload = makeUploader(UPLOAD_PUBLIC_DIR, { allowVideo: false, maxFileSize: 10 * 1024 * 1024 });
const mediaUpload = makeUploader(UPLOAD_MEDIA_DIR, { allowVideo: true, maxFileSize: 50 * 1024 * 1024 });

router.post('/public', (req, res) => {
  publicUpload.single('file')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file provided' });
    }
    const check = validateUploadedFile(req.file, { allowVideo: false });
    if (!check.ok) {
      return res.status(400).json({ success: false, message: check.message });
    }
    const persisted = await persistUploadedFile({
      filePath: req.file.path,
      filename: req.file.filename,
      scope: 'public',
      mimeType: check.mimeType || req.file.mimetype,
      originalName: req.file.originalname,
      size: check.size
    });
    return res.status(200).json({
      success: true,
      url: persisted.url,
      localUrl: persisted.localUrl,
      storage: persisted.storage,
      filename: req.file.originalname,
      mimeType: check.mimeType || req.file.mimetype,
      size: check.size
    });
  });
});

router.post('/resume', requireRole('admin', 'editor'), (req, res) => {
  mediaUpload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    const file = req.file;
    if (!file) return res.status(400).json({ success: false, message: 'No PDF résumé file provided' });
    const check = validateUploadedFile(file, { requireMime: 'application/pdf' });
    if (!check.ok) {
      return res.status(400).json({ success: false, message: 'Résumé must be a valid non-empty PDF file (.pdf).' });
    }
    const targetPath = path.join(UPLOADS_BASE_DIR, 'resume.pdf');
    try {
      fs.copyFileSync(file.path, targetPath);
      await persistUploadedFile({
        filePath: targetPath,
        filename: 'resume.pdf',
        scope: 'media',
        mimeType: 'application/pdf',
        originalName: file.originalname || 'resume.pdf',
        size: check.size,
        uploaderEmail: req.user?.email || ''
      });
    } finally {
      unlinkSilently(file.path);
    }
    const asset = cmsStore.recordMediaAsset(
      {
        filename: 'resume.pdf',
        originalName: file.originalname || 'resume.pdf',
        url: '/api/v1/public/resume',
        mimeType: 'application/pdf',
        size: check.size,
        category: 'resume'
      },
      req.user
    );
    return res.status(200).json({ success: true, url: '/api/v1/public/resume', asset });
  });
});

router.post('/:category', requireRole('admin', 'editor'), (req, res) => {
  mediaUpload.any()(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
    if (!files.length) return res.status(400).json({ success: false, message: 'No file provided' });

    const validated = [];
    for (const f of files) {
      const check = validateUploadedFile(f, { allowVideo: true });
      if (!check.ok) {
        cleanupUploadedFiles(files);
        return res.status(400).json({ success: false, message: check.message });
      }
      validated.push({ file: f, size: check.size, mimeType: check.mimeType || f.mimetype });
    }

    const cat = String(req.params.category || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'general';
    const assets = [];
    for (const { file: f, size, mimeType } of validated) {
      const persisted = await persistUploadedFile({
        filePath: f.path,
        filename: f.filename,
        scope: 'media',
        mimeType,
        originalName: f.originalname,
        size,
        uploaderEmail: req.user?.email || req.user?.sub || ''
      });
      assets.push(
        cmsStore.recordMediaAsset(
          {
            filename: f.filename,
            originalName: f.originalname,
            url: persisted.url,
            localUrl: persisted.localUrl,
            storage: persisted.storage,
            mimeType,
            size,
            category: cat
          },
          req.user
        )
      );
    }
    return res.status(200).json({
      success: true,
      url: assets[0].url,
      urls: assets.map((a) => a.url),
      asset: assets[0],
      assets
    });
  });
});

router.post('/', requireRole('admin', 'editor'), (req, res) => {
  mediaUpload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ success: false, message: 'No file provided' });
    const check = validateUploadedFile(req.file, { allowVideo: true });
    if (!check.ok) {
      return res.status(400).json({ success: false, message: check.message });
    }
    const persisted = await persistUploadedFile({
      filePath: req.file.path,
      filename: req.file.filename,
      scope: 'media',
      mimeType: check.mimeType || req.file.mimetype,
      originalName: req.file.originalname,
      size: check.size,
      uploaderEmail: req.user?.email || req.user?.sub || ''
    });
    const asset = cmsStore.recordMediaAsset(
      {
        filename: req.file.filename,
        originalName: req.file.originalname,
        url: persisted.url,
        localUrl: persisted.localUrl,
        storage: persisted.storage,
        mimeType: check.mimeType || req.file.mimetype,
        size: check.size,
        category: 'general'
      },
      req.user
    );
    return res.status(200).json({ success: true, url: asset.url, asset });
  });
});

module.exports = router;
