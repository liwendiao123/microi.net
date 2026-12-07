#!/bin/bash
# 升级只切换独立服务和可执行文件，沿用原 SQLite 账本。
set -euo pipefail

guard_install_fail() { printf 'Microi：%s\n' "$*" >&2; exit 1; }
guard_install_trusted() {
  local item="$1" metadata owner mode
  [[ "$item" == /* ]] || return 1
  while :; do
    [ ! -L "$item" ] || return 1
    if [ -e "$item" ]; then
      metadata=$(stat -c '%u %a' -- "$item") || return 1
      read -r owner mode <<< "$metadata"
      [[ "$owner" == 0 && "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 8#022) == 0 )) || return 1
    fi
    [ "$item" != / ] || return 0
    item=$(dirname -- "$item")
  done
}

[ "$(id -u)" = 0 ] || guard_install_fail '宿主磁盘维护安装需要 root。'
if [ "$#" -ne 4 ] || [ "$1" != '--binary' ] || [ "$3" != '--sha256' ]; then
  guard_install_fail '用法：install.sh --binary <已校验的宿主可执行文件> --sha256 <摘要>'
fi
candidate=$2
release_hash=$4
[[ "$release_hash" =~ ^[a-f0-9]{64}$ ]] && guard_install_trusted "$candidate" && [ -f "$candidate" ] \
  || guard_install_fail '候选文件或目录归属异常。'
[ "$(cat /proc/1/comm)" = systemd ] || guard_install_fail '宿主磁盘维护需要 systemd。'
[ -x /usr/bin/sha256sum ] && [ -x /usr/bin/install ] || guard_install_fail '宿主磁盘维护需要系统自带的 coreutils 工具。'
systemd_version=$(systemctl --version | awk 'NR==1{print $2}')
[[ "$systemd_version" =~ ^[0-9]+$ ]] && [ "$systemd_version" -ge 219 ] || guard_install_fail '宿主磁盘维护需要 systemd 219+。'

base=/opt/microi-disk-guard
state=/var/lib/microi-disk-guard
logs="$state/logs"
runtime=/run/microi-disk-guard
service=microi-disk-guard.service
unit="/etc/systemd/system/$service"
for target in "$base" "$base/releases" "$state" "$logs" "$runtime" "$unit" "$base/installed.service"; do
  guard_install_trusted "$target" || guard_install_fail '宿主维护目标存在符号链接或不受 root 控制。'
done
for target in "$base" "$state" "$logs" "$runtime"; do
  if [ -e "$target" ] && [[ "$(LC_ALL=C stat -c '%F:%a' -- "$target")" != directory:700 ]]; then
    guard_install_fail '既有宿主维护目录不是 root 私有目录，保留现场。'
  fi
done
install -d -m 700 "$base" "$base/releases" "$state" "$logs" "$runtime"
for lock in "$runtime/install.lock" "$runtime/activation.lock"; do
  guard_install_trusted "$lock" || guard_install_fail '宿主维护安装锁归属异常。'
  if [ -e "$lock" ] && [[ "$(LC_ALL=C stat -c '%F:%h' -- "$lock")" != 'regular file:1' && "$(LC_ALL=C stat -c '%F:%h' -- "$lock")" != 'regular empty file:1' ]]; then
    guard_install_fail '宿主维护安装锁不是普通文件。'
  fi
done
umask 077
exec 9>>"$runtime/install.lock"
flock -n 9 || guard_install_fail '其它安装器正在维护宿主磁盘服务。'
exec 8>>"$runtime/activation.lock"
flock -n 8 || guard_install_fail '其它安装器正在激活宿主磁盘服务。'

stage=$(mktemp -d "$base/.install.XXXXXXXX")
release="$base/releases/$release_hash"
old_target=''
old_active=inactive
old_enabled=disabled
existed=0
changed=0
boot_created=0
success=0
finish() {
  local result=$?
  trap - EXIT
  if [ "$success" != 1 ] && [ "$changed" = 1 ]; then
    if cmp -s "$unit" "$stage/new.service" || { [ "$existed" = 0 ] && [ ! -e "$unit" ]; } \
      || { [ "$existed" = 1 ] && cmp -s "$unit" "$stage/before.service"; }; then
      systemctl stop "$service" >/dev/null 2>&1 || true
      if [ "$existed" = 1 ]; then
        install -m 644 "$stage/before.service" "$unit"
        install -m 600 "$stage/before.service" "$base/installed.service"
      else
        systemctl disable "$service" >/dev/null 2>&1 || true
        rm -f -- "$unit" "$base/installed.service"
      fi
      if [ -n "$old_target" ]; then
        ln -s "$old_target" "$stage/rollback-current"
        mv -T -- "$stage/rollback-current" "$base/current"
      elif [ -L "$base/current" ] && [ "$(readlink "$base/current")" = "$release" ]; then
        rm -- "$base/current"
      fi
      systemctl daemon-reload
      if [ "$old_active" = active ]; then systemctl start "$service" || true; fi
      printf 'Microi：新服务未通过验收，已尝试恢复原服务定义。维护账本保留。\n' >&2
    else
      printf 'Microi：服务定义已被外部修改，保留现场供核对。\n' >&2
    fi
  fi
  if [ "$success" != 1 ] && [ "$boot_created" = 1 ] \
    && cmp -s "$boot_unit" "$stage/microi-disk-guard-runtime.service"; then
    rm -- "$boot_unit"
    systemctl daemon-reload
  fi
  case "$stage" in "$base"/.install.*) [ ! -L "$stage" ] && rm -r -- "$stage";; esac
  exit "$result"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [ -e "$unit" ]; then
  [ -f "$unit" ] && [ -f "$base/installed.service" ] && cmp -s "$unit" "$base/installed.service" \
    || guard_install_fail '同名服务归属不明或配置已由管理员修改。'
  [ "$(systemctl show "$service" -p DropInPaths)" = DropInPaths= ] \
    || guard_install_fail '维护服务有自定义 drop-in，保留原配置。'
  existed=1
  cp -- "$unit" "$stage/before.service"
  old_active=$(systemctl is-active "$service" || true)
  old_enabled=$(systemctl is-enabled "$service" || true)
  case "$old_active" in active|inactive|failed) ;; *) guard_install_fail '宿主维护正在变更状态，请稍后再更新。';; esac
  case "$old_enabled" in enabled|disabled) ;; *) guard_install_fail '宿主维护服务启用方式由管理员定制。';; esac
fi
if [ -L "$base/current" ]; then
  old_target=$(readlink "$base/current")
  old_hash=${old_target##*/}
  [[ "$old_hash" =~ ^[a-f0-9]{64}$ && "$old_target" == "$base/releases/$old_hash" ]] && guard_install_trusted "$old_target" \
    || guard_install_fail '原维护发行指向范围外。'
  old_binary="$old_target/microi-disk-guard"
  [ -f "$old_binary" ] || old_binary="$old_target/daemon.py"
  guard_install_trusted "$old_binary" && [ -f "$old_binary" ] && printf '%s  %s\n' "$old_hash" "$old_binary" | sha256sum -c --status \
    || guard_install_fail '无法核对原服务的回退发行。'
elif [ -e "$base/current" ] || [ "$existed" = 1 ]; then
  guard_install_fail '原服务的发行目录身份异常。'
fi

if [ "$existed" = 1 ] && [ "$old_target" = "$release" ]; then
  stable="$release/microi-disk-guard"
  if [ "$old_active" != active ] || "$stable" ready --expect-sha256 "$release_hash" >/dev/null 2>&1; then
    success=1
    printf 'Microi：当前宿主磁盘维护已为相同 .NET 发行。\n'
    exit 0
  fi
fi

install -m 700 "$candidate" "$stage/microi-disk-guard"
printf '%s  %s\n' "$release_hash" "$stage/microi-disk-guard" | sha256sum -c --status \
  || guard_install_fail '宿主维护候选校验失败。'
[ "$("$stage/microi-disk-guard" version)" = 'MicroiDiskGuard dotnet protocol=1' ] \
  || guard_install_fail '宿主维护候选与本机 Linux 运行环境不兼容。'
if [ ! -e "$release" ]; then
  mkdir -m 700 "$stage/release"
  install -m 700 "$stage/microi-disk-guard" "$stage/release/microi-disk-guard"
  mv -T -- "$stage/release" "$release"
fi
binary="$release/microi-disk-guard"
guard_install_trusted "$binary" && [ -f "$binary" ] && printf '%s  %s\n' "$release_hash" "$binary" | sha256sum -c --status \
  || guard_install_fail '宿主维护发行目录身份异常。'

isolation='ProtectSystem=strict
ReadWritePaths=/run/microi-disk-guard /var/lib/microi-disk-guard
MemoryMax=128M
TasksMax=64'
boot_order='Requires=microi-disk-guard-runtime.service
After=microi-disk-guard-runtime.service'
runtime_setup=''
if [ "$systemd_version" -lt 232 ]; then
  isolation='ReadOnlyDirectories=/
ReadWriteDirectories=/run/microi-disk-guard /var/lib/microi-disk-guard
MemoryLimit=128M'
elif [ "$systemd_version" -ge 235 ]; then
  boot_order=''
  runtime_setup='RuntimeDirectory=microi-disk-guard
RuntimeDirectoryMode=0700
RuntimeDirectoryPreserve=yes'
fi

cat > "$stage/new.service" <<EOF
[Unit]
Description=Microi independent host disk maintenance (.NET)
After=docker.service
Wants=docker.service
$boot_order

[Service]
Type=simple
User=root
Group=root
UMask=0077
$runtime_setup
ExecStart=$binary serve
Restart=on-failure
RestartSec=10
TimeoutStopSec=45
NoNewPrivileges=true
ProtectHome=read-only
PrivateTmp=true
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX
$isolation

[Install]
WantedBy=multi-user.target
EOF
if [ -n "$boot_order" ]; then
  boot_unit=/etc/systemd/system/microi-disk-guard-runtime.service
  guard_install_trusted "$boot_unit" || guard_install_fail '宿主维护引导单元归属异常。'
  cat > "$stage/microi-disk-guard-runtime.service" <<'EOF'
[Unit]
Description=Prepare the Microi disk maintenance runtime directory
Before=microi-disk-guard.service

[Service]
Type=oneshot
ExecStart=/usr/bin/install -d -m 0700 /run/microi-disk-guard
RemainAfterExit=yes
EOF
  if [ -e "$boot_unit" ]; then
    cmp -s "$boot_unit" "$stage/microi-disk-guard-runtime.service" || guard_install_fail '宿主维护引导单元由管理员定制。'
  else
    install -m 644 "$stage/microi-disk-guard-runtime.service" "$boot_unit"
    boot_created=1
  fi
fi
systemd-analyze verify "$stage/new.service" > "$stage/verify.log" 2>&1 \
  || { cat "$stage/verify.log" >&2; guard_install_fail '维护服务单元验证失败。'; }
if grep -F "$stage/new.service:" "$stage/verify.log" | grep -Ei 'Unknown (lvalue|key)|Unknown assignment|Failed to parse|Ignoring.*(ReadWrite|ReadOnly|Protect|Memory|Capability)'; then
  guard_install_fail '本机 systemd 忽略了必要的隔离设置。'
fi

"$binary" check-idle
changed=1
ln -s "$release" "$stage/new-current"
mv -T -- "$stage/new-current" "$base/current"
install -m 644 "$stage/new.service" "$unit"
systemctl daemon-reload
if [ "$existed" = 0 ]; then systemctl enable "$service" >/dev/null; fi
if [ "$existed" = 1 ] && [ "$old_active" != active ]; then
  install -m 600 "$stage/new.service" "$base/installed.service"
  success=1
  printf 'Microi：宿主磁盘维护已切换到 .NET，保留原服务的停用状态。\n'
  exit 0
fi
systemctl restart "$service"
for attempt in $(seq 1 20); do
  if "$binary" ready --expect-sha256 "$release_hash" > "$stage/status.json" 2>/dev/null; then
    install -m 600 "$stage/new.service" "$base/installed.service"
    success=1
    printf 'Microi：.NET 宿主磁盘维护已启动，实际磁盘监测已通过回读。\n'
    exit 0
  fi
  sleep 1
done
guard_install_fail '新宿主维护服务未通过实际监测回读。'
