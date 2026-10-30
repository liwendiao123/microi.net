#!/usr/bin/env bash
# Microi吾码完全离线入口 v2026-10-29；复用在线安装逻辑，避免维护第二份过期编排。
set -Eeuo pipefail
umask 077
ROOT=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
RUNTIME=/opt/microi-offline/runtime
fail(){ printf 'Microi：%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail '离线安装需要 root，请先 su -，再重新执行原命令。'
[ "$(uname -m)" = x86_64 ] || fail '此包仅支持 Linux x86_64。'
[ -x "$RUNTIME/usr/bin/python3" ] || fail '缺少包内工具运行时，请用 sh microi-offline-linux-x86_64.zip 自解压入口。'
# CentOS sudo 的 secure_path 不含 /usr/local/bin；必须让父/子安装进程都能
# 找到新建 Docker 链接，而不是 Docker 服务已运行却在 command -v 时静默退出。
export PATH="$RUNTIME/usr/bin:$RUNTIME/bin:$RUNTIME/usr/sbin:$RUNTIME/sbin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
export XTABLES_LIBDIR="$RUNTIME/usr/lib/xtables"
python3 -I "$ROOT/offline/verify.py" "$ROOT"

# 内核、CPU 和 systemd 不是可由用户态包补齐的依赖；在写宿主前明确失败。
python3 -I - <<'PY'
import os,platform,re
v=tuple(map(int,re.match(r'(\d+)\.(\d+)',platform.release()).groups()))
if v<(4,18):raise SystemExit('Microi：此 Docker 包需要 Linux 内核 4.18+；CentOS 7 请升级操作系统。')
if not os.path.isdir('/run/systemd/system'):raise SystemExit('Microi：需要 systemd 管理的 Linux 服务器，容器 shell 不等同于干净服务器。')
if not re.search(r'\bavx\b',open('/proc/cpuinfo').read()):raise SystemExit('Microi：当前 MongoDB 镜像要求 CPU 支持 AVX。')
PY
case "${1:-}" in
  --check) echo 'Microi：包校验和基础宿主预检通过（尚未部署或验证服务）。'; exit 0;;
  '') ;;
  *) fail '支持 --check 或不带参数的新安装。';;
esac
[ ! -d /microi/compose ] && [ ! -d /microi/ops ] && [ ! -d /microi/panel ] || fail '检测到已有吾码安装目录，停止新装并保留数据。'
# Docker 展开层、数据库、导入临时文件与包解压体积分别计入预算。
python3 -I - "$ROOT/manifest.json" <<'PY'
import json,shutil,sys
m=json.load(open(sys.argv[1]));required=sum(x['unpackedBytes'] for x in m['images'])+12*1024**3
if shutil.disk_usage('/var/lib').free<required:raise SystemExit('Microi：Docker 数据盘空间不足，需要镜像展开大小加至少12 GiB余量。')
PY
bash "$ROOT/offline/install-runtime.sh" "$ROOT"
REAL_DOCKER=$(command -v docker)
"$REAL_DOCKER" compose version >/dev/null || fail '已有 Docker 缺少可用 Compose；请安装包内插件后重试。'

# 导入前禁止覆盖不同身份的既有镜像标签；保留其它任务的镜像。
python3 -I - "$ROOT" "$REAL_DOCKER" <<'PY'
import json,pathlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);docker=sys.argv[2]
sys.path.insert(0,str(root/'offline'))
from verify import image_matches
for row in json.load(open(root/'manifest.json'))['images']:
    old=image_matches(docker,row)
    if old is False:raise SystemExit('Microi：既有镜像标签身份不同，停止覆盖 '+row['image'])
    if old is None:subprocess.run([docker,'load','-i',str(root/row['archive'])],check=True)
    if image_matches(docker,row) is not True:raise SystemExit('Microi：docker load 后镜像身份不一致 '+row['image'])
PY
export MICROI_OFFLINE_ROOT="$ROOT"
export MICROI_OFFLINE_REAL_DOCKER="$REAL_DOCKER"
export MICROI_OFFLINE_REAL_CURL="$RUNTIME/usr/bin/curl"
export MICROI_SQL_ZIP_PATH="$ROOT/sql/microi_empty_mysql57.sql.zip"
export MICROI_SQL_SOURCE=custom MICROI_DATABASE_CHOICE=1 MICROI_OPS_OFFLINE=1
export MICROI_INSTALL_DISK_GUARD_PYTHON="$RUNTIME/usr/bin/python3"
# 进程外的磁盘保护/面板调用 Docker 时也经过同一离线命令边界。
WRAPPERS=$(mktemp -d /var/tmp/microi-offline-commands.XXXXXXXX)
trap 'status=$?; [ -d "$WRAPPERS" ] && [ ! -L "$WRAPPERS" ] && rm -r -- "$WRAPPERS"; exit "$status"' EXIT
cat > "$WRAPPERS/docker" <<'SH'
#!/bin/bash
set -eu
real=${MICROI_OFFLINE_REAL_DOCKER:?}
if [ "${1:-}" = pull ]; then
  shift
  for image in "$@"; do "$real" image inspect "$image" >/dev/null; done
  exit 0
fi
if [ "${1:-}" = compose ]; then
  for arg in "$@"; do
    case "$arg" in pull|build) echo 'Microi：离线模式禁止联网拉取或构建。' >&2; exit 1;; esac
  done
  args=()
  for arg in "$@"; do
    args+=("$arg")
    if [ "$arg" = up ]; then args+=(--pull never --no-build); fi
  done
  exec "$real" "${args[@]}"
fi
if [ "${1:-}" = run ] || [ "${1:-}" = create ]; then
  action=$1;shift;exec "$real" "$action" --pull=never "$@"
fi
exec "$real" "$@"
SH
cat > "$WRAPPERS/curl" <<'SH'
#!/bin/bash
set -eu
# 核心安装仅需本机探针；遗漏的下载点立即失败，不在外网等待。
for arg in "$@"; do
  case "$arg" in
    http://127.0.0.1:*|http://localhost:*|http://\[::1\]:*|https://127.0.0.1:*) ;;
    http://*|https://*) echo 'Microi：离线模式拒绝外网请求。' >&2; exit 1;;
  esac
done
exec "${MICROI_OFFLINE_REAL_CURL:?}" "$@"
SH
for name in apt apt-get yum dnf wget; do
  printf '#!/bin/sh\necho "Microi：离线模式禁止联网安装软件包。" >&2\nexit 1\n' > "$WRAPPERS/$name"
done
chmod 700 "$WRAPPERS/"*
export PATH="$WRAPPERS:$PATH"
bash "$ROOT/install-microi.sh"
# 面板是离线核心交付的一部分；在线流程视其为可选时，这里仍严格验收。
docker inspect microi-panel --format '{{.State.Running}}' | grep -qx true || fail '吾码服务器面板未运行，本次安装未完成。'
curl --noproxy '*' --insecure --fail --silent --max-time 10 https://127.0.0.1:61890/health >/dev/null || fail '吾码服务器面板健康检查未通过。'
echo 'Microi：离线核心平台与服务器面板安装验证通过。'
