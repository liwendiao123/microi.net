#!/bin/sh
# Optional NAS behavior import; first run prepare-nas.sh fetch-models --include-behavior.
# Host Docker orchestrates; the one-shot client has no Docker socket or Docker CLI.
set -eu
DATA=/volume1/docker/microi-vision
INSTALLER=/volume1/docker/microi-vision-installer-1.9.8-r1
fail() { printf '%s\n' "$1" >&2; exit 1; }
while [ "$#" -gt 0 ]; do
  case "$1" in
    --data-dir|--installer-dir)
      option=$1
      [ "$#" -ge 2 ] || fail 'A directory option requires an absolute path.'
      if [ "$option" = --data-dir ]; then DATA=$2; else INSTALLER=$2; fi
      shift 2 ;;
    -h|--help)
      printf '%s\n' 'Usage: sh import-nas.sh [--data-dir /volumeN/share/dedicated-data] [--installer-dir /volumeN/share/dedicated-installer]'
      exit 0 ;;
    *) fail 'Unknown option.' ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo 'Run as Linux root.' >&2; exit 1; }
check_named_path() {
  case "$1" in *[!A-Za-z0-9_./-]*|*/./*|*/../*|*/.|*/..) fail 'Use a plain absolute NAS volume path without traversal or special characters.';; esac
  printf '%s\n' "$1" | grep -Eq '^/volume[0-9]+(/[-A-Za-z0-9_.]+){2,}$' || fail 'Choose a dedicated directory below an existing /volumeN shared folder.'
  path_part=$1
  while [ "$path_part" != / ]; do
    [ ! -L "$path_part" ] || fail 'Symlink target or ancestor refused.'
    path_part=$(dirname "$path_part")
  done
  [ -d "$1" ] || fail 'Prepared installation directory is missing.'
}
check_named_path "$DATA"
check_named_path "$INSTALLER"
case "$DATA/" in "$INSTALLER/"*) fail 'Data and installer paths must be separate, non-nested directories.';; esac
case "$INSTALLER/" in "$DATA/"*) fail 'Data and installer paths must be separate, non-nested directories.';; esac
PROJECT=$(sed -n 's/^MICROI_VISION_PROJECT=//p' "$DATA/.env")
INSTALLATION=$(sed -n 's/^MICROI_VISION_INSTALLATION=//p' "$DATA/.env")
printf '%s\n' "$PROJECT" | grep -Eq '^microi-vision-[0-9a-f]{12}$'
printf '%s\n' "$INSTALLATION" | grep -Eq '^[0-9a-f]{32}$'

base_compose() {
  docker compose --project-directory "$DATA" --env-file "$DATA/.env" --profile behavior -f "$DATA/compose.yaml" "$@"
}
verify_compose_scope() {
  if [ "${1:-base}" = prepare ]; then
    effective=$(docker compose --project-directory "$DATA" --env-file "$DATA/.env" --profile behavior -f "$DATA/compose.yaml" -f "$DATA/compose.prepare.yaml" config --format json) || return 1
  else
    effective=$(base_compose config --format json) || return 1
  fi
  scope_code=$(cat <<'SCOPE_PY'
import hashlib, importlib.util, io, json, pathlib, re, zipfile
base=pathlib.Path('/installer-root')
raw=(base/'deployment-1.9.8-r1.zip').read_bytes()
if len(raw)!=80498 or hashlib.sha256(raw).hexdigest()!='ada2b760476629b02711b1335887657a167bed4a9d8d7f1782ce7bfc8f664f72':
    raise SystemExit('Pinned deployment archive mismatch.')
with zipfile.ZipFile(io.BytesIO(raw)) as archive:
    manifest=json.loads(archive.read('microi-vision-deployment/bundle-manifest.json'))
    for row in manifest['files']:
        target=base/'microi-vision-deployment'/row['path']
        if any(item.is_symlink() for item in (target,*target.parents)) or not target.is_file():
            raise SystemExit('Extracted deployment source is missing or linked.')
        content=target.read_bytes()
        if len(content)!=row['bytes'] or hashlib.sha256(content).hexdigest()!=row['sha256']:
            raise SystemExit('Extracted deployment source differs from the pinned archive.')
spec=importlib.util.spec_from_file_location('deploy',base/'microi-vision-deployment/deploy.py')
deploy=importlib.util.module_from_spec(spec);spec.loader.exec_module(deploy)
root,marker=deploy.deployment('/deployment')
expected_image='registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400'
if marker.get('provider')!='cpu' or marker.get('image')!=expected_image or marker.get('project')!='microi-vision-'+marker['installationId'][:12]:
    raise SystemExit('Installation provider/image/project binding mismatch.')
env_path=deploy.plain_path(root/'.env')
lines=env_path.read_text(encoding='utf-8').splitlines()
expected={'MICROI_VISION_PROJECT':marker['project'],'MICROI_VISION_INSTALLATION':marker['installationId']}
if len(lines)!=2 or any('=' not in line for line in lines) or dict(line.split('=',1) for line in lines)!=expected:
    raise SystemExit('Compose environment differs from the installation marker.')
for part in ('runtime/models','runtime/ollama-models/blobs'):
    deploy.plain_path(root/part)
    if not (root/part).is_dir():raise SystemExit('Prepared model directory missing.')

import sys
compose=json.load(sys.stdin)
if compose.get('name')!=marker['project'] or set(compose.get('services',{}))!={'vision','behavior','media'}:
    raise SystemExit('Effective Compose project/service set differs from installation marker.')
for name,service in compose['services'].items():
    if service.get('labels',{}).get('microi.vision.installation')!=marker['installationId']:
        raise SystemExit('Effective Compose installation label mismatch.')
expected_images={
    'vision':marker['image'],
    'behavior':'ollama/ollama:0.40.13@sha256:93c1376d651a9f1579ee40cc5763852f08b204466371e4bb64bca2a1d8d08e2d',
    'media':'bluenviron/mediamtx:1.21.3@sha256:a620222875948ed1a9c7706d8089a82a09bb33726e3b2cfbfddbc8959aee95dd',
}
if any(compose['services'][name].get('image')!=value for name,value in expected_images.items()):
    raise SystemExit('Effective service image differs from pinned installation.')
print('Effective Compose, private installation marker and non-secret environment agree.')

SCOPE_PY
) || return 1
  printf '%s\n' "$effective" | docker run --rm --memory 128m --memory-swap 128m --cpu-shares 256 -i \
    --platform linux/amd64 --user 0:0 --network none --cap-drop ALL \
    --security-opt no-new-privileges:true --read-only \
    --mount "type=bind,source=$INSTALLER,target=/installer-root,readonly" \
    --mount "type=bind,source=$DATA,target=/deployment,readonly" \
    --entrypoint python \
    registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400 \
    -B -c "$scope_code"
}

