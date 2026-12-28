const express = require('express');
const { z } = require('zod');
const { pool } = require('../db');
const { verifyPassword, signToken, requireAuth } = require('../middleware/auth');
const { AppError, ok, asyncHandler } = require('../middleware/error');

const router = express.Router();
const loginSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });

router.post('/login', asyncHandler(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body || {});
  if (!parsed.success) throw new AppError(40001, '请输入账号和密码');
  const [rows] = await pool.query(
    'SELECT id, username, password_hash, display_name, role, status FROM users WHERE username = ? LIMIT 1',
    [parsed.data.username.trim()]
  );
  const user = rows[0];
  if (!user || user.status !== 1 || !verifyPassword(parsed.data.password, user.password_hash)) {
    throw new AppError(40102, '账号或密码不正确，请重试', 401);
  }
  await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
  ok(res, {
    token: signToken(user),
    user: { id: user.id, username: user.username, displayName: user.display_name, role: user.role }
  });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  ok(res, { id: req.user.id, username: req.user.username, displayName: req.user.display_name, role: req.user.role });
}));

router.post('/logout', requireAuth, (req, res) => ok(res, null, '已退出登录'));

module.exports = router;
