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

microi_disk_guard_platform() {
  case "$(uname -m)" in
    x86_64|amd64) printf 'linux-x64\n' ;;
    aarch64|arm64) printf 'linux-arm64\n' ;;
    *) printf 'Microi：此 Linux 架构暂无宿主磁盘维护制品。\n' >&2; return 1 ;;
  esac
}

microi_install_disk_guard() (
  set -e
  [ "$(id -u)" = 0 ] || { printf 'Microi：宿主维护安装需要 root。\n' >&2; exit 1; }
  local base=/opt/microi-disk-guard stage candidate mode platform expected url artifact
  for candidate in / /opt "$base"; do
    [ ! -L "$candidate" ] || { printf 'Microi：维护安装路径不能是软链接。\n' >&2; exit 1; }
    if [ -e "$candidate" ]; then
      mode=$(stat -c %a "$candidate")
      [ "$(stat -c %u "$candidate")" = 0 ] && [ "$((8#$mode & 8#022))" = 0 ] || { printf 'Microi：维护安装目录不受 root 控制。\n' >&2; exit 1; }
    fi
  done
  if [ -e "$base" ] && [ "$(stat -c %a "$base")" != 700 ]; then printf 'Microi：已有维护目录权限异常，保留现场。\n' >&2; exit 1; fi
  platform=$(microi_disk_guard_platform) || exit 1
  case "$platform" in
@@GUARD_RELEASE_CASES@@
  esac
  candidate="$base/releases/$expected/microi-disk-guard"
  if [ ! -f "$candidate" ] && [ -n "${MICROI_OFFLINE_ROOT:-}" ]; then
    candidate="$MICROI_OFFLINE_ROOT/runtime/microi-disk-guard-$platform"
    [ -f "$candidate" ] && [ ! -L "$candidate" ] \
      || { printf 'Microi：经过校验的离线包缺少宿主磁盘维护制品，请使用新版离线包。\n' >&2; exit 1; }
  fi
  install -d -m 700 "$base" || exit 1
  stage=$(mktemp -d "$base/.source.XXXXXXXX") || exit 1
  trap 'case "$stage" in /opt/microi-disk-guard/.source.*) [ ! -L "$stage" ] && rm -r -- "$stage";; esac' EXIT
  artifact="$stage/microi-disk-guard"
  if [ -f "$candidate" ]; then
    if [ -z "${MICROI_OFFLINE_ROOT:-}" ] || [[ "$candidate" == "$base/"* ]]; then
      microi_root_controlled_path "$candidate" || exit 1
    fi
    install -m 600 "$candidate" "$artifact" || exit 1
  else
    printf 'Microi：正在下载已固定摘要的 .NET 宿主磁盘维护制品（%s）。\n' "$platform"
    curl --fail --silent --show-error --location --max-redirs 3 --proto '=https' --proto-redir '=https' --tlsv1.2 \
      --connect-timeout 12 --max-time 120 --retry 1 --max-filesize 33554432 "$url" -o "$artifact" \
      || { printf 'Microi：无法下载宿主维护制品，原服务未切换。\n' >&2; exit 1; }
  fi
  [ "$(stat -c %s -- "$artifact")" -le 33554432 ] \
    && printf '%s  %s\n' "$expected" "$artifact" | sha256sum -c --status \
    || { printf 'Microi：宿主维护制品大小或摘要复核失败。\n' >&2; exit 1; }
  cat > "$stage/install.sh" <<'MICROI_DISK_GUARD_INSTALL_SOURCE' || exit 1
@@INSTALL_SOURCE@@
MICROI_DISK_GUARD_INSTALL_SOURCE
  bash "$stage/install.sh" --binary "$artifact" --sha256 "$expected"
)

microi_disk_guard_active() {
  [ -S /run/microi-disk-guard/control.sock ] || systemctl is-active --quiet microi-disk-guard.service 2>/dev/null
}

cswork_host_bind_alias() {
  local name="$1" target="$2" alias_path="/cswork/host/$1" directory
  case "$name:$target" in
    auth-guard:/run/microi-auth-guard|disk-guard:/run/microi-disk-guard|disk-logs:/var/lib/microi-disk-guard/logs) ;;
    *) return 1 ;;
  esac
  microi_root_controlled_path "$target" || return 1
  for directory in /cswork /cswork/host; do
    if [ ! -e "$directory" ] && [ ! -L "$directory" ]; then
      install -d -m 755 -- "$directory" || return 1
    fi
    [ -d "$directory" ] && microi_root_controlled_path "$directory" || return 1
  done
  if [ ! -e "$alias_path" ] && [ ! -L "$alias_path" ]; then
    ln -sT -- "$target" "$alias_path" || return 1
  fi
  [ -L "$alias_path" ] && [ "$(readlink -- "$alias_path")" = "$target" ]
}

microi_disk_audit_mount() {
  local state=/var/lib/microi-disk-guard directory mount_source
  microi_root_controlled_path /var/lib || return 1
  for directory in "$state" "$state/logs"; do
    if [ -e "$directory" ] || [ -L "$directory" ]; then
      if ! microi_root_controlled_path "$directory" \
        || [ "$(LC_ALL=C stat -c '%F:%a' -- "$directory")" != directory:700 ]; then
        printf 'Microi：宿主磁盘维护日志目录的归属或权限异常，保留现场。\n' >&2
        return 1
      fi
    else
      install -d -m 700 -- "$directory" || return 1
    fi
  done
  mount_source="$state/logs"
  if [ "${CSWORK_HOST_ALIASES:-0}" = 1 ]; then
    cswork_host_bind_alias disk-logs "$mount_source" || return 1
    mount_source=/cswork/host/disk-logs
  fi
  cat <<MICROI_DISK_AUDIT_MOUNT
      - type: bind
        source: $mount_source
        target: /app/host-disk-guard-logs
        bind:
          create_host_path: false
MICROI_DISK_AUDIT_MOUNT
}

