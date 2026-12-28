#!/usr/bin/env bash
# 数据备份与统一部署/还原脚本（仅数据打包；项目代码与镜像由 offline-pack.sh 提供）
#
# 源服务器（项目目录内执行，生成 deploy/docker/backups/ledger_*.sql 与 storage_*.tar.gz）：
#   bash deploy/docker/migrate.sh pack
# 目标服务器（需先 docker load 镜像；backups/ 有数据时自动导入，无数据时全新初始化）：
#   bash deploy/docker/migrate.sh restore
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
BACKUP_DIR="$SCRIPT_DIR/backups"

need() { command -v "$1" >/dev/null 2>&1 || { echo "缺少命令：$1" >&2; exit 1; }; }

do_pack() {
  need docker
  need tar
  [ -f "$SCRIPT_DIR/.env" ] || { echo "缺少 $SCRIPT_DIR/.env" >&2; exit 1; }
  docker compose -f "$COMPOSE_FILE" ps mysql | grep -q 'Up' || { echo "MySQL 容器未运行，请先启动服务" >&2; exit 1; }

  STAMP="$(date +%Y%m%d_%H%M%S)"
  mkdir -p "$BACKUP_DIR"
  rm -f "$BACKUP_DIR"/ledger_*.sql "$BACKUP_DIR"/storage_*.tar.gz

  echo "[1/2] 导出 MySQL 数据库..."
  docker compose -f "$COMPOSE_FILE" exec -T mysql sh -c \
    'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --default-character-set=utf8mb4 --single-transaction --routines --triggers "$MYSQL_DATABASE"' \
    > "$BACKUP_DIR/ledger_$STAMP.sql"

  echo "[2/2] 打包附件目录..."
  tar -czf "$BACKUP_DIR/storage_$STAMP.tar.gz" -C "$SCRIPT_DIR" storage

  echo "数据备份完成："
  ls -lh "$BACKUP_DIR/ledger_$STAMP.sql" "$BACKUP_DIR/storage_$STAMP.tar.gz"
  echo "将上面两个文件复制到目标项目的 deploy/docker/backups/ 后执行 migrate.sh restore"
}

