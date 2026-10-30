#!/usr/bin/env bash
# 只由已验签的离线入口加载；在线入口没有该参数时行为保持原样。
microi_offline_install_panel() {
  local image
  image=$(python3 -I - "$MICROI_OFFLINE_ROOT/manifest.json" <<'PY'
import json,sys
print(next(x['image'] for x in json.load(open(sys.argv[1]))['images'] if '/microi-panel:' in x['image']))
PY
  ) || return 1
  # 独立面板在子进程中登记既有服务；必须继承本次编排实际选择的仓库，
  # 否则其默认 microi-client 与在线安装器的 microi-client-dev 不一致。
  API_IMAGE="$API_IMAGE" CLIENT_IMAGE="$CLIENT_IMAGE" \
    bash "$MICROI_OFFLINE_ROOT/install-microi-panel.sh" --offline --yes \
    --host "$ACCESS_IP" --image "$image" --guard-python /opt/microi-offline/runtime/usr/bin/python3
}
