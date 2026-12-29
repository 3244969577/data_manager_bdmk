# Docker 部署指南

本目录存放容器化配置。构建上下文为项目根目录，因此 `.dockerignore` 放在项目根目录；部署时把项目文件上传到 `/opt/equipment-ledger`，进入 `deploy/docker/` 操作。

## 文件说明

| 文件 | 用途 |
| --- | --- |
| `Dockerfile` | 应用镜像：Node 20 Alpine + `npm ci --omit=dev` + 后端与前端文件 |
| `../../.dockerignore` | 排除 `node_modules`、`.env`、`storage`、`test`、`certs`、`backups` 等不必要文件 |
| `docker-compose.yml` | 编排 `mysql:8.0`、`app`、`nginx` 三个容器，含持久化卷、健康检查与 `pull_policy: never`（禁止联网拉镜像） |
| `.env.example` | 环境变量模板，复制为 `.env` 后填写真实密码与 `JWT_SECRET` |
| `nginx.conf` | 容器化 Nginx 反代配置，监听内网 HTTPS 小众端口 18443 并限制内网网段 |

## 脚本说明

| 脚本 | 运行位置 | 会做的事 |
| --- | --- | --- |
| `migrate.sh pack` | 源服务器（项目目录内） | ① `mysqldump` 导出数据库到 `backups/ledger_<时间>.sql`；② 打包 `deploy/docker/storage` 为 `backups/storage_<时间>.tar.gz`。只生成数据备份，不含代码与镜像。 |
| `migrate.sh restore` | 目标服务器（统一部署入口） | ① 校验本地镜像已 `docker load`；② 检查 `backups/`：有备份则解包附件、等 MySQL healthy 后导入 SQL，无备份则按 `equipment_ledger.sql` 全新初始化；③ 缺 `.env` 时从 `.env.example` 生成、缺证书时按本机内网 IP 生成自签证书；④ `docker compose up -d` 启动全部容器并重载 Nginx（不 build、不联网）；⑤ 轮询验证 `https://127.0.0.1:18443/api/v1/health`。 |
| `offline-pack.sh` | 可联网构建机（WSL / Linux） | ① 构建 `equipment-ledger:1.0`；② 拉取 `mysql:8.0`、`nginx:1.27-alpine`、`node:20-alpine`；③ 导出四个镜像并压缩为 `offline/ledger-images.tar.gz`；④ 打包纯项目代码到 `offline/ledger-offline-project.tar.gz`（默认排除 `.env` 与 `certs`，可用 `--include-env`、`--include-certs` 包含）。 |
| `sync-wsl.sh` | Windows PowerShell 或 WSL | ① 将 Windows 源项目同步到 WSL 原生目录 `~/equipment-ledger`（排除 `.env`、`certs`、`storage`、`node_modules` 等）；② 重建 `app` 镜像并重载 Nginx；③ 执行 `npm run db:migrate`。加 `--sync-only` 只同步、不重启服务。 |

## 1. 准备环境变量

```bash
cd /opt/equipment-ledger/deploy/docker
cp .env.example .env
# 填写 MYSQL_ROOT_PASSWORD、DB_PASSWORD、JWT_SECRET（JWT_SECRET 可用 openssl rand -hex 32 生成）
```

`.env` 已被 `.gitignore` 和 `.dockerignore` 忽略，切勿提交或打进镜像；`restore` 在缺 `.env` 时也会自动从模板生成，但必须改为真实强密码。

## 2. 准备镜像与代码（统一入口）

无论在线还是离线服务器，都先在**可联网且装有 Docker 的机器**（WSL 或服务器本身）执行：

```bash
cd /opt/equipment-ledger
bash deploy/docker/offline-pack.sh [--include-env] [--include-certs]
```

生成 `offline/ledger-images.tar.gz`（4 个镜像，含 `node:20-alpine` 便于离线重建）与 `offline/ledger-offline-project.tar.gz`（纯代码）。

- **在线服务器**：脚本已把镜像构建/拉取到本地 Docker，直接执行第 3 步即可；需要镜像仓库时可自行 `docker tag` / `docker push`。
- **离线服务器**：把两个文件上传到服务器，`tar -xzf ledger-offline-project.tar.gz -C /opt`，再 `docker load -i ledger-images.tar.gz`。

`docker-compose.yml` 已设 `pull_policy: never`，服务器启动前必须已有本地镜像，不会访问任何外部镜像仓库。

## 3. 启动 / 部署（统一入口）

```bash
cd /opt/equipment-ledger/deploy/docker
bash migrate.sh restore
```

脚本自动完成：镜像校验 → 数据导入或全新初始化 → `.env` 与证书准备 → `docker compose up -d` → HTTPS 健康检查。首次启动会自动建库建表并创建初始管理员 `admin`，登录后请立即改密。

**必须保留项目根目录的 `equipment_ledger.sql`**：缺失时 MySQL 不会建表，应用容器会循环重启。

## 4. 备份与数据迁移

```bash
# 源服务器：生成数据库 SQL + 附件包（日常备份也用此命令）
cd /opt/equipment-ledger
bash deploy/docker/migrate.sh pack

# 将 deploy/docker/backups/ledger_*.sql 与 storage_*.tar.gz
# 复制到目标项目的 deploy/docker/backups/ 后，执行统一部署入口
bash /opt/equipment-ledger/deploy/docker/migrate.sh restore
```

目标项目若已有离线镜像与代码，放好备份后执行 `restore` 即完成数据还原；不放备份则按全新空库初始化。

## 5. 升级代码与数据库

上传新代码后（WSL 测试可直接用 `sync-wsl.sh` 完成同步、重建与迁移）：

