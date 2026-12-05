const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { requireRole } = require('../middleware/auth');
const cmsStore = require('../services/cmsStoreService');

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
  'audio/wave': '.wav'
};

function makeUploader(destDir) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, destDir),
      filename: (_req, file, cb) => {
        const cleanMime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
        const safeExt =
          MIME_TO_EXT[cleanMime] ||
          path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') ||
          '.bin';
        cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
      }
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const cleanMime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(cleanMime)) {
        return cb(new Error('Unsupported file type. Allowed: images, audio voice notes, PDF, DOC, TXT.'));
      }
      cb(null, true);
    }
  });
}

const publicUpload = makeUploader(UPLOAD_PUBLIC_DIR);
const mediaUpload = makeUploader(UPLOAD_MEDIA_DIR);

router.post('/public', (req, res) => {
  publicUpload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file provided' });
    }
    if (!req.file.size) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
      return res.status(400).json({ success: false, message: 'Uploaded file is empty' });
    }
    return res.status(200).json({
      success: true,
      url: `/uploads/public/${req.file.filename}`,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size
    });
  });
});

router.post('/resume', requireRole('admin', 'editor'), (req, res) => {
  mediaUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    const file = req.file;
    if (!file) return res.status(400).json({ success: false, message: 'No PDF résumé file provided' });
    if (file.mimetype !== 'application/pdf') {
      try { fs.unlinkSync(file.path); } catch (_) {}
      return res.status(400).json({ success: false, message: 'Résumé must be a PDF file (.pdf).' });
    }
    const targetPath = path.join(UPLOADS_BASE_DIR, 'resume.pdf');
    fs.copyFileSync(file.path, targetPath);
    const asset = cmsStore.recordMediaAsset(
      {
        filename: 'resume.pdf',
        originalName: file.originalname || 'resume.pdf',
        url: '/api/v1/public/resume',
        mimeType: 'application/pdf',
        size: file.size,
        category: 'resume'
      },
      req.user
    );
    return res.status(200).json({ success: true, url: '/api/v1/public/resume', asset });
  });
});

router.post('/:category', requireRole('admin', 'editor'), (req, res) => {
  mediaUpload.any()(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
    if (!files.length) return res.status(400).json({ success: false, message: 'No file provided' });

    const cat = String(req.params.category || 'general').replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'general';
    const assets = files.map((f) =>
      cmsStore.recordMediaAsset(
        {
          filename: f.filename,
          originalName: f.originalname,
          url: `/uploads/media/${f.filename}`,
          mimeType: f.mimetype,
          size: f.size,
          category: cat
        },
        req.user
      )
    );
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
  mediaUpload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ success: false, message: 'No file provided' });
    const asset = cmsStore.recordMediaAsset(
      {
        filename: req.file.filename,
        originalName: req.file.originalname,
        url: `/uploads/media/${req.file.filename}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
        category: 'general'
      },
      req.user
    );
    return res.status(200).json({ success: true, url: asset.url, asset });
  });
});

module.exports = router;
