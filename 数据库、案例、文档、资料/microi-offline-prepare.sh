#!/usr/bin/env bash
# 联网制包入口；不要求本机 Docker，不写入 Docker 数据盘。
set -Eeuo pipefail
SOURCE=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
command -v python3 >/dev/null || { echo 'Microi：联网制包机器需要 Python 3.11+；目标离线服务器无需预装。' >&2; exit 1; }
exec python3 "$SOURCE/offline/prepare.py" "$@"
