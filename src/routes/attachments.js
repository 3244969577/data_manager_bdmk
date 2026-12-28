const path = require('path');
const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');
const { upload, STORAGE_DIR, removeStoredFiles } = require('../services/upload');
const { saveAttachments } = require('../services/attachmentOps');

const router = express.Router();
router.use(requireAuth);

router.post('/', upload.single('file'), asyncHandler(async (req, res) => {
  const equipmentId = Number(req.body && req.body.equipment_id);
  const ownerId = req.user.id;
  if (!equipmentId || !req.file) throw new AppError(40001, '请提供设备ID与上传文件');
  const [exist] = await pool.query('SELECT id FROM equipment WHERE id = ? AND owner_id = ?', [equipmentId, ownerId]);
  if (!exist[0]) {
    removeStoredFiles(['attachments/' + req.file.filename]);
    throw new AppError(40401, '设备记录不存在', 404);
  }
  const rows = await saveAttachments(pool, [req.file], equipmentId);
  ok(res, {
    id: rows[0].id, originalName: rows[0].original_name, diskName: rows[0].disk_name,
    storagePath: rows[0].storage_path, mimeType: rows[0].mime_type,
    fileSize: rows[0].file_size, url: '/attachments/' + rows[0].id + '/download'
  }, '附件已上传');
}));

router.get('/:id/download', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT a.* FROM attachments a JOIN equipment e ON e.id = a.equipment_id ' +
    'WHERE a.id = ? AND e.owner_id = ?',
    [Number(req.params.id), req.user.id]
  );
  const a = rows[0];
  if (!a) throw new AppError(40401, '附件不存在', 404);
  const full = path.join(STORAGE_DIR, a.storage_path);
  if (!full.startsWith(STORAGE_DIR)) throw new AppError(40301, '非法文件路径', 403);
  const fname = encodeURIComponent(a.original_name);
  res.setHeader('Content-Type', a.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition',
    (req.query.download === '1' ? 'attachment' : 'inline') + "; filename*=UTF-8''" + fname);
  res.sendFile(full);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT a.* FROM attachments a JOIN equipment e ON e.id = a.equipment_id ' +
    'WHERE a.id = ? AND e.owner_id = ?',
    [Number(req.params.id), req.user.id]
  );
  const a = rows[0];
  if (!a) throw new AppError(40401, '附件不存在', 404);
  await pool.query('DELETE FROM attachments WHERE id = ?', [a.id]);
  const full = path.join(STORAGE_DIR, a.storage_path);
  if (full.startsWith(STORAGE_DIR)) { try { require('fs').unlinkSync(full); } catch (e) {} }
  ok(res, null, '已移除附件');
}));

module.exports = router;
