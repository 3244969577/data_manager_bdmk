const express = require('express');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const XLSX = require('xlsx');
const dayjs = require('dayjs');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');
const { matchCatalogModel } = require('../services/matchModel');
const { getOrCreateCategory } = require('./catalogs');
const { FROM, SELECT, buildWhere, buildOrder, mapRow, fetchAttachments } = require('../services/equipmentQuery');

const router = express.Router();
router.use(requireAuth);

const uploadMem = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024 }
});

const COL = {
  name: '设备名称', model: '规格型号', value: '购置价值', buyDate: '购置日期',
  useDate: '使用日期', unit: '使用单位', place: '使用地点', maker: '生产厂家',
  factoryDate: '出厂日期', factoryNo: '出厂编号'
};

function parseTable(buffer, filename) {
  if (/\.csv$/i.test(filename)) {
    return parse(buffer, { bom: true, skip_empty_lines: true, relax_column_count: true, columns: false });
  }
  if (/\.xlsx?$/i.test(filename)) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return [];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  }
  throw new AppError(40001, '仅支持 .csv / .xlsx / .xls 文件');
}

function normDate(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  const m = v.match(/^(\d{4})[.\/](\d{1,2})[.\/](\d{1,2})$/);
  const d = m ? m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0') : v;
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
}

function mapRows(rows) {
  const head = (rows[0] || []).map(h => String(h == null ? '' : h).trim());
  const indexes = {};
  for (const k of Object.keys(COL)) indexes[k] = head.indexOf(COL[k]);
  if (indexes.name < 0) throw new AppError(40001, '文件缺少必需列「设备名称」');
  const list = [];
  for (const r of rows.slice(1)) {
    const get = k => indexes[k] >= 0 ? String(r[indexes[k]] == null ? '' : r[indexes[k]]).trim() : '';
    const name = get('name');
    if (!name) continue;
    list.push({
      name,
      model: get('model') || '-',
      value: Number(get('value').replace(/[,，\s]/g, '')) || 0,
      buyDate: normDate(get('buyDate')) || dayjs().format('YYYY-MM-DD'),
      useDate: normDate(get('useDate')) || null,
      unit: get('unit') || '未分配',
      place: get('place'),
      maker: get('maker'),
      factoryDate: normDate(get('factoryDate')) || null,
      factoryNo: get('factoryNo')
    });
  }
  return { head, indexes, list };
}

router.post('/import/preview', uploadMem.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError(40001, '请选择要导入的文件');
  const rows = parseTable(req.file.buffer, req.file.originalname);
  const { head, list } = mapRows(rows);
  const [models] = await pool.query('SELECT id, code, label FROM model_catalog WHERE owner_id = ?', [req.user.id]);
  const unmatched = Array.from(new Set(list.map(r => r.model).filter(m => !matchCatalogModel(models, m))));
  ok(res, { filename: req.file.originalname, head, total: list.length, sample: list.slice(0, 20), unmatchedModels: unmatched });
}));

router.post('/import', uploadMem.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError(40001, '请选择要导入的文件');
  const ownerId = req.user.id;
  const rows = parseTable(req.file.buffer, req.file.originalname);
  const { list } = mapRows(rows);
  if (!list.length) throw new AppError(40001, '未解析到有效数据行');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [models] = await conn.query(
      'SELECT m.id, m.code, m.label, m.system_id, c.category_code FROM model_catalog m ' +
      'JOIN model_categories c ON c.id = m.category_id WHERE m.owner_id = ?',
      [ownerId]
    );
    const [units] = await conn.query('SELECT id, name FROM units WHERE owner_id = ?', [ownerId]);
    const [makers] = await conn.query('SELECT id, name FROM makers WHERE owner_id = ?', [ownerId]);
    const unitMap = new Map(units.map(u => [u.name, u.id]));
    const makerMap = new Map(makers.map(m => [m.name, m.id]));
    const newModels = [];
    let added = 0;

    for (const r of list) {
      let hit = matchCatalogModel(models, r.model);
      if (!hit) {
        const categoryId = await getOrCreateCategory(conn, ownerId, 'qt', '未分类', '未分类');
        const [ret] = await conn.query(
          'INSERT INTO model_catalog (owner_id, code, label, system_id, category_id, pending) VALUES (?, ?, ?, ?, ?, 1)',
          [ownerId, r.model, r.model, 'qt', categoryId]
        );
        hit = { id: ret.insertId, code: r.model, label: r.model, system_id: 'qt', category_code: '未分类' };
        models.push(hit);
        newModels.push(r.model);
      }
      if (!unitMap.has(r.unit)) {
        const [ret] = await conn.query('INSERT INTO units (owner_id, name) VALUES (?, ?)', [ownerId, r.unit]);
        unitMap.set(r.unit, ret.insertId);
      }
      let makerId = null;
      if (r.maker) {
        if (!makerMap.has(r.maker)) {
          const [ret] = await conn.query('INSERT INTO makers (owner_id, name) VALUES (?, ?)', [ownerId, r.maker]);
          makerMap.set(r.maker, ret.insertId);
        }
        makerId = makerMap.get(r.maker);
      }
      await conn.query(
        'INSERT INTO equipment (owner_id, name, model_raw, model_id, value, buy_date, use_date, unit_id, place, maker_id, factory_date, factory_no) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [ownerId, r.name, r.model, hit.id, r.value, r.buyDate, r.useDate, unitMap.get(r.unit), r.place, makerId, r.factoryDate, r.factoryNo]
      );
      added++;
    }
    await conn.query(
      'INSERT INTO import_batches (owner_id, filename, row_count, new_models, operator_id) VALUES (?, ?, ?, ?, ?)',
      [ownerId, req.file.originalname, added, JSON.stringify(newModels), ownerId]
    );
    await conn.commit();
    ok(res, { added, newModels }, newModels.length
      ? '成功导入 ' + added + ' 条记录；自动新增 ' + newModels.length + ' 个待归类型号，已归入「未分类」，请到「型号管理」人工归类'
      : '成功导入 ' + added + ' 条设备记录');
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

function cell(v) {
  return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
}

router.get('/export', asyncHandler(async (req, res) => {
  const { where, params } = buildWhere(req.query, req.user.id);
  const [rows] = await pool.query(SELECT + ' ' + FROM + ' WHERE ' + where + ' ' + buildOrder(req.query), params);
  const list = rows.map(mapRow);
  const attMap = await fetchAttachments(pool, list.map(r => r.id));
  const head = ['序号', '设备名称', '规格型号', '购置价值', '购置日期', '使用日期', '使用单位', '使用地点', '生产厂家', '出厂日期', '出厂编号', '附件'];
  const lines = [head.map(cell).join(',')];
  list.forEach((r, i) => {
    const paths = (attMap[r.id] || []).map(a => a.storagePath).join('; ');
    lines.push([i + 1, r.name, r.modelRaw, r.value, r.buyDate, r.useDate || '', r.unit,
      r.place, r.maker || '', r.factoryDate || '', r.factoryNo, paths].map(cell).join(','));
  });
  const name = encodeURIComponent('设备购置总台账_' + dayjs().format('YYYYMMDD') + '.csv');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + name);
  res.send('\ufeff' + lines.join('\r\n'));
}));

module.exports = router;
