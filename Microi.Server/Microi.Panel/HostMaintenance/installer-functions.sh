# 此模板由 tools/sync-disk-guard-installer.mjs 展开为自包含安装器；不要手工编辑生成段。
microi_root_controlled_path() {
  local item="$1" metadata owner mode
  [[ "$item" == /* ]] || return 1
  while :; do
    [ ! -L "$item" ] || return 1
    metadata=$(stat -c '%u %a' -- "$item") || return 1
    read -r owner mode <<< "$metadata"
    [[ "$owner" == 0 && "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 8#022) == 0 )) || return 1
    [ "$item" != / ] || return 0
    item=$(dirname -- "$item")
  done
}

microi_install_disk_guard() (
  set -e
  [ "$(id -u)" = 0 ] || { printf 'Microi：宿主维护安装需要 root。\n' >&2; exit 1; }
  local base=/opt/microi-disk-guard stage selected='' candidate resolved mode
  for candidate in / /opt "$base"; do
    [ ! -L "$candidate" ] || { printf 'Microi：维护安装路径不能是软链接。\n' >&2; exit 1; }
    if [ -e "$candidate" ]; then
      mode=$(stat -c %a "$candidate")
      [ "$(stat -c %u "$candidate")" = 0 ] && [ "$((8#$mode & 8#022))" = 0 ] || { printf 'Microi：维护安装目录不受 root 控制。\n' >&2; exit 1; }
    fi
  done
  if [ -e "$base" ] && [ "$(stat -c %a "$base")" != 700 ]; then printf 'Microi：已有维护目录权限异常，保留现场。\n' >&2; exit 1; fi
  for candidate in "${MICROI_INSTALL_DISK_GUARD_PYTHON:-}" /opt/microi-offline/runtime/usr/bin/python3 /opt/microi-panel-runtime-3.11.18-20261026/python/bin/python3 "$(command -v python3 || true)" "$base/python-3.11.18/python/bin/python3"; do
    [ -n "$candidate" ] || continue
    resolved=$(readlink -e -- "$candidate") || continue
    if [[ "$resolved" =~ ^/[a-zA-Z0-9._+/.-]+$ ]] && [ -f "$resolved" ] && [ -x "$resolved" ] \
      && microi_root_controlled_path "$resolved" \
      && "$resolved" -I -B -c 'import sys,sqlite3,socket; assert sys.version_info >= (3,9)' >/dev/null 2>&1; then
      selected=$resolved
      break
    fi
  done
  if [ -z "$selected" ]; then
    printf 'Microi：启用独立磁盘维护服务需要已有的、受 root 控制的 Python 3.9+。\n' >&2
    exit 1
  fi
  install -d -m 700 "$base" || exit 1
  stage=$(mktemp -d "$base/.source.XXXXXXXX") || exit 1
  trap 'case "$stage" in /opt/microi-disk-guard/.source.*) [ ! -L "$stage" ] && rm -r -- "$stage";; esac' EXIT
  cat > "$stage/daemon.py" <<'MICROI_DISK_GUARD_DAEMON_SOURCE'
@@DAEMON_SOURCE@@
MICROI_DISK_GUARD_DAEMON_SOURCE
  cat > "$stage/install.sh" <<'MICROI_DISK_GUARD_INSTALL_SOURCE'
@@INSTALL_SOURCE@@
MICROI_DISK_GUARD_INSTALL_SOURCE
  chmod 600 "$stage/daemon.py" "$stage/install.sh"
  bash "$stage/install.sh" --python "$selected"
)

microi_disk_guard_active() {
  [ -S /run/microi-disk-guard/control.sock ] || systemctl is-active --quiet microi-disk-guard.service 2>/dev/null
}

microi_disk_guard_connect() {
  local daemon
  [ ! -L /opt/microi-disk-guard ] && [ "$(stat -c %u:%a /opt/microi-disk-guard 2>/dev/null)" = 0:700 ] || return 1
  [ -f /opt/microi-disk-guard/python-path ] && [ ! -L /opt/microi-disk-guard/python-path ] || return 1
  [ "$(stat -c %u:%a /opt/microi-disk-guard/python-path)" = 0:600 ] || return 1
  MICROI_DISK_GUARD_PYTHON=$(cat /opt/microi-disk-guard/python-path) || return 1
  [ -x "$MICROI_DISK_GUARD_PYTHON" ] && microi_root_controlled_path "$MICROI_DISK_GUARD_PYTHON" || return 1
  daemon=$(readlink -e /opt/microi-disk-guard/current/daemon.py) || return 1
  [[ "$daemon" =~ ^/opt/microi-disk-guard/releases/[a-f0-9]{64}/daemon\.py$ ]] \
    && microi_root_controlled_path "$daemon" || return 1
  MICROI_DISK_GUARD_DAEMON="$daemon"
  "$MICROI_DISK_GUARD_PYTHON" -I -B "$MICROI_DISK_GUARD_DAEMON" status >/dev/null
}

microi_check_disk_space() {
  local directory="$1" minimum_kib="$2" usage available percent inode_percent mount_options
  if command -v findmnt >/dev/null 2>&1; then
    if ! mount_options=$(findmnt -n -o OPTIONS -T "$directory") || [[ ",$mount_options," == *,ro,* ]]; then
      printf 'Microi：%s 的挂载状态无法确认或处于只读，停止新增写入。\n' "$directory" >&2
      return 1
    fi
  fi
  if ! usage=$(LC_ALL=C df -Pk -- "$directory") \
    || ! read -r available percent < <(awk 'NR == 2 {gsub(/%/, "", $5); print $4, $5}' <<< "$usage") \
    || ! [[ "$available" =~ ^[0-9]+$ && "$percent" =~ ^[0-9]+$ ]]; then
    printf 'Microi：无法读取 %s 的可用磁盘空间。\n' "$directory" >&2
    return 1
  fi
  if [ "$available" -lt "$minimum_kib" ]; then
    printf 'Microi：%s 可用空间不足（当前 %s MiB，至少需要 %s MiB）。\n' \
      "$directory" "$((available / 1024))" "$(((minimum_kib + 1023) / 1024))" >&2
    return 1
  fi
  if ! usage=$(LC_ALL=C df -Pi -- "$directory"); then
    printf 'Microi：无法读取 %s 的 inode 容量。\n' "$directory" >&2
    return 1
  fi
  inode_percent=$(awk 'NR == 2 {gsub(/%/, "", $5); print $5}' <<< "$usage")
  if [ "$percent" -ge "${3:-100}" ] || { [[ "$inode_percent" =~ ^[0-9]+$ ]] && [ "$inode_percent" -ge 90 ]; }; then
    printf 'Microi：%s 的磁盘空间或 inode 使用率已达到保护阈值，暂停新增写入。\n' "$directory" >&2
    return 1
  fi
}

microi_disk_run() {
  # 只拦截拉取/创建路径；只读 config/version 等仍沿用原调用，维护命令不进入业务 API。
  local mutation=0 argument operation pins docker_root
  local required_bytes="${MICROI_INSTALL_DISK_REQUIRED_BYTES:-2147483648}"
  for argument in "$@"; do case "$argument" in pull|up) mutation=1;; esac; done
  if [ "$mutation" != 1 ]; then "$@"; return $?; fi
  [[ "$required_bytes" =~ ^(0|[1-9][0-9]{0,17})$ ]] || return 1
  if [ "${MICROI_DISK_GUARD_REQUIRED:-0}" != 1 ] && ! microi_disk_guard_active; then
    # 核心安装直接检查真实 Docker 数据盘；没有维护服务时只做容量保护，绝不自行删镜像。
    docker_root=$(docker info --format '{{.DockerRootDir}}') || return 1
    [[ "$docker_root" == /* && -d "$docker_root" ]] || {
      printf 'Microi：无法确认本机 Docker 数据目录，停止拉取或创建容器。\n' >&2
      return 1
    }
    microi_check_disk_space "$docker_root" "$((5 * 1024 * 1024 + (required_bytes + 1023) / 1024))" 90 || return 1
    "$@"
    return $?
  fi
  if ! microi_disk_guard_connect; then
    printf 'Microi：现有宿主磁盘维护未就绪，保持原服务并停止新增下载/编排。\n' >&2
    return 1
  fi
  operation="install-$$-$(cat /proc/sys/kernel/random/uuid)"
  pins=$("$MICROI_DISK_GUARD_PYTHON" -I -B -c 'import json,sys;print(json.dumps([x for x in sys.argv[1:] if x]))' "${API_IMAGE:-}" "${CLIENT_IMAGE:-}") || return 1
  "$MICROI_DISK_GUARD_PYTHON" -I -B "$MICROI_DISK_GUARD_DAEMON" guarded \
    --operation "$operation" --images "$pins" --required-bytes "$required_bytes" -- "$@"
}

microi_disk_enroll_existing() {
  local name role expected count=0
  if [ "${MICROI_DISK_GUARD_REQUIRED:-0}" != 1 ] && ! microi_disk_guard_active; then return 0; fi
  microi_disk_guard_connect || return 1
  for name in microi-install-api microi-install-client microi-install-database microi-install-mysql57 microi-install-mysql80 \
    microi-install-sqlserver2022 microi-install-dm8 microi-install-postgresql17 microi-install-redis microi-install-mongodb microi-install-minio microi-panel microi-ops; do
    if ! docker container inspect "$name" >/dev/null 2>&1; then continue; fi
    role=data; expected=''
    case "$name" in
      microi-install-api) role=api; expected="${API_IMAGE:-registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest}";;
      microi-install-client) role=web; expected="${CLIENT_IMAGE:-registry.cn-hangzhou.aliyuncs.com/microios/microi-client:latest}";;
    esac
    "$MICROI_DISK_GUARD_PYTHON" -I -B "$MICROI_DISK_GUARD_DAEMON" enroll --name "$name" --role "$role" --expected-repository "$expected" >/dev/null || return 1
    count=$((count+1))
  done
  printf 'Microi：本次按实际容器登记 %s 个维护对象；data 仅监测数据盘，数据库数据卷不参与清理。\n' "$count"
}