```bash
cd /opt/equipment-ledger/deploy/docker
docker compose build app && docker compose up -d
docker compose exec app npm run db:migrate
```

`db:migrate` 可重复执行，除结构升级外还包含型号代号勘误迁移（`STL -> STI`、`KJ743 -> KJ2305`，同步更新分类、型号目录、设备 `model_raw`、设备名称与导入批次记录），会保留已有设备与附件；若某账号已手工建过目标代号会中止并提示先处理冲突。

## 6. HTTPS 证书与访问控制（推荐 mkcert）

容器化 Nginx（`network_mode: host`）监听小众端口 `18443`，不开 80，无需 sudo 或宿主机 Nginx；`nginx.conf` 的 `allow/deny` 限制来源 IP/网段，按实际访问来源修改 `allow`。证书放在 `deploy/docker/certs/`；`migrate.sh restore` 缺证书时按本机内网 IP 自动生成自签证书，更推荐用 mkcert 统一管理客户端信任。

### 6.1 用 mkcert 签发证书（在可联网构建机执行，服务器无需安装 mkcert）

mkcert 会在本机建一个开发用根 CA，并签发带 SAN 的服务器证书；客户端只需信任一次根 CA，之后换 IP/换证书都无需重新导入。

```bash
# 安装 mkcert（WSL/Linux；Windows 下载 mkcert.exe 后命令相同）
curl -JLO "https://dl.filippo.io/mkcert/latest?for=linux/amd64"
chmod +x mkcert-v*-linux-amd64 && sudo mv mkcert-v*-linux-amd64 /usr/local/bin/mkcert
mkcert -install          # 仅在这台生成机安装根 CA（需管理员）
mkcert -CAROOT           # 记下 rootCA.pem 路径，后续分发给客户端

# 签发服务器证书：SAN 必须包含客户端实际访问的地址（可同时写多个 IP/域名）
mkcert 47.96.38.166 172.22.176.1
# 生成 47.96.38.166+1.pem（叶证书）与 47.96.38.166+1-key.pem（私钥）

# 合成证书链并上传到服务器
cat "47.96.38.166+1.pem" "$(mkcert -CAROOT)/rootCA.pem" > fullchain.pem
scp fullchain.pem root@<服务器>:/opt/equipment-ledger/deploy/docker/certs/
scp "47.96.38.166+1-key.pem" root@<服务器>:/opt/equipment-ledger/deploy/docker/certs/privkey.pem
```

服务器上只需重载 Nginx，**无需 sudo、无需安装 mkcert 或执行 `update-ca-certificates`**：

```bash
cd /opt/equipment-ledger/deploy/docker
docker compose exec nginx nginx -s reload
curl --cacert certs/fullchain.pem -I https://47.96.38.166:18443/
```

### 6.2 客户端信任（消除浏览器「不安全」）

把 `$(mkcert -CAROOT)/rootCA.pem` 改名为 `ledger-ca.crt` 分发到客户端，导入「受信任的根证书颁发机构」：

```powershell
certutil -user -addstore Root ledger-ca.crt        # 当前用户级，无需管理员
certutil -user -store Root | findstr /i "mkcert"   # 确认出现 mkcert development CA
```

重启 Chrome/Edge 后访问 `https://<SAN 中的地址>:18443` 即不再提示不安全。Linux 客户端无 sudo 时可用 `curl --cacert ledger-ca.crt`，或在 Firefox/Chrome 的用户证书库中导入。

**区分两类证书（常见误区）**：
- **服务器/叶证书**（颁发给 `O = mkcert development certificate`，颁发者 `O = mkcert development CA`）：部署在服务器 `certs/fullchain.pem`，把它导入客户端受信任根**无效**。
- **根 CA**（`mkcert development CA` 自己签自己，即 `rootCA.pem`）：这才是客户端需要导入信任的文件。
- 若丢失 `rootCA.pem`，且服务器 `certs/fullchain.pem` 含两段证书，可提取第二段：`awk '/-----BEGIN CERTIFICATE-----/{c++} c==2{print}' certs/fullchain.pem > ledger-ca.crt`。

自签/mkcert 场景刻意不启用 HSTS；安全组与 `nginx.conf` 的 `allow` 需放行客户端来源：公网测试阶段放公司出口公网 IP，迁移内网后改为公司内网网段。

## 7. WSL 本地测试（可选）

在 Windows PowerShell 执行，一键同步源码、重建 `app` 镜像、重载 Nginx 并执行 `db:migrate`：

```powershell
wsl -e bash -lc "bash '/mnt/d/0_MyFiles/AI/CodeBuddy/Projects/防冲资料管理/deploy/docker/sync-wsl.sh'"
```

加 `--sync-only` 可只同步文件、不重启服务。

## 8. 注意事项

- `mysql_data` 命名卷保存数据库，`./storage` 保存附件；两者都必须持久化并纳入备份，缺一会导致附件失联。
- 后续结构升级执行 `npm run db:migrate`，不要执行 `npm run db:init`。
- 附件与导出链接通过 `?token=` 传递令牌，Nginx 访问日志不要记录 `$request_uri`。
- 内网仅通过 HTTPS 小众端口 18443 对外提供服务；证书 SAN 需覆盖客户端访问用的 IP/域名。
- 业务数据按 `owner_id` 隔离，管理员仅管理账号；不同账号的数据互不可见。
- 若服务器连 apt 源都无法访问，需在构建机提前下载同版本系统的 docker-ce / containerd.io / docker-compose-plugin 离线安装包；构建机与服务器 CPU 架构需一致（可用 `docker image inspect mysql:8.0 --format '{{.Architecture}}'` 确认）。
