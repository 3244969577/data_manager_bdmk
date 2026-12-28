const mysql = require('mysql2/promise');
require('dotenv').config();

for (const key of ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
  if (!process.env[key]) throw new Error('缺少 ' + key + ' 配置，请在 .env 中设置');
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  dateStrings: true,
  multipleStatements: false,
  allowPublicKeyRetrieval: true
});

async function checkConnection() {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
    const [rows] = await conn.query('SELECT COUNT(*) AS cnt FROM users');
    return rows[0].cnt;
  } finally {
    conn.release();
  }
}

module.exports = { pool, checkConnection };