microi_disk_guard_connect() {
  local binary expected_sha
  [ ! -L /opt/microi-disk-guard ] && [ "$(stat -c %u:%a /opt/microi-disk-guard 2>/dev/null)" = 0:700 ] || return 1
  binary=$(readlink -e /opt/microi-disk-guard/current/microi-disk-guard) || return 1
  [[ "$binary" =~ ^/opt/microi-disk-guard/releases/([a-f0-9]{64})/microi-disk-guard$ ]] || return 1
  expected_sha="${BASH_REMATCH[1]}"
  [ -f "$binary" ] && [ -x "$binary" ] && microi_root_controlled_path "$binary" || return 1
  "$binary" ready --expect-sha256 "$expected_sha" >/dev/null || return 1
  MICROI_DISK_GUARD_BINARY="$binary"
}

microi_disk_guard_migrate_active() {
  if microi_disk_guard_active && [ ! -e /opt/microi-disk-guard/current/microi-disk-guard ]; then
    # 安装程序核对旧单元和发行归属，确认可回退后才会替换运行中的旧服务。
    microi_install_disk_guard || return 1
  fi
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
  if ! microi_disk_guard_migrate_active || ! microi_disk_guard_connect; then
    printf 'Microi：现有宿主磁盘维护未就绪，保持原服务并停止新增下载/编排。\n' >&2
    return 1
  fi
  operation="install-$$-$(cat /proc/sys/kernel/random/uuid)"
  pins='['
  for argument in "${API_IMAGE:-}" "${CLIENT_IMAGE:-}"; do
    [ -n "$argument" ] || continue
    [[ "${#argument}" -le 500 && "$argument" =~ ^[a-zA-Z0-9./_:@-]+$ ]] || return 1
    [ "$pins" = '[' ] || pins="$pins,"
    pins="$pins\"$argument\""
  done
  pins="$pins]"
  "$MICROI_DISK_GUARD_BINARY" guarded \
    --operation "$operation" --images "$pins" --required-bytes "$required_bytes" -- "$@"
}

microi_disk_enroll_existing() {
  local name role expected count=0 prefix=microi-install default_panel=microi-panel repository
  if [ "${MICROI_DISK_GUARD_REQUIRED:-0}" != 1 ] && ! microi_disk_guard_active; then return 0; fi
  microi_disk_guard_migrate_active && microi_disk_guard_connect || return 1
  if [ "${CSWORK_HOST_ALIASES:-0}" = 1 ]; then
    prefix=cswork-install
    default_panel=cswork-panel
  fi
  local -a names=("$prefix"-{api,client,database,mysql57,mysql80,sqlserver2022,dm8,postgresql17,redis,mongodb,minio} "$default_panel")
  if [ "$prefix" = cswork-install ]; then
    names+=("$prefix"-{api-dev,client-dev})
  else
    names+=(microi-ops)
  fi
  for name in "${names[@]}"; do
    if ! docker container inspect "$name" >/dev/null 2>&1; then continue; fi
    role=data; expected=''
    case "$name" in
      microi-install-api) role=api; expected="${API_IMAGE:-registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest}";;
      microi-install-client) role=web; expected="${CLIENT_IMAGE:-registry.cn-hangzhou.aliyuncs.com/microios/microi-client:latest}";;
      cswork-install-api|cswork-install-api-dev|cswork-install-client|cswork-install-client-dev)
        repository=$(docker container inspect --format '{{.Config.Image}}' "$name") || return 1
        case "$name:$repository" in
          cswork-install-api*:registry.cn-beijing.aliyuncs.com/itdos/cswork-api[:@]*|cswork-install-api*:registry.cn-beijing.aliyuncs.com/itdos/cswork-api-dev[:@]*|cswork-install-api*:registry.cn-hangzhou.aliyuncs.com/microios/microi-api[:@]*|cswork-install-api*:registry.cn-hangzhou.aliyuncs.com/microios/microi-api-dev[:@]*|cswork-install-api*:localhost/cswork/cswork-api[:@]*|cswork-install-api*:localhost/cswork/cswork-api-dev[:@]*)
            role=api; expected="$repository";;
          cswork-install-client*:registry.cn-beijing.aliyuncs.com/itdos/cswork-client[:@]*|cswork-install-client*:registry.cn-beijing.aliyuncs.com/itdos/cswork-client-dev[:@]*|cswork-install-client*:registry.cn-hangzhou.aliyuncs.com/microios/microi-client[:@]*|cswork-install-client*:registry.cn-hangzhou.aliyuncs.com/microios/microi-client-dev[:@]*|cswork-install-client*:localhost/cswork/cswork-client[:@]*|cswork-install-client*:localhost/cswork/cswork-client-dev[:@]*)
            role=web; expected="$repository";;
          *) continue ;;
        esac;;
    esac
    "$MICROI_DISK_GUARD_BINARY" enroll --name "$name" --role "$role" --expected-repository "$expected" >/dev/null || return 1
    count=$((count+1))
  done
  printf 'Microi：本次按实际容器登记 %s 个维护对象；data 仅监测数据盘，数据库数据卷不参与清理。\n' "$count"
}
