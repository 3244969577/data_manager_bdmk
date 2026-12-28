const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { ok, asyncHandler } = require('../middleware/error');
const { categorySql } = require('../services/categorySql');
const { FROM } = require('../services/equipmentQuery');

const router = express.Router();

async function loadMeta(conn, ownerId) {
  const [systems] = await conn.query('SELECT id, name, all_label, other_label, sort_no FROM model_systems ORDER BY sort_no');
  const [categories] = await conn.query(
    'SELECT c.id, c.system_id, c.category_code, c.label FROM model_categories c ' +
    'JOIN model_systems s ON s.id = c.system_id WHERE c.owner_id = ? ORDER BY s.sort_no, c.id',
    [ownerId]
  );
  const [models] = await conn.query(
    'SELECT m.id, m.code, m.label, m.system_id, m.category_id, m.pending, ' +
    'c.category_code, c.label AS category_label, ' +
    '(SELECT COUNT(*) FROM equipment e WHERE e.owner_id = m.owner_id AND e.model_id = m.id) AS model_equipment_count ' +
    'FROM model_catalog m JOIN model_categories c ON c.id = m.category_id WHERE m.owner_id = ? ORDER BY m.id',
    [ownerId]
  );
  const [units] = await conn.query('SELECT id, name FROM units WHERE owner_id = ? ORDER BY id', [ownerId]);
  const [makers] = await conn.query('SELECT id, name FROM makers WHERE owner_id = ? ORDER BY id', [ownerId]);
  return { systems, categories, models, units, makers };
}

function buildNav(meta) {
  const groups = [{
    group: '台账总览',
    items: [{ id: 'all', label: '设备购置总台账', match: () => true }]
  }];
  for (const sys of meta.systems) {
    const items = [{ id: sys.id + '-all', label: sys.all_label, match: () => true }];
    for (const cat of meta.categories.filter(c => c.system_id === sys.id)) {
      items.push({ id: 'cat-' + sys.id + '-' + cat.category_code, label: cat.label, match: () => true });
    }
    if (sys.id === 'qt') {
      items.push(
        { id: 'qt-em', label: '电磁辐射监测仪', match: () => true },
        { id: 'qt-relief', label: '卸压注水 / 预警终端', match: () => true },
        { id: 'qt-misc', label: '办公及其他', match: () => true }
      );
    } else {
      items.push({ id: sys.id + '-other', label: sys.other_label, match: () => true });
    }
    groups.push({ group: sys.name, system: true, items });
  }
  return groups;
}

async function withCounts(conn, ownerId, groups) {
  const all = groups.flatMap(g => g.items);
  const counts = await Promise.all(all.map(async item => {
    const [r] = await conn.query('SELECT COUNT(*) AS cnt ' + FROM + ' WHERE e.owner_id = ? AND ' + categorySql(item.id), [ownerId]);
    return r[0].cnt;
  }));
  all.forEach((item, i) => { item.count = counts[i]; });
  return groups;
}

router.get('/bootstrap', requireAuth, asyncHandler(async (req, res) => {
  const ownerId = req.user.id;
  const meta = await loadMeta(pool, ownerId);
  const [statRows] = await pool.query(
    'SELECT COUNT(*) AS count, COALESCE(SUM(e.value), 0) AS totalValue, ' +
    'COUNT(DISTINCT e.unit_id) AS unitCount, ' +
    '(SELECT COUNT(*) FROM equipment e2 WHERE e2.owner_id = ? ' +
    ' AND EXISTS (SELECT 1 FROM attachments a WHERE a.equipment_id = e2.id)) AS withAttachments ' +
    'FROM equipment e WHERE e.owner_id = ?',
    [ownerId, ownerId]
  );
  const [yearRows] = await pool.query(
    'SELECT DISTINCT YEAR(buy_date) AS y FROM equipment WHERE owner_id = ? AND buy_date IS NOT NULL ORDER BY y DESC',
    [ownerId]
  );
  ok(res, Object.assign({ stats: statRows[0], years: yearRows.map(r => r.y) }, meta));
}));

router.get('/nav', requireAuth, asyncHandler(async (req, res) => {
  const ownerId = req.user.id;
  const meta = await loadMeta(pool, ownerId);
  ok(res, await withCounts(pool, ownerId, buildNav(meta)));
}));

module.exports = { router, loadMeta, buildNav, withCounts };
