/* 数据级重置：清空全部业务数据与磁盘附件，仅保留一个 admin 账号及其默认目录 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();
const { initUserCatalog } = require('../src/services/initUserCatalog');
const { ATTACH_DIR } = require('../src/services/upload');

if (!process.argv.includes('--yes')) {
  console.error('此操作会清空全部设备、附件、型号/分类/单位/厂家与导入批次，并删除磁盘附件文件，仅保留 admin 账号。');
  console.error('确认执行请运行：npm run db:clean -- --yes');
  process.exit(1);
}

for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
  if (!process.env[key]) throw new Error('缺少 ' + key + ' 配置，请在 .env 中设置');
}

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    multipleStatements: false
  });
  try {
    await conn.beginTransaction();
    const [admins] = await conn.query(
      "SELECT * FROM users WHERE role = 'admin' AND status = 1 ORDER BY id ASC LIMIT 1"
    );
    const admin = admins[0];
    if (!admin) throw new Error('未找到启用状态的管理员账号，请先执行 npm run db:init');

    for (const table of ['attachments', 'equipment', 'model_catalog', 'model_categories', 'units', 'makers', 'import_batches']) {
      await conn.query('DELETE FROM ??', [table]);
    }
    await conn.query('DELETE FROM users WHERE id <> ?', [admin.id]);
    await conn.query("UPDATE users SET role = 'admin', status = 1 WHERE id = ?", [admin.id]);
    await initUserCatalog(conn, admin.id);
    for (const table of ['attachments', 'equipment', 'model_catalog', 'model_categories', 'units', 'makers', 'import_batches']) {
      await conn.query('ALTER TABLE ?? AUTO_INCREMENT = 1', [table]);
    }
    await conn.commit();

    let removedFiles = 0;
    if (fs.existsSync(ATTACH_DIR)) {
      for (const name of fs.readdirSync(ATTACH_DIR)) {
        const full = path.join(ATTACH_DIR, name);
        if (!full.startsWith(ATTACH_DIR)) continue;
        if (fs.statSync(full).isFile()) { fs.unlinkSync(full); removedFiles++; }
      }
    }

    const [users] = await conn.query('SELECT id, username, display_name, role, status FROM users');
    const [counts] = await conn.query(
      'SELECT (SELECT COUNT(*) FROM equipment) AS equipment, ' +
      '(SELECT COUNT(*) FROM attachments) AS attachments, ' +
      '(SELECT COUNT(*) FROM model_catalog) AS models, ' +
      '(SELECT COUNT(*) FROM model_categories) AS categories, ' +
      '(SELECT COUNT(*) FROM units) AS units, ' +
      '(SELECT COUNT(*) FROM makers) AS makers, ' +
      '(SELECT COUNT(*) FROM import_batches) AS batches'
    );
    console.log('数据库重置完成：保留管理员 ' + admin.username + '（id=' + admin.id + '），删除磁盘附件 ' + removedFiles + ' 个');
    console.log('剩余账号：' + JSON.stringify(users));
    console.log('业务数据：' + JSON.stringify(counts[0]));
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    await conn.end();
  }
})().catch(e => { console.error('重置失败：', e.message); process.exit(1); });
