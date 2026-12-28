const { categorySql } = require('./categorySql');

const FROM = 'FROM equipment e ' +
  'LEFT JOIN model_catalog mc ON mc.id = e.model_id ' +
  'LEFT JOIN model_categories cc ON cc.id = mc.category_id ' +
  'LEFT JOIN units u ON u.id = e.unit_id ' +
  'LEFT JOIN makers mk ON mk.id = e.maker_id';

const SELECT = 'SELECT e.id, e.name, e.model_raw AS modelRaw, e.model_id AS modelId, ' +
  'cc.category_code AS categoryCode, mc.label AS modelLabel, e.value, ' +
  "DATE_FORMAT(e.buy_date, '%Y-%m-%d') AS buyDate, DATE_FORMAT(e.use_date, '%Y-%m-%d') AS useDate, " +
  'u.name AS unit, e.place, mk.name AS maker, ' +
  "DATE_FORMAT(e.factory_date, '%Y-%m-%d') AS factoryDate, e.factory_no AS factoryNo, " +
  'e.created_at AS createdAt, e.updated_at AS updatedAt ';

const SORT_MAP = {
  name: 'e.name', model: 'e.model_raw', modelRaw: 'e.model_raw', value: 'e.value',
  buyDate: 'e.buy_date', buy_date: 'e.buy_date', useDate: 'e.use_date', use_date: 'e.use_date',
  unit: 'u.name', place: 'e.place', maker: 'mk.name',
  factoryDate: 'e.factory_date', factory_date: 'e.factory_date',
  factoryNo: 'e.factory_no', factory_no: 'e.factory_no'
};

function buildWhere(q, ownerId) {
  const conds = ['e.owner_id = ?', categorySql(q.category)];
  const params = [ownerId];
  if (q.q && String(q.q).trim()) {
    const kw = '%' + String(q.q).trim() + '%';
    conds.push('(e.name LIKE ? OR e.model_raw LIKE ? OR u.name LIKE ? OR e.place LIKE ? ' +
      'OR e.factory_no LIKE ? OR e.buy_date LIKE ? OR e.use_date LIKE ? OR e.factory_date LIKE ?)');
    for (let i = 0; i < 8; i++) params.push(kw);
  }
  if (q.unit && q.unit !== 'all') { conds.push('u.name = ?'); params.push(q.unit); }
  if (q.maker && q.maker !== 'all') { conds.push('mk.name = ?'); params.push(q.maker); }
  if (q.year && q.year !== 'all') { conds.push('YEAR(e.buy_date) = ?'); params.push(Number(q.year)); }
  if (q.hasAttachments === '1' || q.hasAttachments === 1 || q.hasAttachments === true) {
    conds.push('EXISTS (SELECT 1 FROM attachments a WHERE a.equipment_id = e.id)');
  }
  return { where: conds.join(' AND '), params };
}

function buildOrder(q) {
  const col = SORT_MAP[q.sortBy || ''] || 'e.id';
  const dir = String(q.sortOrder || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  return col === 'e.value' ? 'ORDER BY ' + col + ' ' + dir + ', e.id DESC'
    : 'ORDER BY ' + col + ' ' + dir + ', e.id DESC';
}

function mapRow(r) {
  return Object.assign({}, r, {
    value: Number(r.value || 0),
    useDate: r.useDate || null,
    factoryDate: r.factoryDate || null
  });
}

async function fetchAttachments(conn, ids) {
  if (!ids.length) return {};
  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await conn.query(
    'SELECT id, equipment_id, original_name, disk_name, storage_path, mime_type, file_size, uploaded_at ' +
    'FROM attachments WHERE equipment_id IN (' + placeholders + ') ORDER BY id',
    ids
  );
  const map = {};
  for (const a of rows) {
    (map[a.equipment_id] = map[a.equipment_id] || []).push({
      id: a.id, originalName: a.original_name, diskName: a.disk_name,
      storagePath: a.storage_path, mimeType: a.mime_type,
      fileSize: a.file_size, uploadedAt: a.uploaded_at,
      url: '/attachments/' + a.id + '/download'
    });
  }
  return map;
}

module.exports = { FROM, SELECT, SORT_MAP, buildWhere, buildOrder, mapRow, fetchAttachments };
