const crypto = require('crypto');
const jwt = require('jsonwebtoken');
require('dotenv').config();
const { pool } = require('../db');
const { AppError } = require('./error');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('缺少 JWT_SECRET 配置，请在 .env 中设置强随机密钥');
const JWT_EXPIRES = '12h';

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + crypto.scryptSync(String(plain), salt, 64).toString('hex');
}

function verifyPassword(plain, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const calc = crypto.scryptSync(String(plain), Buffer.from(parts[1], 'hex'), 64);
  const expected = Buffer.from(parts[2], 'hex');
  return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
}

function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.query.token || '');
    if (!token) throw new AppError(40101, '请先登录', 401);
    let payload;
    try { payload = jwt.verify(token, JWT_SECRET); }
    catch (e) { throw new AppError(40101, '登录已过期，请重新登录', 401); }
    const [rows] = await pool.query(
      'SELECT id, username, display_name, role, status FROM users WHERE id = ? LIMIT 1',
      [payload.id]
    );
    const user = rows[0];
    if (!user || user.status !== 1) throw new AppError(40101, '账号不可用或已被停用', 401);
    req.user = user;
    next();
  } catch (e) { next(e); }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return next(new AppError(40302, '仅管理员可访问此功能', 403));
  }
  next();
}

module.exports = { hashPassword, verifyPassword, signToken, requireAuth, requireAdmin };