do_restore() {
  need docker
  need tar
  need openssl
  cd "$SCRIPT_DIR"

  [ -f "$SCRIPT_DIR/docker-compose.yml" ] && [ -f "$PROJECT_ROOT/equipment_ledger.sql" ] || {
    echo "项目结构不完整，请确认解压到 /opt/equipment-ledger" >&2; exit 1;
  }

  # compose 已设 pull_policy: never，启动前确认本地镜像齐全
  for img in equipment-ledger:1.0 mysql:8.0 nginx:1.27-alpine; do
    docker image inspect "$img" >/dev/null 2>&1 || {
      echo "缺少本地镜像 $img，请先执行：docker load -i ledger-images.tar.gz" >&2
      exit 1
    }
  done

  SQL_FILE="$(ls -1t "$BACKUP_DIR"/ledger_*.sql 2>/dev/null | head -n 1 || true)"
  STORAGE_FILE="$(ls -1t "$BACKUP_DIR"/storage_*.tar.gz 2>/dev/null | head -n 1 || true)"
  if [ -n "$SQL_FILE" ] || [ -n "$STORAGE_FILE" ]; then
    [ -n "$SQL_FILE" ] && [ -n "$STORAGE_FILE" ] || {
      echo "备份不完整：deploy/docker/backups/ 需同时提供 ledger_*.sql 与 storage_*.tar.gz" >&2
      exit 1
    }
    RESTORE_DATA=1
  else
    RESTORE_DATA=0
  fi

  mkdir -p "$SCRIPT_DIR/certs" "$SCRIPT_DIR/storage/attachments"

  echo "[1/5] 准备 .env（内网请使用独立密码与 JWT_SECRET）..."
  if [ ! -f "$SCRIPT_DIR/.env" ]; then
    cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"
    echo "已生成 .env，请立即修改 MYSQL_ROOT_PASSWORD、DB_PASSWORD、JWT_SECRET"
  fi

  echo "[2/5] 检查 HTTPS 证书（缺失时自动生成自签证书）..."
  if [ ! -f "$SCRIPT_DIR/certs/fullchain.pem" ] || [ ! -f "$SCRIPT_DIR/certs/privkey.pem" ]; then
    IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
    [ -n "$IP" ] || IP="127.0.0.1"
    KEY_OUT="$SCRIPT_DIR/certs/privkey.pem"
    CRT_OUT="$SCRIPT_DIR/certs/fullchain.pem"
    if command -v cygpath >/dev/null 2>&1; then
      KEY_OUT="$(cygpath -w "$KEY_OUT")"
      CRT_OUT="$(cygpath -w "$CRT_OUT")"
    fi
    MSYS_NO_PATHCONV=1 openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
      -keyout "$KEY_OUT" -out "$CRT_OUT" \
      -subj "/CN=$IP" -addext "subjectAltName=IP:$IP"
    chmod 600 "$SCRIPT_DIR/certs/privkey.pem"
    echo "已生成自签证书，SAN=$IP；请核对 nginx.conf 的 listen 地址与客户端访问 IP 一致"
  fi

  if [ "$RESTORE_DATA" = "1" ]; then
    echo "[3/5] 解包附件并导入数据库备份..."
    tar -xzf "$STORAGE_FILE" -C "$SCRIPT_DIR"
    chmod -R u+rwX "$SCRIPT_DIR/storage"
    docker compose -f "$COMPOSE_FILE" up -d mysql
    HEALTH=""
    for i in $(seq 1 60); do
      CID="$(docker compose -f "$COMPOSE_FILE" ps -q mysql 2>/dev/null || true)"
      [ -n "$CID" ] && HEALTH="$(docker inspect -f '{{.State.Health.Status}}' "$CID" 2>/dev/null || true)"
      [ "$HEALTH" = "healthy" ] && break
      sleep 2
    done
    [ "$HEALTH" = "healthy" ] || { echo "MySQL 健康检查未通过，请检查 docker compose logs mysql" >&2; exit 1; }
    docker compose -f "$COMPOSE_FILE" exec -T mysql sh -c \
      'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" --default-character-set=utf8mb4 "$MYSQL_DATABASE"' < "$SQL_FILE"
  else
    echo "[3/5] 全新初始化：无数据备份，按 equipment_ledger.sql 建立空库与默认目录"
  fi

  echo "[4/5] 启动全部服务（使用本地镜像，不执行 build/pull）..."
  docker compose -f "$COMPOSE_FILE" up -d
  docker compose -f "$COMPOSE_FILE" exec nginx nginx -s reload 2>/dev/null || true

  echo "[5/5] 验证 HTTPS 服务..."
  OK=0
  for i in $(seq 1 30); do
    if docker compose -f "$COMPOSE_FILE" exec -T app node -e \
      'const https=require("https");https.get("https://127.0.0.1:18443/api/v1/health",{rejectUnauthorized:false},r=>{let d="";r.on("data",c=>d+=c);r.on("end",()=>{try{process.exit(r.statusCode===200&&JSON.parse(d).code===0?0:1)}catch(e){process.exit(1)}})}).on("error",()=>process.exit(1))'; then
      OK=1
      break
    fi
    sleep 2
  done
  [ "$OK" = "1" ] || { echo "HTTPS 健康检查未通过，请检查 docker compose logs nginx app" >&2; exit 1; }

  if [ "$RESTORE_DATA" = "1" ]; then echo "部署完成（模式：数据还原）"; else echo "部署完成（模式：全新初始化）"; fi
  echo "HTTPS 服务已通过容器化 Nginx 监听 18443（allow/deny 限制内网网段）。"
  echo "下一步：请管理员放行内网安全组 TCP 18443；核对 nginx.conf 的 allow 网段，并把 deploy/docker/certs/fullchain.pem 导入客户端受信任根证书。"
}

case "${1:-}" in
  pack) do_pack ;;
  restore) do_restore ;;
  *) echo "用法：bash $0 {pack|restore}" >&2; exit 1 ;;
esac
