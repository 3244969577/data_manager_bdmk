const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { requireAuth, requireAdmin, hashPassword } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');
const { initUserCatalog } = require('../services/initUserCatalog');
const { removeStoredFiles } = require('../services/upload');

const router = express.Router();
router.use(requireAuth, requireAdmin);

const USERNAME_RE = /^[A-Za-z0-9_.-]{2,50}$/;
const ROLES = ['admin', 'user'];

async function countActiveAdmins(conn) {
  const [r] = await conn.query("SELECT COUNT(*) AS cnt FROM users WHERE role='admin' AND status=1");
  return r[0].cnt;
}

router.get('/users', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT id, username, display_name, role, status, last_login_at, created_at ' +
    'FROM users ORDER BY FIELD(role,\'admin\',\'user\'), id'
  );
  ok(res, rows);
}));

router.post('/users', asyncHandler(async (req, res) => {
  const parsed = z.object({
    username: z.string().trim().min(2).max(50),
    password: z.string().min(6).max(100),
    displayName: z.string().trim().max(50).optional(),
    role: z.enum(['admin', 'user']).optional(),
    status: z.union([z.number(), z.string()]).optional()
  }).safeParse(req.body || {});
  if (!parsed.success) throw new AppError(40001, '账号至少2位、密码至少6位，角色仅支持 admin / user');
  const d = parsed.data;
  if (!USERNAME_RE.test(d.username)) throw new AppError(40001, '账号仅支持字母、数字、下划线、点和短横线');
  const status = d.status === undefined || d.status === '' ? 1 : (Number(d.status) === 1 ? 1 : 0);
  const role = d.role || 'user';
  const [dup] = await pool.query('SELECT id FROM users WHERE username = ?', [d.username]);
  if (dup[0]) throw new AppError(40901, '账号「' + d.username + '」已存在');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [ret] = await conn.query(
      'INSERT INTO users (username, password_hash, display_name, role, status) VALUES (?, ?, ?, ?, ?)',
      [d.username, hashPassword(d.password), d.displayName || d.username, role, status]
    );
    await initUserCatalog(conn, ret.insertId);
    await conn.commit();
    ok(res, { id: ret.insertId, username: d.username, displayName: d.displayName || d.username, role, status }, '已创建账号');
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}));

router.put('/users/:id', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({
    displayName: z.string().trim().max(50).optional(),
    role: z.enum(['admin', 'user']).optional(),
    status: z.union([z.number(), z.string()]).optional(),
    password: z.string().max(100).optional()
  }).safeParse(req.body || {});
  if (!parsed.success) throw new AppError(40001, '参数不合法，角色仅支持 admin / user');
  const d = parsed.data;
  const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [id]);
  const target = rows[0];
  if (!target) throw new AppError(40401, '账号不存在', 404);
  const nextRole = d.role || target.role;
  const nextStatus = d.status === undefined || d.status === '' ? target.status : (Number(d.status) === 1 ? 1 : 0);
  if (!ROLES.includes(nextRole)) throw new AppError(40001, '角色不合法');
  if (target.role === 'admin' && target.status === 1 && (nextRole !== 'admin' || nextStatus !== 1)) {
    const admins = await countActiveAdmins(pool);
    if (admins <= 1) throw new AppError(40303, '系统必须保留至少一个启用状态的管理员账号');
  }
  if (d.password !== undefined && d.password !== '' && d.password.length < 6) {
    throw new AppError(40001, '新密码至少6位');
  }
  const sets = ['display_name = ?', 'role = ?', 'status = ?'];
  const params = [d.displayName !== undefined ? d.displayName : target.display_name, nextRole, nextStatus];
  if (d.password !== undefined && d.password !== '') {
    sets.push('password_hash = ?');
    params.push(hashPassword(d.password));
  }
  params.push(id);
  await pool.query('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?', params);
  ok(res, { id, username: target.username, displayName: params[0], role: nextRole, status: nextStatus }, '已更新账号');
}));

router.delete('/users/:id', asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) throw new AppError(40304, '不能删除当前登录的管理员账号');
  const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [id]);
  const target = rows[0];
  if (!target) throw new AppError(40401, '账号不存在', 404);
  if (target.role === 'admin' && target.status === 1) {
    const admins = await countActiveAdmins(pool);
    if (admins <= 1) throw new AppError(40303, '系统必须保留至少一个启用状态的管理员账号');
  }
  const conn = await pool.getConnection();
  let paths = [];
  try {
    await conn.beginTransaction();
    const [atts] = await conn.query(
      'SELECT a.storage_path FROM attachments a JOIN equipment e ON e.id = a.equipment_id WHERE e.owner_id = ?',
      [id]
    );
    paths = atts.map(r => r.storage_path);
    await conn.query('DELETE a FROM attachments a JOIN equipment e ON e.id = a.equipment_id WHERE e.owner_id = ?', [id]);
    await conn.query('DELETE FROM equipment WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM model_catalog WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM model_categories WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM units WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM makers WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM import_batches WHERE owner_id = ?', [id]);
    await conn.query('DELETE FROM users WHERE id = ?', [id]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  removeStoredFiles(paths);
  ok(res, null, '已删除账号：' + target.username);
}));

module.exports = router;
