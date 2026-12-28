# 在可联网且装有 Docker 的构建机（如 WSL）执行，生成完全离线部署包
# 用法：bash deploy/docker/offline-pack.sh [--include-env] [--include-certs]
# 输出目录：项目根 offline/，包含 ledger-images.tar.gz 与 ledger-offline-project.tar.gz
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BASE="$(basename "$PROJECT_ROOT")"
PARENT="$(dirname "$PROJECT_ROOT")"
OUT_DIR="$PROJECT_ROOT/offline"
mkdir -p "$OUT_DIR"

APP_IMAGE="equipment-ledger:1.0"
BASE_IMAGE="node:20-alpine"
MYSQL_IMAGE="mysql:8.0"
NGINX_IMAGE="nginx:1.27-alpine"

echo "[1/4] 构建应用镜像..."
docker build -f "$SCRIPT_DIR/Dockerfile" -t "$APP_IMAGE" "$PROJECT_ROOT"

echo "[2/4] 拉取运行与基础镜像..."
docker pull "$BASE_IMAGE"
docker pull "$MYSQL_IMAGE"
docker pull "$NGINX_IMAGE"

echo "[3/4] 导出镜像（含 node:20-alpine 以便离线重建 app）..."
docker save "$APP_IMAGE" "$MYSQL_IMAGE" "$NGINX_IMAGE" "$BASE_IMAGE" -o "$OUT_DIR/ledger-images.tar"
gzip -f "$OUT_DIR/ledger-images.tar"

echo "[4/4] 打包项目代码..."
EXCLUDES=(
  --exclude="$BASE/node_modules"
  --exclude="$BASE/.git"
  --exclude="$BASE/deploy/docker/storage"
  --exclude="$BASE/deploy/docker/backups"
  --exclude="$BASE/offline"
  --exclude="$BASE/*.tar.gz"
  --exclude="$BASE/*.tar"
)
[[ " $* " == *" --include-env "* ]]   || EXCLUDES+=(--exclude="$BASE/deploy/docker/.env")
[[ " $* " == *" --include-certs "* ]] || EXCLUDES+=(--exclude="$BASE/deploy/docker/certs")
tar -czf "$OUT_DIR/ledger-offline-project.tar.gz" -C "$PARENT" "${EXCLUDES[@]}" "$BASE"

echo "完成："
ls -lh "$OUT_DIR"
echo "将 offline/ 下两个文件（以及需要迁移的 SQL 备份与附件包）上传到离线服务器。"
