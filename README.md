# 防冲办公室 · 购置设备管理台账系统（前后端分离版）

## 环境
- Node.js 20 LTS，MySQL 8.0（连接配置见 .env，数据库 equipment_ledger）
- 初始化数据库（推荐，UTF-8 安全）：npm run db:init；清空数据仅保留一个 admin 账号：npm run db:clean -- --yes
- 仅清空测试数据、保留一个 admin 账号及其默认分类/型号/单位，并清理磁盘附件：`npm run db:clean -- --yes`（需 `--yes` 确认，执行前建议先备份）
- 注意：Windows 命令行直接用 `mysql < file.sql` 可能因控制台编码把中文写成乱码，请优先使用上述脚本

## 启动

```bash
npm install
npm run dev
```

健康检查：GET http://localhost:3000/api/v1/health
前端页面：浏览器打开 http://localhost:3000/ （后端直接提供 设备购置管理台账系统.html）
前端通过 /api/v1 调用后端，令牌保存在浏览器 localStorage（ledger_token），无需手动指定文件夹；附件保存在 STORAGE_DIR/attachments/，可指向 NAS 挂载目录。

## 环境变量
见 .env.example。STORAGE_DIR 可指向 NAS 挂载目录，附件写入其 attachments/ 子目录。

## 接口前缀
/api/v1，除 /auth/login 与 /health 外均需 Authorization: Bearer <token>。
统一响应：{ code, message, data }，code = 0 为成功。

主要接口：/auth/login、/bootstrap、/nav、/catalogs/models|units|makers、/equipment、/attachments、/import/preview、/import、/export。

## 用户与权限
- 角色分 admin（管理员）与 user（普通用户），存于 users.role；现有库升级执行 npm run db:migrate。
- 仅管理员可见前端「用户管理」入口并可调用 /admin/users 增删改账号、改角色、停用/启用、重设密码；后端 requireAdmin 强制校验，普通用户直接调接口返回 40302。
- 系统始终保留至少一个启用状态的管理员账号，且管理员不能删除自己。
- **业务数据按账号完全隔离**：设备、附件、型号目录、分类、使用单位、生产厂家、导入批次均带 `owner_id`，仅能查看和操作本人数据；A 账号的设备、型号、单位、厂家、附件与导入导出结果对 B 账号不可见，越权 GET/PUT/DELETE/下载一律返回 404。
- 管理员权限**仅用于账号管理**，不会自动跨账号查看台账；新建账号时自动初始化独立的默认分类、型号与单位。
- 删除账号时会按外键顺序清理该账号的全部业务数据，并同步删除磁盘附件文件。

## 默认账号
初始管理员为 admin（密码哈希使用 Node 内置 crypto.scrypt，格式 scrypt$salt$hash），登录后请立即在「用户管理」中修改密码。