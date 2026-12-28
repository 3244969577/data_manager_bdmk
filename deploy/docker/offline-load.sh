# 在离线内网服务器上执行（项目代码已解压到 /opt/equipment-ledger，镜像已 docker load）
# 配合 docker-compose.yml 中的 pull_policy: never，全程不访问任何外部镜像仓库
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

for img in equipment-ledger:1.0 mysql:8.0 nginx:1.27-alpine; do
  docker image inspect "$img" >/dev/null 2>&1 || {
    echo "缺少本地镜像 $img，请先执行：docker load -i ledger-images.tar.gz" >&2
    exit 1
  }
done

mkdir -p certs storage/attachments
if [ ! -f .env ]; then
  cp .env.example .env
  echo "已由 .env.example 生成 .env，请立即修改 MYSQL_ROOT_PASSWORD、DB_PASSWORD、JWT_SECRET"
fi

if [ ! -f certs/fullchain.pem ] || [ ! -f certs/privkey.pem ]; then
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
  echo "已生成自签证书 SAN=$IP，请核对 nginx.conf 的 allow 网段与客户端访问地址"
fi

# 注意：不要加 --build，直接使用本地已加载的 equipment-ledger:1.0 镜像
docker compose up -d
docker compose exec nginx nginx -s reload 2>/dev/null || true
echo "离线部署完成：https://$(hostname -I 2>/dev/null | awk '{print $1}' || true):18443"
