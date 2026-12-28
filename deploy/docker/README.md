# Docker 部署指南

本目录存放容器化配置。构建上下文为项目根目录，因此 `.dockerignore` 放在项目根目录；在服务器上把整个项目目录（排除 `node_modules`、`.env`、`storage`、`test`）上传到 `/opt/equipment-ledger` 后，进入 `deploy/docker/` 操作。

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
cp .env.example .env   # 已有填好的 .env 时跳过此步
# 生成 JWT_SECRET：openssl rand -hex 32
# 填写 MYSQL_ROOT_PASSWORD、DB_PASSWORD、JWT_SECRET（DB_USER 默认 ledger）
```

`.env` 已被项目根目录 `.gitignore` 忽略，切勿提交或打进镜像。

## 2. 构建与上传镜像

有镜像仓库时：

```bash
cd /opt/equipment-ledger
docker build -f deploy/docker/Dockerfile -t equipment-ledger:1.0 .
docker tag equipment-ledger:1.0 <仓库地址>/equipment-ledger:1.0
docker push <仓库地址>/equipment-ledger:1.0
# 服务器：docker pull <仓库地址>/equipment-ledger:1.0
```

无仓库时直接导出镜像文件：

```bash
docker build -f deploy/docker/Dockerfile -t equipment-ledger:1.0 .
docker save -o equipment-ledger.tar equipment-ledger:1.0
# 上传 equipment-ledger.tar 到服务器后：
docker load -i equipment-ledger.tar
```

## 3. 启动服务

```bash
cd /opt/equipment-ledger/deploy/docker
docker compose up -d
docker compose ps
curl http://127.0.0.1:3000/api/v1/health
```

首次启动时 MySQL 容器会自动执行挂载的项目根目录 `equipment_ledger.sql`，建库建表并创建初始管理员 `admin`；登录成功后请立即修改密码。应用容器只通过 `DB_HOST=mysql` 连接，不会执行 `db:init`。

**必须同时上传项目根目录的 `equipment_ledger.sql`**：若该文件缺失，Docker 会把 `../../equipment_ledger.sql` 当作空目录挂载，MySQL 不会建表，应用容器会因 `users` 表不存在而反复重启。

## 4. 配置内网 HTTPS（小众端口，无需 sudo）

应用端口仍只绑定 `127.0.0.1:3000`；对外 HTTPS 由 `docker-compose.yml` 中的 `nginx` 容器提供，使用 `network_mode: host` 与小众端口 `18443`，**不需要宿主机 Nginx、不需要 sudo、不开 80 明文端口**。前提是当前 SSH 用户可执行 `docker ps`（若报 permission denied，需管理员一次性执行 `sudo usermod -aG docker <用户名>` 并重新登录）。

证书放在 `deploy/docker/certs/`（已被 `.gitignore`、`.dockerignore` 与迁移包排除，私钥不外发）。内网通常没有公网域名，可用内部 CA 签发或自签证书；证书 SAN 必须包含客户端实际访问的内网 IP 或内网域名：

```bash
cd /opt/equipment-ledger/deploy/docker
mkdir -p certs
openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
  -keyout certs/privkey.pem \
  -out certs/fullchain.pem \
  -subj "/CN=192.168.1.10" \
  -addext "subjectAltName=IP:192.168.1.10,DNS:ledger.internal"
chmod 600 certs/privkey.pem

# 核对 nginx.conf 的 listen 端口、allow 内网网段，再启动
docker compose up -d --build
curl -k https://127.0.0.1:18443/api/v1/health
```

在客户端把 `certs/fullchain.pem` 导入「受信任的根证书颁发机构」（Windows 可用 `certlm.msc` 或组策略分发），即可无警告访问 `https://192.168.1.10:18443`。若已有内部 CA，改为提交 CSR 由 CA 签发，客户端只需信任 CA 根证书。

端口与网络放行：`18443` > 1024，容器可直接绑定；需请管理员在内网安全组/防火墙放行 TCP 18443，来源限定公司内网网段。`nginx.conf` 中的 `allow/deny` 提供应用级来源限制，且使用 host 网络可拿到真实客户端 IP。前端 API 使用相对路径 `/api/v1`，随 HTTPS 端口自动走同一来源，无需改代码。

自签证书场景刻意不启用 HSTS，避免证书更换导致客户端被锁定；若日后换用受信任的内部 CA 证书，可按需添加 `Strict-Transport-Security` 响应头。

## 5. 迁移本地已有数据

首次启动前若已有本地数据，可先导出本地数据库与附件，再覆盖到容器持久化位置：

```bash
# 本地导出
mysqldump -uroot -proot --default-character-set=utf8mb4 --single-transaction --routines --triggers equipment_ledger > ledger_local.sql

# 上传到服务器后导入 MySQL 容器（初次 MySQL 容器建库完成后执行）
docker compose exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" --default-character-set=utf8mb4 equipment_ledger' < ledger_local.sql

# 附件拷贝到 deploy/docker/storage/attachments/ 并设置属主
cp -a attachments/. /opt/equipment-ledger/deploy/docker/storage/attachments/
```