check_owner() {
  ids=$(base_compose ps -aq) || return 1
  for container in $ids; do
    actual_installation=$(docker inspect --format '{{ index .Config.Labels "microi.vision.installation" }}' "$container") || return 1
    actual_project=$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$container") || return 1
    [ "$actual_installation" = "$INSTALLATION" ] && [ "$actual_project" = "$PROJECT" ] || {
      echo 'Container ownership mismatch; stop without changing it.' >&2
      return 1
    }
  done
}
verify_behavior_models() {
  docker run --rm --memory 128m --memory-swap 128m --cpu-shares 256 -i \
    --platform linux/amd64 --user 0:0 --network none --cap-drop ALL \
    --security-opt no-new-privileges:true --read-only \
    --mount "type=bind,source=$INSTALLER/microi-vision-deployment,target=/installer,readonly" \
    --mount "type=bind,source=$DATA,target=/deployment,readonly" \
    --entrypoint python \
    registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400 \
    -B - <<'VERIFY_PY'
import importlib.util
spec=importlib.util.spec_from_file_location('deploy','/installer/deploy.py')
deploy=importlib.util.module_from_spec(spec);spec.loader.exec_module(deploy)
root,_=deploy.deployment('/deployment')
rows=[row for row in deploy.LOCK['models'] if row['kind']=='behavior']
if not all(deploy.verify(deploy.model_path(root,row),row) for row in rows):
    raise SystemExit('Optional behavior models missing or invalid. Run prepare-nas.sh fetch-models --include-behavior. No services changed.')
print('Optional behavior model bytes/SHA-256 verified before service changes.')
VERIFY_PY
}
restore_readonly() {
  verify_compose_scope || return 1
  check_owner || return 1
  base_compose up -d --no-deps behavior || return 1
  container=$(base_compose ps -q behavior) || return 1
  [ -n "$container" ] || { echo 'behavior container missing.' >&2; return 1; }
  writable=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/models"}}{{.RW}}{{end}}{{end}}' "$container") || return 1
  [ "$writable" = false ] || { echo 'Read-only model restore not confirmed; inspect this project.' >&2; return 1; }
}

# Check scope before installing the exit trap; never restore another project's service.
verify_compose_scope || exit 1
verify_compose_scope prepare || exit 1
check_owner || exit 1
verify_behavior_models || exit 1
trap 'exit_status=$?; trap - 0 HUP INT TERM; if ! restore_readonly; then exit_status=1; fi; exit "$exit_status"' 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
docker compose --project-directory "$DATA" --env-file "$DATA/.env" --profile behavior \
  -f "$DATA/compose.yaml" -f "$DATA/compose.prepare.yaml" \
  up -d --no-deps behavior
check_owner || exit 1

base_compose run --rm --no-deps -T --user 0:0 --cap-add CHOWN \
  --volume "$INSTALLER/microi-vision-deployment:/installer:ro" \
  --volume "$DATA:/deployment" --entrypoint python vision -B - <<'PY'
import contextlib, importlib.util, io, json, re
spec = importlib.util.spec_from_file_location('deployment', '/installer/deploy.py')
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
root, marker = deploy.deployment('/deployment')
rows = [row for row in deploy.LOCK['models'] if row['kind'] == 'behavior']
if not all(deploy.verify(deploy.model_path(root, row), row) for row in rows):
    raise SystemExit('Behavior model bytes/hash mismatch; no model created.')
payload = {
    'model': deploy.LOCK['behaviorAlias'],
    'files': {row['file']: 'sha256:' + row['sha256'] for row in rows},
    'renderer': 'qwen3-vl-instruct',
    'parameters': {'stop': ['<|im_end|>']},
    'stream': False,
}
# Reuse the exact official client's readiness/deadline/import/tags checks.
result = io.StringIO()
with contextlib.redirect_stdout(result):
    exec(compile(deploy.import_client(payload), '<official-import-client>', 'exec'), {})
receipt = json.loads(result.getvalue().strip())
if receipt.get('model') != deploy.LOCK['behaviorAlias'] or receipt.get('imported') is not True or not re.fullmatch(r'[a-f0-9]{64}', receipt.get('digest', '')):
    raise SystemExit('Import receipt rejected.')
receipt['accuracyValidated'] = False
receipt['sourceHashes'] = [row['sha256'] for row in rows]
target = root / 'behavior-import.json'
if target.exists():
    if json.loads(target.read_text(encoding='utf-8')) != receipt:
        raise SystemExit('Existing import receipt differs; it was not replaced.')
else:
    deploy.write_new(target, deploy.json_text(receipt))
print(json.dumps({'model': receipt['model'], 'digest': receipt['digest'], 'imported': True, 'accuracyValidated': False}))
PY
