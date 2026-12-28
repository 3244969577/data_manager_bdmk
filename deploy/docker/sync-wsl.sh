# 将 Windows 源项目同步到 WSL 原生目录，并重建 app 镜像、执行数据库迁移
#
# 从 Windows PowerShell 调用（首次即可执行）：
#   wsl -e bash -lc "bash '/mnt/d/0_MyFiles/AI/CodeBuddy/Projects/防冲资料管理/deploy/docker/sync-wsl.sh'"
# 在 WSL 中调用（项目已同步过）：
#   bash ~/equipment-ledger/deploy/docker/sync-wsl.sh
# 仅同步代码、不重启服务：在命令末尾加 --sync-only
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DEFAULT_SRC="/mnt/d/0_MyFiles/AI/CodeBuddy/Projects/防冲资料管理"

case "$ROOT" in
  /mnt/*) SRC="$ROOT";                DST="${DST:-$HOME/equipment-ledger}" ;;
  *)      SRC="${SRC:-$DEFAULT_SRC}"; DST="$ROOT" ;;
esac
[ -d "$SRC/src" ] || { echo "找不到源项目：$SRC" >&2; exit 1; }
mkdir -p "$DST"

EXCLUDES=(
  --exclude='node_modules'
  --exclude='.git'
  --exclude='deploy/docker/storage'
  --exclude='deploy/docker/.env'
  --exclude='deploy/docker/certs'
  --exclude='deploy/docker/backups'
  --exclude='*.tar.gz'
)

if command -v rsync >/dev/null 2>&1; then
  echo "[1/3] rsync 同步：$SRC -> $DST"
  rsync -a --delete "${EXCLUDES[@]}" "$SRC/" "$DST/"
else
  echo "[1/3] 未安装 rsync，改用 tar 同步（不删除目标已移除的文件；建议 sudo apt install rsync）"
  tar -C "$SRC" "${EXCLUDES[@]}" -cf - . | tar -C "$DST" -xf -
fi

if [[ "${1:-}" == "--sync-only" ]]; then
  echo "同步完成（--sync-only，未重启服务）"
  exit 0
fi

echo "[2/3] 重建 app 镜像并重载 Nginx"
cd "$DST/deploy/docker"
docker compose build app && docker compose up -d app
docker compose exec nginx nginx -s reload 2>/dev/null || true

echo "[3/3] 执行数据库迁移（结构升级 + 型号代号勘误）"
docker compose exec app npm run db:migrate
echo "更新完成，当前访问地址：https://$(hostname -I 2>/dev/null | awk '{print $1}' || true):18443"
