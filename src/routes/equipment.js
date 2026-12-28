const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');
const { upload, removeStoredFiles } = require('../services/upload');
const { resolveModelId } = require('../services/matchModel');
const { saveAttachments, deleteAttachmentsByIds, deleteEquipmentFiles } = require('../services/attachmentOps');
const { FROM, SELECT, buildWhere, buildOrder, mapRow, fetchAttachments } = require('../services/equipmentQuery');

const router = express.Router();
router.use(requireAuth);

function maybeMultipart(req, res, next) {
  if (req.is('multipart/form-data')) return upload.any()(req, res, next);
  next();
}

function normDate(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  const m = v.match(/^(\d{4})[.\/](\d{1,2})[.\/](\d{1,2})$/);
  const d = m ? m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0') : v;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new AppError(40001, '日期格式不正确：' + v);
  return d;
}

async function validatePayload(body, conn, ownerId) {
  const name = String(body.name || '').trim();
  const model = String(body.model || '').trim();
  const unit = String(body.unit || '').trim();
  const maker = String(body.maker || '').trim();
  const buyDate = normDate(body.buyDate);
  const useDate = normDate(body.useDate);
  const value = Number(body.value);
  if (!name) throw new AppError(40001, '请填写设备名称');
  if (!model) throw new AppError(40001, '请选择规格型号');
  if (!buyDate) throw new AppError(40001, '请选择购置日期');
  if (useDate && useDate < buyDate) throw new AppError(40001, '使用日期不能早于购置日期');
  if (String(body.value === undefined ? '' : body.value).trim() === '' || !isFinite(value) || value < 0) {
    throw new AppError(40001, '请填写有效的购置价值');
  }
  const modelId = await resolveModelId(conn, ownerId, model);
  if (!modelId) throw new AppError(40001, '请选择设定范围内的规格型号，或先到型号管理新增');
  const [units] = await conn.query('SELECT id FROM units WHERE name = ? AND owner_id = ?', [unit, ownerId]);
  if (!units[0]) throw new AppError(40001, '请选择设定范围内的使用单位');
  let makerId = null;
  if (maker) {
    const [makers] = await conn.query('SELECT id FROM makers WHERE name = ? AND owner_id = ?', [maker, ownerId]);
    if (!makers[0]) throw new AppError(40001, '请选择设定范围内的生产厂家');
    makerId = makers[0].id;
  }
  return {
    owner_id: ownerId, name, model_raw: model, model_id: modelId, value,
    buy_date: buyDate, use_date: useDate || null, unit_id: units[0].id,
    place: String(body.place || '').trim(), maker_id: makerId,
    factory_date: normDate(body.factoryDate) || null,
    factory_no: String(body.factoryNo || '').trim()
  };
}

function parseRemovedIds(body) {
  let v = body.removedAttachmentIds;
  if (Array.isArray(v)) return v.map(Number).filter(Boolean);
  if (typeof v === 'string' && v.trim()) {
    try { const arr = JSON.parse(v); return Array.isArray(arr) ? arr.map(Number).filter(Boolean) : []; } catch (e) { return []; }
  }
  return [];
}

router.get('/', asyncHandler(async (req, res) => {
  const ownerId = req.user.id;
  const { where, params } = buildWhere(req.query, ownerId);
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = [10, 12, 20, 50].includes(Number(req.query.pageSize)) ? Number(req.query.pageSize) : 12;
  const [countRows] = await pool.query('SELECT COUNT(*) AS total ' + FROM + ' WHERE ' + where, params);
  const total = countRows[0].total;
  const [statRows] = await pool.query(
    'SELECT COUNT(*) AS count, COALESCE(SUM(e.value), 0) AS totalValue, ' +
    'COUNT(DISTINCT e.unit_id) AS unitCount, ' +
    '(SELECT COUNT(*) FROM equipment e2 ' +
    ' LEFT JOIN model_catalog mc ON mc.id = e2.model_id ' +
    ' LEFT JOIN model_categories cc ON cc.id = mc.category_id ' +
    ' LEFT JOIN units u ON u.id = e2.unit_id ' +
    ' LEFT JOIN makers mk ON mk.id = e2.maker_id ' +
    ' WHERE EXISTS (SELECT 1 FROM attachments a WHERE a.equipment_id = e2.id) ' +
    ' AND ' + where.replace(/\be\./g, 'e2.') + ') AS withAttachments ' +
    FROM + ' WHERE ' + where,
    params.concat(params)
  );
  const [rows] = await pool.query(
    SELECT + ' ' + FROM + ' WHERE ' + where + ' ' + buildOrder(req.query) + ' LIMIT ? OFFSET ?',
    params.concat([pageSize, (page - 1) * pageSize])
  );
  const list = rows.map(mapRow);
  const attMap = await fetchAttachments(pool, list.map(r => r.id));
  list.forEach(r => { r.attachments = attMap[r.id] || []; });
  ok(res, { list, total, page, pageSize, stats: statRows[0] });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(SELECT + ' ' + FROM + ' WHERE e.id = ? AND e.owner_id = ?', [Number(req.params.id), req.user.id]);
  if (!rows[0]) throw new AppError(40401, '设备记录不存在', 404);
  const item = mapRow(rows[0]);
  const attMap = await fetchAttachments(pool, [item.id]);
  item.attachments = attMap[item.id] || [];
  ok(res, item);
}));

