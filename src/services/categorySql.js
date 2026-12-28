/* 复刻单文件版 getCategories() 的分类匹配规则，转为 SQL 条件 */
const FALLBACK = {
  wz: "(e.name LIKE '%微震%' OR e.name LIKE '%监测预警平台%' OR e.name LIKE '%多参数监测平台%' OR e.name LIKE '%监测分站%' OR UPPER(e.model_raw) LIKE 'SOS%' OR UPPER(e.model_raw) LIKE 'STI%' OR UPPER(e.model_raw) LIKE 'KZS%')",
  yl: "(e.name LIKE '%应力%' OR e.name LIKE '%压力传感器%' OR e.name LIKE '%钻孔应力计%' OR UPPER(e.model_raw) LIKE 'KJ2305%')",
  zj: "(e.name LIKE '%钻机%' OR e.name LIKE '%钻车%' OR UPPER(e.model_raw) LIKE 'CMS1%' OR UPPER(e.model_raw) LIKE 'ZDY%' OR UPPER(e.model_raw) LIKE 'ZQLC%')"
};
FALLBACK.qt = '(NOT ' + FALLBACK.wz + ' AND NOT ' + FALLBACK.yl + ' AND NOT ' + FALLBACK.zj + ')';

function sysCond(sys) {
  return "(mc.system_id = '" + sys + "' OR (mc.id IS NULL AND " + FALLBACK[sys] + '))';
}

function catCond(sys, code) {
  return "(mc.system_id = '" + sys + "' AND cc.category_code = '" + code.replace(/'/g, "''") + "')";
}

function isKnownCategory(sys) {
  return "(mc.id IS NOT NULL AND mc.system_id = '" + sys + "')";
}

function categorySql(category) {
  const c = String(category || 'all');
  if (c === 'all') return '1 = 1';
  if (['wz', 'yl', 'zj', 'qt'].includes(c) || ['wz-all', 'yl-all', 'zj-all', 'qt-all'].includes(c)) {
    return sysCond(c.slice(0, 2));
  }
  const mCat = c.match(/^cat-(wz|yl|zj|qt)-(.+)$/);
  if (mCat) return catCond(mCat[1], mCat[2]);
  const mOther = c.match(/^(wz|yl|zj|qt)-other$/);
  if (mOther) return '(' + sysCond(mOther[1]) + ' AND NOT ' + isKnownCategory(mOther[1]) + ')';
  if (c === 'qt-em') return '(' + FALLBACK.qt + ' AND NOT ' + isKnownCategory('qt') + " AND e.name LIKE '%电磁辐射%')";
  if (c === 'qt-relief') return '(' + FALLBACK.qt + ' AND NOT ' + isKnownCategory('qt') + " AND (e.name LIKE '%卸压注水%' OR e.name LIKE '%预警终端%'))";
  if (c === 'qt-misc') return '(' + FALLBACK.qt + ' AND NOT ' + isKnownCategory('qt') + " AND e.name NOT LIKE '%电磁辐射%' AND e.name NOT LIKE '%卸压注水%' AND e.name NOT LIKE '%预警终端%')";
  return '1 = 1';
}

module.exports = { categorySql, FALLBACK, sysCond };
