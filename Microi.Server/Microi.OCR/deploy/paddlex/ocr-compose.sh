#!/usr/bin/env bash
# 每次部署按目标 Docker 引擎的容量重算。只向本次 Compose 子进程传递预算。
set -euo pipefail
cd -- "$(dirname -- "$0")"
export LC_ALL=C
read -r cores bytes < <(docker info --format '{{.NCPU}} {{.MemTotal}}')
if [[ ! "$cores" =~ ^[1-9][0-9]*$ || ! "$bytes" =~ ^[1-9][0-9]*$ ]]; then
  echo '无法确定 Docker 可用 CPU 或内存。' >&2
  exit 1
fi

# 允许在共享机器上主动降低上限。独立部署最多占 Docker 内存的一半。
percent=${OCR_CPU_PERCENT:-75}
if [[ ! "$percent" =~ ^[1-9][0-9]?$ ]]; then
  echo 'OCR_CPU_PERCENT 须为 1 到 99 的整数。' >&2
  exit 1
fi
quota=$(awk -v n="$cores" -v p="$percent" -v cap="${MICROI_OCR_CPUS:-}" 'BEGIN {
  budget = n * p / 100
  if (cap != "") {
    if (cap !~ /^[0-9]+([.][0-9]+)?$/ || cap < 0.01) exit 1
    if (cap < budget) budget = cap
  }
  printf "%.2f", budget
}') || { echo '请检查 MICROI_OCR_CPUS。' >&2; exit 1; }
threads=${quota%.*}
((threads >= 1)) || threads=1
((threads <= 8)) || threads=8
if [[ -n "${MICROI_OCR_THREADS:-}" ]]; then
  [[ "$MICROI_OCR_THREADS" =~ ^[1-9][0-9]?$ ]] || { echo '请检查 MICROI_OCR_THREADS。' >&2; exit 1; }
  ((MICROI_OCR_THREADS >= threads)) || threads=$MICROI_OCR_THREADS
fi

memory=$((bytes / 1048576 / 2))
((memory <= 8192)) || memory=8192
if [[ -n "${MICROI_OCR_MEMORY:-}" ]]; then
  if [[ ! "$MICROI_OCR_MEMORY" =~ ^([1-9][0-9]{0,5})([gGmM])$ ]]; then
    echo 'MICROI_OCR_MEMORY 请使用 4g 或 4096m 格式。' >&2
    exit 1
  fi
  cap=${BASH_REMATCH[1]}
  if [[ ${BASH_REMATCH[2]} == [gG] ]]; then cap=$((cap * 1024)); fi
  ((cap >= memory)) || memory=$cap
fi
if ((memory < 2048)); then
  echo 'OCR 预算不足 2048 MiB，请增加 Docker 可用内存。' >&2
  exit 1
fi
# 小内存规格收窄检测工作区，避免把 8 GB 主机的推理峰值带到 2 GB 容器中。
edge=2432
((memory >= 6144)) || edge=1792
((memory >= 4096)) || edge=1440
export MICROI_OCR_CPUS="$quota" MICROI_OCR_THREADS="$threads" MICROI_OCR_MEMORY="${memory}m" MICROI_OCR_DET_EDGE="$edge"
echo "OCR 预算  CPU $quota / $cores  线程 $threads  内存 ${memory} MiB  检测长边 $edge" >&2
exec docker compose -f compose.cpu.yml "$@"