router.post('/', maybeMultipart, asyncHandler(async (req, res) => {
  const ownerId = req.user.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const data = await validatePayload(req.body || {}, conn, ownerId);
    const keys = Object.keys(data);
    const [ret] = await conn.query(
      'INSERT INTO equipment (' + keys.join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')',
      keys.map(k => data[k])
    );
    const id = ret.insertId;
    await saveAttachments(conn, req.files, id);
    await conn.commit();
    const [rows] = await pool.query(SELECT + ' ' + FROM + ' WHERE e.id = ? AND e.owner_id = ?', [id, ownerId]);
    const item = mapRow(rows[0]);
    const attMap = await fetchAttachments(pool, [id]);
    item.attachments = attMap[id] || [];
    ok(res, item, '已登记新设备');
  } catch (e) {
    await conn.rollback();
    removeStoredFiles((req.files || []).map(f => 'attachments/' + f.filename));
    throw e;
  } finally { conn.release(); }
}));

router.put('/:id', maybeMultipart, asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const ownerId = req.user.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [exist] = await conn.query('SELECT id FROM equipment WHERE id = ? AND owner_id = ?', [id, ownerId]);
    if (!exist[0]) throw new AppError(40401, '设备记录不存在', 404);
    const data = await validatePayload(req.body || {}, conn, ownerId);
    delete data.owner_id;
    const keys = Object.keys(data);
    await conn.query(
      'UPDATE equipment SET ' + keys.map(k => k + ' = ?').join(', ') + ' WHERE id = ? AND owner_id = ?',
      keys.map(k => data[k]).concat([id, ownerId])
    );
    const removedPaths = await deleteAttachmentsByIds(conn, parseRemovedIds(req.body || {}), ownerId);
    await saveAttachments(conn, req.files, id);
    await conn.commit();
    removeStoredFiles(removedPaths);
    const [rows] = await pool.query(SELECT + ' ' + FROM + ' WHERE e.id = ? AND e.owner_id = ?', [id, ownerId]);
    const item = mapRow(rows[0]);
    const attMap = await fetchAttachments(pool, [id]);
    item.attachments = attMap[id] || [];
    ok(res, item, '已保存修改');
  } catch (e) {
    await conn.rollback();
    removeStoredFiles((req.files || []).map(f => 'attachments/' + f.filename));
    throw e;
  } finally { conn.release(); }
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const ownerId = req.user.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [exist] = await conn.query('SELECT id FROM equipment WHERE id = ? AND owner_id = ?', [id, ownerId]);
    if (!exist[0]) throw new AppError(40401, '设备记录不存在', 404);
    const removedPaths = await deleteEquipmentFiles(conn, id);
    await conn.query('DELETE FROM equipment WHERE id = ? AND owner_id = ?', [id, ownerId]);
    await conn.commit();
    removeStoredFiles(removedPaths);
    ok(res, null, '已删除设备记录');
  } catch (e) {
    await conn.rollback();
    removeStoredFiles((req.files || []).map(f => 'attachments/' + f.filename));
    throw e;
  } finally { conn.release(); }
}));

router.post('/batch-delete', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  if (!ids.length) throw new AppError(40001, '请选择要删除的记录');
  const ownerId = req.user.id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [owned] = await conn.query('SELECT id FROM equipment WHERE owner_id = ? AND id IN (?)', [ownerId, ids]);
    const ownedIds = owned.map(r => r.id);
    let removedPaths = [];
    for (const id of ownedIds) removedPaths = removedPaths.concat(await deleteEquipmentFiles(conn, id));
    const [ret] = await conn.query('DELETE FROM equipment WHERE owner_id = ? AND id IN (?)', [ownerId, ownedIds.length ? ownedIds : [-1]]);
    await conn.commit();
    removeStoredFiles(removedPaths);
    ok(res, { deleted: ret.affectedRows }, '已删除 ' + ret.affectedRows + ' 条记录');
  } catch (e) {
    await conn.rollback();
    removeStoredFiles((req.files || []).map(f => 'attachments/' + f.filename));
    throw e;
  } finally { conn.release(); }
}));

module.exports = router;
