/* 数据库结构升级（可重复执行）：角色、账号数据隔离 */
const mysql = require('mysql2/promise');
require('dotenv').config();
const { initUserCatalog } = require('../src/services/initUserCatalog');

async function hasCol(c, t, col) {
  const [r] = await c.query('SHOW COLUMNS FROM ?? LIKE ?', [t, col]);
  return r.length > 0;
}
async function hasKey(c, t, key) {
  const [r] = await c.query('SHOW INDEX FROM ?? WHERE Key_name = ?', [t, key]);
  return r.length > 0;
}
async function hasFk(c, t, name) {
  const [r] = await c.query(
    "SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND CONSTRAINT_NAME=? AND CONSTRAINT_TYPE='FOREIGN KEY'",
    [t, name]
  );
  return r.length > 0;
}

(async () => {
  for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
    if (!process.env[key]) throw new Error('缺少 ' + key + ' 配置，请在 .env 中设置');
  }
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    multipleStatements: true
  });
  try {
    // 角色字段
    if (!await hasCol(c, 'users', 'role'))
      await c.query("ALTER TABLE users ADD COLUMN role ENUM('admin','user') NOT NULL DEFAULT 'user' COMMENT 'admin管理员 user普通用户' AFTER display_name");
    if (!await hasCol(c, 'users', 'last_login_at'))
      await c.query("ALTER TABLE users ADD COLUMN last_login_at DATETIME NULL COMMENT '最后登录时间'");
    await c.query("UPDATE users SET role='admin' WHERE username='admin'");

    // 数据归属字段（已有数据全部归 admin，id=1）
    const tables = ['model_categories', 'model_catalog', 'units', 'makers', 'equipment', 'import_batches'];
    for (const t of tables) {
      if (!await hasCol(c, t, 'owner_id')) {
        const after = t === 'equipment' ? ' AFTER id' : '';
        await c.query('ALTER TABLE ?? ADD COLUMN owner_id BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT \'所属账号ID\'' + after, [t]);
      }
      await c.query('UPDATE ?? SET owner_id = 1 WHERE owner_id IS NULL OR owner_id = 0', [t]);
    }

    // 唯一索引改为按账号隔离
    const keys = [
      ['model_categories', 'uk_sys_cat', 'uk_owner_sys_cat', '(owner_id, system_id, category_code)'],
      ['model_catalog', 'uk_code', 'uk_owner_code', '(owner_id, code)'],
      ['model_catalog', 'uk_label', 'uk_owner_label', '(owner_id, label)'],
      ['units', 'uk_name', 'uk_owner_name', '(owner_id, name)'],
      ['makers', 'uk_name', 'uk_owner_name', '(owner_id, name)']
    ];
    for (const [t, oldKey, newKey, cols] of keys) {
      if (!await hasKey(c, t, newKey)) await c.query('ALTER TABLE ?? ADD UNIQUE KEY ?? ' + cols, [t, newKey]);
      if (await hasKey(c, t, oldKey)) {
        if (t === 'model_categories' && await hasFk(c, t, 'fk_cat_system'))
          await c.query('ALTER TABLE model_categories DROP FOREIGN KEY fk_cat_system');
        await c.query('ALTER TABLE ?? DROP INDEX ??', [t, oldKey]);
        if (t === 'model_categories')
          await c.query('ALTER TABLE model_categories ADD CONSTRAINT fk_cat_system FOREIGN KEY (system_id) REFERENCES model_systems(id)');
      }
    }
    if (!await hasKey(c, 'equipment', 'idx_owner'))
      await c.query('ALTER TABLE equipment ADD KEY idx_owner (owner_id)');
    if (await hasFk(c, 'model_catalog', 'fk_model_category')) {
      const [fkRow] = await c.query("SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'model_catalog' AND CONSTRAINT_NAME = 'fk_model_category'");
      if (fkRow[0] && fkRow[0].DELETE_RULE !== 'CASCADE') {
        await c.query('ALTER TABLE model_catalog DROP FOREIGN KEY fk_model_category');
        await c.query('ALTER TABLE model_catalog ADD CONSTRAINT fk_model_category FOREIGN KEY (category_id) REFERENCES model_categories(id) ON DELETE CASCADE');
      }
    }

    // 外键
    const fks = [
      ['model_categories', 'fk_cat_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE'],
      ['model_catalog', 'fk_model_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE'],
      ['units', 'fk_unit_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE'],
      ['makers', 'fk_maker_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE'],
      ['equipment', 'fk_eq_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE'],
      ['import_batches', 'fk_imp_owner', '(owner_id) REFERENCES users(id) ON DELETE CASCADE']
    ];
    for (const [t, name, spec] of fks) {
      if (!await hasFk(c, t, name)) await c.query('ALTER TABLE ?? ADD CONSTRAINT ?? FOREIGN KEY ' + spec, [t, name]);
    }

    // 为每个账号补齐默认目录
    const [users] = await c.query('SELECT id FROM users');
    for (const u of users) await initUserCatalog(c, u.id);
    console.log('数据库权限与账号隔离迁移完成，账号数：' + users.length);
  } finally { await c.end(); }
})().catch(e => { console.error('迁移失败：', e.message); process.exit(1); });
