/* 为新账号初始化默认分类、型号与使用单位（幂等） */
const CATS = [
  ['wz', 'SOS', 'SOS'], ['wz', 'STI', 'STI'], ['wz', 'KZS-1', 'KZS-1 分站'],
  ['yl', 'KJ2305', 'KJ2305'],
  ['zj', 'CMS1', 'CMS1 深孔钻车'], ['zj', 'ZDY', 'ZDY 履带式钻车'], ['zj', 'ZQLC', 'ZQLC 风动钻机'],
  ['qt', '未分类', '未分类']
];
const MODELS = [
  ['SOS', 'SOS', 'wz', 'SOS'], ['STI', 'STI', 'wz', 'STI'], ['KZS-1', 'KZS-1 分站', 'wz', 'KZS-1'],
  ['KJ2305', 'KJ2305', 'yl', 'KJ2305'],
  ['CMS1', 'CMS1 深孔钻车', 'zj', 'CMS1'], ['ZDY', 'ZDY 履带式钻车', 'zj', 'ZDY'], ['ZQLC', 'ZQLC 风动钻机', 'zj', 'ZQLC']
];
const UNITS = ['防冲办公室', '钻探队', '综采一区', '掘进一区', '机电科'];

async function initUserCatalog(conn, ownerId) {
  for (const [sys, code, label] of CATS) {
    await conn.query(
      'INSERT IGNORE INTO model_categories (owner_id, system_id, category_code, label) VALUES (?, ?, ?, ?)',
      [ownerId, sys, code, label]
    );
  }
  for (const [code, label, sys, catCode] of MODELS) {
    const [rows] = await conn.query(
      'SELECT id FROM model_categories WHERE owner_id = ? AND system_id = ? AND category_code = ?',
      [ownerId, sys, catCode]
    );
    if (rows[0]) {
      await conn.query(
        'INSERT IGNORE INTO model_catalog (owner_id, code, label, system_id, category_id, pending) VALUES (?, ?, ?, ?, ?, 0)',
        [ownerId, code, label, sys, rows[0].id]
      );
    }
  }
  for (const name of UNITS) {
    await conn.query('INSERT IGNORE INTO units (owner_id, name) VALUES (?, ?)', [ownerId, name]);
  }
}

module.exports = { initUserCatalog };
