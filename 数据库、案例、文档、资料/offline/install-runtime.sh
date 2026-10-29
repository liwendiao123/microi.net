#!/usr/bin/env bash
# 仅安装新 Docker；已有引擎一律复用，不覆盖配置、不自动重启。
set -Eeuo pipefail
root=${1:?离线包目录}
runtime=/opt/microi-offline/runtime
base=/opt/microi-offline
export PATH="$runtime/usr/bin:$runtime/bin:$runtime/usr/sbin:$runtime/sbin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
if command -v docker >/dev/null 2>&1; then
  docker info >/dev/null || { echo 'Microi：已有 Docker 未就绪，请先恢复已有引擎。' >&2; exit 1; }
  if ! docker compose version >/dev/null 2>&1; then
    mkdir -p /usr/local/lib/docker/cli-plugins
    [ ! -e /usr/local/lib/docker/cli-plugins/docker-compose ] || { echo 'Microi：已有 Compose 插件异常，停止覆盖。' >&2; exit 1; }
    install -m 755 "$root/runtime/docker-compose" /usr/local/lib/docker/cli-plugins/docker-compose
    docker compose version >/dev/null
  fi
  command -v docker
  exit 0
fi
[ ! -S /var/run/docker.sock ] || { echo 'Microi：发现已有 Docker socket，停止创建第二个引擎。' >&2; exit 1; }
[ ! -e /etc/systemd/system/docker.service ] && [ ! -e /usr/lib/systemd/system/docker.service ] || { echo 'Microi：已有 Docker 服务，停止覆盖。' >&2; exit 1; }
if [ -d /var/lib/docker ] && [ -n "$(ls -A /var/lib/docker)" ]; then
  echo 'Microi：发现已有 Docker 数据目录，保留数据并停止新装。' >&2; exit 1
fi
mkdir -p "$base/docker"
python3 -I "$root/offline/extract.py" "$root/runtime/docker.tgz" "$base/docker"
install -m 755 "$root/runtime/docker-compose" "$base/docker/docker/docker-compose"
mkdir -p /usr/local/lib/docker/cli-plugins
[ ! -e /usr/local/lib/docker/cli-plugins/docker-compose ] || { echo 'Microi：发现已有 Compose 插件，停止覆盖。' >&2; exit 1; }
ln -s "$base/docker/docker/docker-compose" /usr/local/lib/docker/cli-plugins/docker-compose
mkdir -p /usr/local/bin
ln -s "$base/docker/docker/docker" /usr/local/bin/docker
cat > "$base/docker/daemon.json" <<'JSON'
{"exec-opts":["native.cgroupdriver=systemd"],"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}
JSON
# PATH 中包含随包交付的 iptables、modprobe/ps/xz 和 Docker 静态依赖。
cat > /etc/systemd/system/docker.service <<EOF
[Unit]
Description=Microi offline Docker Engine
After=network-online.target
Wants=network-online.target
[Service]
Type=notify
Environment="PATH=$base/docker/docker:$runtime/usr/sbin:$runtime/sbin:$runtime/usr/bin:$runtime/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
Environment="XTABLES_LIBDIR=$runtime/usr/lib/xtables"
ExecStart=$base/docker/docker/dockerd --config-file=$base/docker/daemon.json
Restart=on-failure
RestartSec=5
Delegate=yes
KillMode=process
LimitNOFILE=1048576
LimitNPROC=infinity
TasksMax=infinity
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now docker
for attempt in $(seq 1 60); do
  if /usr/local/bin/docker info >/dev/null 2>&1; then
    /usr/local/bin/docker compose version >/dev/null
    printf '%s\n' /usr/local/bin/docker
    exit 0
  fi
  sleep 1
done
echo 'Microi：新 Docker 启动未通过，请查看 journalctl -u docker；已保留现场。' >&2
exit 1
