/* 复刻单文件版 matchCatalogModel：精确优先，其次最长前缀（忽略大小写） */
function matchCatalogModel(models, raw) {
  const up = String(raw || '').trim().toUpperCase();
  if (!up) return null;
  let best = null;
  for (const m of models) {
    const code = String(m.code || '').trim().toUpperCase();
    if (code && up === code) best = m;
  }
  if (best) return best;
  for (const m of models) {
    const code = String(m.code || '').trim().toUpperCase();
    if (code && up.indexOf(code) === 0 && (!best || code.length > String(best.code).length)) best = m;
  }
  return best;
}

async function loadModels(db, ownerId) {
  const conn = db || require('../db').pool;
  const [rows] = await conn.query(
    'SELECT m.id, m.code, m.label, m.system_id, m.category_id, m.pending, c.category_code, c.label AS category_label ' +
    'FROM model_catalog m JOIN model_categories c ON c.id = m.category_id ' +
    'WHERE m.owner_id = ?',
    [ownerId]
  );
  return rows;
}

async function resolveModelId(db, ownerId, raw) {
  const models = await loadModels(db, ownerId);
  const hit = matchCatalogModel(models, raw);
  return hit ? hit.id : null;
}

module.exports = { matchCatalogModel, loadModels, resolveModelId };
