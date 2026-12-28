require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { checkConnection } = require('./db');
const { fail, notFound } = require('./middleware/error');

const app = express();
// 仅信任本机回环的 Nginx 反代，使 express-rate-limit 按真实客户端 IP 限流
app.set('trust proxy', 'loopback');
app.use(helmet({
  crossOriginResourcePolicy: false,
  strictTransportSecurity: false, // 内网纯 HTTP 部署时禁用 HSTS，避免浏览器强制升级 HTTPS
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: null // 纯 HTTP 下防止 fetch 被升级为 https 导致请求失败
    }
  }
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

const path = require('path');
const FRONTEND = path.join(__dirname, '..', '设备购置管理台账系统.html');
app.get('/', (req, res) => res.sendFile(FRONTEND));
app.get('/设备购置管理台账系统.html', (req, res) => res.sendFile(FRONTEND));

const API = '/api/v1';
app.get(API + '/health', async (req, res) => {
  try {
    const users = await checkConnection();
    res.json({ code: 0, message: 'ok', data: { db: 'connected', users } });
  } catch (e) { res.status(500).json({ code: 50001, message: '数据库连接失败：' + e.message, data: null }); }
});

app.use(API + '/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));
app.use(API + '/auth', require('./routes/auth'));
app.use(API, require('./routes/bootstrap').router);
app.use(API + '/catalogs', require('./routes/catalogs').router);
app.use(API + '/equipment', require('./routes/equipment'));
app.use(API + '/attachments', require('./routes/attachments'));
app.use(API + '/admin', require('./routes/adminUsers'));
app.use(API, require('./routes/importExport'));

app.use(notFound);
app.use(fail);

const PORT = Number(process.env.PORT || 3000);
checkConnection()
  .then(() => app.listen(PORT, () => console.log('台账 API 已启动：http://localhost:' + PORT + '/api/v1/health')))
  .catch(e => { console.error('数据库初始化失败：', e.message); process.exit(1); });

module.exports = app;