更省事的做法：迁移前用 `npm run db:clean -- --yes` 清空本地测试数据，只保留一个 admin 账号，再按全新部署启动容器。

## 6. 备份与升级

```bash
# 备份数据库 + 附件（在 deploy/docker/ 下执行）
docker compose exec -T mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" \
  --default-character-set=utf8mb4 --single-transaction --routines --triggers equipment_ledger' > ledger_$(date +%Y%m%d_%H%M%S).sql
tar -czf storage_$(date +%Y%m%d_%H%M%S).tar.gz storage

# 升级代码：上传新代码后重建镜像并重启
docker compose build app && docker compose up -d
docker compose exec app npm run db:migrate
```

`db:migrate` 可重复执行，除结构升级外还包含型号代号勘误迁移（`STL -> STI`、`KJ743 -> KJ2305`，同步更新分类、型号目录、设备 `model_raw`、设备名称与导入批次记录），会保留已有设备与附件；若某账号已手工建过目标代号会中止并提示先处理冲突。

## 7. 迁移已有数据到内网服务器（仅数据打包 / 还原）

`migrate.sh` 只负责数据：`pack` 在源服务器生成 `deploy/docker/backups/ledger_*.sql` 与 `storage_*.tar.gz`（不含项目代码与镜像，代码与镜像由 `offline-pack.sh` 提供）；`restore` 是统一部署入口：自动检测 `backups/` 是否有数据，有则解包附件并导入数据库，无则按 `equipment_ledger.sql` 全新初始化；随后统一准备 `.env`、证书，启动全部容器并检查 HTTPS 健康状态。

```bash
# 源服务器：项目根目录执行
cd /opt/equipment-ledger
bash deploy/docker/migrate.sh pack

# 将 deploy/docker/backups/ledger_*.sql 与 storage_*.tar.gz
# 复制到目标项目（已由离线包解压、镜像已 docker load）的 deploy/docker/backups/ 后执行
bash /opt/equipment-ledger/deploy/docker/migrate.sh restore
```

`restore` 若发现缺少证书会按本机内网 IP 自动生成自签证书，并一并启动容器化 Nginx。内网需重新配置密码与 `JWT_SECRET`，核对 `nginx.conf` 的 `allow` 网段，并请管理员放行 TCP 18443。

## 8. 注意事项

- `mysql_data` 命名卷保存数据库，`./storage` 保存附件；两者都必须持久化并纳入备份，缺一会导致附件失联。
- `MYSQL_USER=ledger` 无 `CREATE DATABASE` 权限，建库由 MySQL 容器首次启动时的 root 初始化完成；后续结构升级执行 `npm run db:migrate`，不要执行 `npm run db:init`。
- 附件与导出链接通过 `?token=` 传递令牌，宿主机 Nginx 访问日志不要记录 `$request_uri`。
- 内网仅通过容器化 Nginx 的 HTTPS 小众端口 18443 对外提供服务，80 端口不开；证书 SAN 需覆盖客户端访问用的 IP/域名，并将证书导入客户端受信任根证书。
- 业务数据按 `owner_id` 隔离，管理员仅管理账号；不同账号的数据互不可见。

## 9. 完全离线部署（服务器无法访问任何外部镜像仓库）

`docker-compose.yml` 已为三个服务设置 `pull_policy: never`，不会尝试从公网拉取镜像。离线部署分「构建机打包」与「内网服务器导入」两步：

```bash
# 构建机（WSL / Linux，有外网与 Docker）：生成离线包
cd /opt/equipment-ledger
bash deploy/docker/offline-pack.sh [--include-env] [--include-certs]
# 输出 project_root/offline/ledger-images.tar.gz 与 ledger-offline-project.tar.gz

# 内网服务器（已预装 Docker Engine + compose 插件，无任何外网）
mkdir -p /opt
tar -xzf ledger-offline-project.tar.gz -C /opt
cd /opt/equipment-ledger/deploy/docker
docker load -i /path/to/ledger-images.tar.gz
bash deploy/docker/migrate.sh restore
```

`ledger-images.tar.gz` 含 `equipment-ledger:1.0`、`mysql:8.0`、`nginx:1.27-alpine` 与 `node:20-alpine`（保留基础镜像以便服务器离线重建 app）。`migrate.sh restore` 不会执行 `--build` 或 `pull`，直接使用本地镜像启动，并在缺少证书时自动按本机内网 IP 生成自签证书。若需迁移已有数据，先把 `migrate.sh pack` 生成的 `ledger_*.sql` 与 `storage_*.tar.gz` 放入目标项目 `deploy/docker/backups/`，再执行 `migrate.sh restore`；不放备份则按全新空库初始化。

前提：目标服务器必须已预装 Docker Engine 与 compose 插件；若服务器连 apt 源也无法访问，需在构建机提前下载对应系统版本的 docker-ce / containerd.io / docker-compose-plugin 离线安装包一并带上。构建机与服务器的 CPU 架构需一致（通常均为 linux/amd64），导出前可用 `docker image inspect mysql:8.0 --format '{{.Architecture}}'` 确认。