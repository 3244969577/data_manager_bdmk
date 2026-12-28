/* 以 UTF-8 安全导入 SQL，避免 Windows 命令行编码导致中文乱码 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config();

const file = path.join(__dirname, '..', 'equipment_ledger.sql');

(async () => {
  for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD']) {
    if (!process.env[key]) throw new Error('缺少 ' + key + ' 配置，请在 .env 中设置');
  }
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    charset: 'utf8mb4',
    multipleStatements: true
  });
  try {
    await conn.query(fs.readFileSync(file, 'utf8'));
    const [rows] = await conn.query('SELECT COUNT(*) AS cnt FROM units');
    console.log('数据库初始化完成：' + path.basename(file) + '，使用单位 ' + rows[0].cnt + ' 条');
  } finally {
    await conn.end();
  }
})().catch(e => { console.error('初始化失败：', e.message); process.exit(1); });
