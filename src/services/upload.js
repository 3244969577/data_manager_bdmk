const fs = require('fs');
const path = require('path');
const multer = require('multer');
require('dotenv').config();

const STORAGE_DIR = path.resolve(process.env.STORAGE_DIR || './storage');
const ATTACH_DIR = path.join(STORAGE_DIR, 'attachments');
fs.mkdirSync(ATTACH_DIR, { recursive: true });

function safeFileName(s) {
  return String(s || 'file').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 100);
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) { cb(null, ATTACH_DIR); },
  filename: function (req, file, cb) {
    const orig = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const disk = Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '_' + safeFileName(orig);
    file.safeOriginalName = orig;
    cb(null, disk);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024 }
});

function toAttachmentRow(file, equipmentId) {
  return {
    equipment_id: equipmentId,
    original_name: file.safeOriginalName || file.originalname,
    disk_name: file.filename,
    storage_path: 'attachments/' + file.filename,
    mime_type: file.mimetype || '',
    file_size: file.size || 0
  };
}

function removeStoredFiles(paths) {
  for (const p of paths || []) {
    if (!p) continue;
    const full = path.join(STORAGE_DIR, p);
    if (!full.startsWith(STORAGE_DIR)) continue;
    try { fs.unlinkSync(full); } catch (e) {}
  }
}

module.exports = { upload, STORAGE_DIR, ATTACH_DIR, safeFileName, toAttachmentRow, removeStoredFiles };
