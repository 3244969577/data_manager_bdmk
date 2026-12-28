const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');

const router = express.Router();
router.use(requireAuth);

async function getOrCreateCategory(conn, ownerId, systemId, code, label) {
  const [rows] = await conn.query(
    'SELECT id FROM model_categories WHERE owner_id = ? AND system_id = ? AND category_code = ?',
    [ownerId, systemId, code]
  );
  if (rows[0]) return rows[0].id;
  const [ret] = await conn.query(
    'INSERT INTO model_categories (owner_id, system_id, category_code, label) VALUES (?, ?, ?, ?)',
    [ownerId, systemId, code, label || code]
  );
  return ret.insertId;
}

router.get('/models', asyncHandler(async (req, res) => {
  const ownerId = req.user.id;
  const [rows] = await pool.query(
    'SELECT m.id, m.code, m.label, m.system_id, m.category_id, m.pending, ' +
    'c.category_code, c.label AS category_label, ' +
    '(SELECT COUNT(*) FROM equipment e WHERE e.owner_id = m.owner_id AND e.model_id = m.id) AS model_equipment_count, ' +
    '(SELECT COUNT(*) FROM equipment e JOIN model_catalog m2 ON m2.id = e.model_id ' +
    ' JOIN model_categories c2 ON c2.id = m2.category_id ' +
    ' WHERE e.owner_id = ? AND c2.owner_id = m.owner_id ' +
    ' AND c2.system_id = c.system_id AND c2.category_code = c.category_code) AS category_equipment_count ' +
    'FROM model_catalog m JOIN model_categories c ON c.id = m.category_id ' +
    'WHERE m.owner_id = ? ORDER BY m.id',
    [ownerId, ownerId]
  );
  ok(res, rows);
}));

router.post('/models', asyncHandler(async (req, res) => {
  const parsed = z.object({
    code: z.string().trim().min(1),
    label: z.string().trim().optional(),
    systemId: z.enum(['wz', 'yl', 'zj', 'qt']),
    categoryCode: z.string().trim().min(1).optional()
  }).safeParse(req.body || {});
  if (!parsed.success) throw new AppError(40001, '请填写型号代码和所属系统');
  const ownerId = req.user.id;
  const { code, systemId } = parsed.data;
  const label = parsed.data.label || code;
  const categoryCode = parsed.data.categoryCode || code;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const categoryId = await getOrCreateCategory(conn, ownerId, systemId, categoryCode, label);
    const pending = categoryCode === '未分类' ? 1 : 0;
    const [ret] = await conn.query(
      'INSERT INTO model_catalog (owner_id, code, label, system_id, category_id, pending) VALUES (?, ?, ?, ?, ?, ?)',
      [ownerId, code, label, systemId, categoryId, pending]
    );
    await conn.commit();
    ok(res, { id: ret.insertId, code, label, systemId, categoryId, categoryCode, pending }, '已新增型号');
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

router.put('/models/:id', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const ownerId = req.user.id;
  const parsed = z.object({
    label: z.string().trim().min(1),
    systemId: z.enum(['wz', 'yl', 'zj', 'qt']),
    categoryCode: z.string().trim().min(1)
  }).safeParse(req.body || {});
  if (!parsed.success) throw new AppError(40001, '请填写型号名称、所属系统与所属分类');
  const [exist] = await pool.query('SELECT * FROM model_catalog WHERE id = ? AND owner_id = ?', [id, ownerId]);
  if (!exist[0]) throw new AppError(40401, '型号不存在', 404);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const categoryId = await getOrCreateCategory(conn, ownerId, parsed.data.systemId, parsed.data.categoryCode, parsed.data.label);
    const pending = parsed.data.categoryCode === '未分类' ? 1 : 0;
    await conn.query(
      'UPDATE model_catalog SET label = ?, system_id = ?, category_id = ?, pending = ? WHERE id = ? AND owner_id = ?',
      [parsed.data.label, parsed.data.systemId, categoryId, pending, id, ownerId]
    );
    await conn.commit();
    ok(res, { id, label: parsed.data.label, systemId: parsed.data.systemId, categoryCode: parsed.data.categoryCode, pending }, '已更新型号');
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

router.delete('/models/:id', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const ownerId = req.user.id;
  const [rows] = await pool.query(
    'SELECT m.id, m.label, m.system_id, m.category_id, c.category_code, ' +
    '(SELECT COUNT(*) FROM equipment e WHERE e.owner_id = m.owner_id AND e.model_id = m.id) AS cnt ' +
    'FROM model_catalog m JOIN model_categories c ON c.id = m.category_id ' +
    'WHERE m.id = ? AND m.owner_id = ?',
    [id, ownerId]
  );
  const m = rows[0];
  if (!m) throw new AppError(40401, '型号不存在', 404);
  if (m.cnt > 0) throw new AppError(40301, '该型号下仍有 ' + m.cnt + ' 条设备数据，请先删除或调整该型号下的设备', 403, { count: m.cnt });
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM model_catalog WHERE id = ? AND owner_id = ?', [id, ownerId]);
    const [used] = await conn.query('SELECT COUNT(*) AS cnt FROM model_catalog WHERE category_id = ? AND owner_id = ?', [m.category_id, ownerId]);
    if (!used[0].cnt) await conn.query('DELETE FROM model_categories WHERE id = ? AND owner_id = ?', [m.category_id, ownerId]);
    await conn.commit();
    ok(res, null, '已删除型号：' + m.label);
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

function catalogRoutes(kind, table, label) {
  router.get('/' + kind, asyncHandler(async (req, res) => {
    const [rows] = await pool.query('SELECT id, name FROM ' + table + ' WHERE owner_id = ? ORDER BY id', [req.user.id]);
    ok(res, rows);
  }));
  router.post('/' + kind, asyncHandler(async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(1) }).safeParse(req.body || {});
    if (!parsed.success) throw new AppError(40001, '请填写名称');
    const [ret] = await pool.query('INSERT INTO ' + table + ' (owner_id, name) VALUES (?, ?)', [req.user.id, parsed.data.name]);
    ok(res, { id: ret.insertId, name: parsed.data.name }, '已新增' + label);
  }));
  router.delete('/' + kind + '/:id', asyncHandler(async (req, res) => {
    const [ret] = await pool.query('DELETE FROM ' + table + ' WHERE id = ? AND owner_id = ?', [Number(req.params.id), req.user.id]);
    if (!ret.affectedRows) throw new AppError(40401, label + '不存在', 404);
    ok(res, null, '已删除' + label);
  }));
}
catalogRoutes('units', 'units', '使用单位');
catalogRoutes('makers', 'makers', '生产厂家');

module.exports = { router, getOrCreateCategory };
