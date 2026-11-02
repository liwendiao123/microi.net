#!/bin/sh
# Microi NAS preparation. CPU only. No host Python or Docker socket.
# Never starts resident services. Default: three vision weights; Qwen is explicit opt-in.
set -eu
DATA=/volume1/docker/microi-vision
INSTALLER=/volume1/docker/microi-vision-installer-1.9.3
IMAGE=registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.3@sha256:bfa11f288b3b5633b0bc6f58306edaa012ca15507dd9b3e8a7e29567fc24700f
fail() { printf '%s\n' "$1" >&2; exit 1; }
check_paths() {
  [ "$(id -u)" -eq 0 ] || fail 'Run as Linux root (sudo -i).'
  [ -d /volume1/docker ] || fail '/volume1/docker must already exist.'
  for directory in /volume1 /volume1/docker "$DATA" "$INSTALLER"; do
    [ ! -L "$directory" ] || fail 'Symlink paths are refused.'
  done
}
require_fresh() {
  [ ! -e "$DATA" ] || fail 'Existing data directory retained. Do not overwrite; use fetch-models only for a prepared installation.'
  [ ! -e "$INSTALLER" ] || fail 'Existing installer directory retained. Stop and inspect the earlier attempt.'
}
read_configuration() {
  printf 'Trusted API HTTPS origin (required): '
  IFS= read -r API || fail 'Missing API origin input.'
  [ -n "$API" ] || fail 'API origin must not be empty.'
  printf 'Tenant identifier (required): '
  IFS= read -r TENANT || fail 'Missing tenant input.'
  [ -n "$TENANT" ] || fail 'Tenant identifier must not be empty.'
  printf 'Vision page HTTPS origin (required): '
  IFS= read -r ORIGIN || fail 'Missing page origin input.'
  [ -n "$ORIGIN" ] || fail 'Page origin must not be empty.'
  [ -t 0 ] || fail 'An interactive terminal is required for hidden node credential input.'
}
require_docker() {
  command -v docker >/dev/null 2>&1 || fail 'Docker is required; install the supported NAS Container Manager first.'
  docker compose version >/dev/null || fail 'Docker Compose V2 is required.'
}

download_bundle() {
docker run --rm --memory 128m --memory-swap 128m --cpus 1 -i --platform linux/amd64 --user 0:0 \
  --cap-drop ALL --security-opt no-new-privileges:true --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount "type=bind,source=$INSTALLER,target=/installer" \
  --entrypoint python "$IMAGE" -B - <<'PY'
import hashlib, io, json, os, pathlib, stat, urllib.request, zipfile
base = pathlib.Path('/installer')
url = 'https://file.microi.net/itdos/official/vision/deployment/1.9.3/202611/microi-vision-server-1_9_3.zip'
size = 44615
expected = '1f0f90c4ff4124888c518b204c0deb0c47477998e666f9ab14eb0a00e8a0a04a'
if any(base.iterdir()):
    raise SystemExit('Installer directory must be empty; existing files retained.')
with urllib.request.urlopen(url, timeout=60) as response:
    if not response.geturl().startswith('https://'):
        raise SystemExit('Non-HTTPS final URL refused.')
    body = response.read(size + 1)
if len(body) != size or hashlib.sha256(body).hexdigest() != expected:
    raise SystemExit('Deployment ZIP size/SHA-256 mismatch; nothing extracted.')
with zipfile.ZipFile(io.BytesIO(body)) as archive:
    items = archive.infolist()
    names = [item.filename for item in items]
    if len(items) > 64 or len(set(names)) != len(names) or sum(item.file_size for item in items) > 8*1024*1024:
        raise SystemExit('ZIP inventory rejected.')
    for item in items:
        rel = pathlib.PurePosixPath(item.filename)
        kind = stat.S_IFMT(item.external_attr >> 16)
        if rel.is_absolute() or '..' in rel.parts or '\\' in item.filename or not rel.parts or rel.parts[0] != 'microi-vision-deployment' or kind not in (0, stat.S_IFREG) or item.file_size > 2*1024*1024:
            raise SystemExit('ZIP path/type rejected.')
    manifest_name = 'microi-vision-deployment/bundle-manifest.json'
    manifest = json.loads(archive.read(manifest_name))
    if manifest.get('schemaVersion') != 1 or manifest.get('containsModels') is not False or manifest.get('containsSecrets') is not False:
        raise SystemExit('Deployment manifest rejected.')
    expected_names = {manifest_name}
    for row in manifest['files']:
        name = 'microi-vision-deployment/' + row['path']
        content = archive.read(name)
        if len(content) != row['bytes'] or hashlib.sha256(content).hexdigest() != row['sha256']:
            raise SystemExit('Bundle file hash mismatch.')
        expected_names.add(name)
    if expected_names != set(names) or archive.testzip() is not None:
        raise SystemExit('Bundle contents/CRC mismatch.')
    with (base / 'deployment-1.9.3.zip').open('xb') as target:
        target.write(body)
    os.chmod(base / 'deployment-1.9.3.zip', 0o600)
    for item in items:
        target = base.joinpath(*pathlib.PurePosixPath(item.filename).parts)
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with target.open('xb') as output:
            output.write(archive.read(item.filename))
        os.chmod(target, 0o600)
print('Verified deployment ZIP and every manifest file. No services started.')
PY
}

read_private_inputs() {
docker run --rm --memory 128m --memory-swap 128m --cpus 1 -it --platform linux/amd64 --user 0:0 --network none \
  --cap-drop ALL --security-opt no-new-privileges:true --read-only \
  --mount "type=bind,source=$INSTALLER,target=/installer" \
  --entrypoint python "$IMAGE" -B -c '
import getpass, os, pathlib
os.umask(0o077)
target = pathlib.Path("/installer/input-secrets")
if target.exists(): raise SystemExit("Existing private inputs retained; stop and inspect.")
values = {
    "relay.key": getpass.getpass("Node restricted access key (hidden): ").strip(),
    "signing.key": getpass.getpass("Existing tenant signing key (hidden): ").strip(),
}
for name, value in values.items():
    maximum = 500 if name == "relay.key" else 512
    if not 32 <= len(value) <= maximum or any(not 33 <= ord(c) <= 126 for c in value):
        raise SystemExit("Invalid input; no credential files created.")
target.mkdir(mode=0o700)
for name, value in values.items():
    fd = os.open(target / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as output: output.write(value + "\n")
print("Private inputs created without displaying values.")
'
}

initialize() {
docker run --rm --memory 128m --memory-swap 128m --cpus 1 --platform linux/amd64 --user 0:0 --network none \
  --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --security-opt no-new-privileges:true --read-only \
  --mount "type=bind,source=$INSTALLER/microi-vision-deployment,target=/installer,readonly" \
  --mount "type=bind,source=$INSTALLER/input-secrets,target=/input,readonly" \
  --mount "type=bind,source=$DATA,target=/deployment" \
  --entrypoint python "$IMAGE" -B /installer/deploy.py init \
  --root /deployment --api "$API" --tenant "$TENANT" \
  --origin "$ORIGIN" --provider cpu --image "$IMAGE" \
  --relay-key-file /input/relay.key --signing-key-file /input/signing.key
}

write_compose_environment() {
docker run --rm --memory 128m --memory-swap 128m --cpus 1 -i --platform linux/amd64 --user 0:0 --network none \
  --cap-drop ALL --security-opt no-new-privileges:true --read-only \
  --mount "type=bind,source=$INSTALLER/microi-vision-deployment,target=/installer,readonly" \
  --mount "type=bind,source=$DATA,target=/deployment" \
  --entrypoint python "$IMAGE" -B - <<'PY'
import importlib.util, os
spec = importlib.util.spec_from_file_location('deployment', '/installer/deploy.py')
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
root, marker = deploy.deployment('/deployment')
body = 'MICROI_VISION_PROJECT=' + marker['project'] + '\nMICROI_VISION_INSTALLATION=' + marker['installationId'] + '\n'
fd = os.open(root / '.env', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w') as output: output.write(body)
print('Non-secret Compose installation bindings prepared.')
PY
}

fetch_models() {
if [ "$INCLUDE_BEHAVIOR" = true ]; then
  set -- --include-behavior
else
  set -- --only vision
fi
docker run --rm --memory 128m --memory-swap 128m --cpus 1 --platform linux/amd64 --user 0:0 \
  --cap-drop ALL --cap-add CHOWN --security-opt no-new-privileges:true --read-only \
  --mount "type=bind,source=$INSTALLER/microi-vision-deployment,target=/installer,readonly" \
  --mount "type=bind,source=$DATA,target=/deployment" \
  --entrypoint python "$IMAGE" -B /installer/deploy.py fetch-models --root /deployment "$@"
}

validate_installation() {
  [ -f "$INSTALLER/deployment-1.9.3.zip" ] || fail 'Pinned deployment archive is missing.'
  [ -f "$DATA/deployment.json" ] && [ -f "$DATA/.env" ] || fail 'Installation marker/.env missing; no automatic initialization or overwrite.'
  docker run --rm --memory 128m --memory-swap 128m --cpus 1 -i --platform linux/amd64 --user 0:0 --network none \
    --cap-drop ALL --security-opt no-new-privileges:true --read-only \
    --mount "type=bind,source=$INSTALLER,target=/installer-root,readonly" \
    --mount "type=bind,source=$DATA,target=/deployment,readonly" \
    --entrypoint python "$IMAGE" -B - <<'PY'
import hashlib, importlib.util, io, json, pathlib, re, zipfile
base=pathlib.Path('/installer-root')
raw=(base/'deployment-1.9.3.zip').read_bytes()
if len(raw)!=44615 or hashlib.sha256(raw).hexdigest()!='1f0f90c4ff4124888c518b204c0deb0c47477998e666f9ab14eb0a00e8a0a04a':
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
expected_image='registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.3@sha256:bfa11f288b3b5633b0bc6f58306edaa012ca15507dd9b3e8a7e29567fc24700f'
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
print('Pinned installer and CPU installation marker verified; no configuration changed.')
PY
}

[ "$#" -le 2 ] || fail 'Usage: sh prepare-nas.sh [prepare|fetch-models] [--include-behavior]'
INCLUDE_BEHAVIOR=false
if [ "$#" -eq 2 ]; then
  [ "$2" = --include-behavior ] || fail 'Only --include-behavior is accepted as an option.'
  INCLUDE_BEHAVIOR=true
fi
case "${1:-prepare}" in
  prepare)
    check_paths
    require_fresh
    read_configuration
    require_docker
    umask 077
    mkdir -m 750 "$DATA"
    mkdir -m 700 "$INSTALLER"
    docker pull --platform linux/amd64 "$IMAGE"
    download_bundle
    read_private_inputs
    initialize
    write_compose_environment
    validate_installation
    fetch_models
    printf '%s\n' 'Preparation complete. Default deployment starts only vision and media. Behavior remains disabled; no resident service was started.'
    printf '%s\n' 'Compose and non-secret .env are in /volume1/docker/microi-vision.'
    ;;
  fetch-models)
    check_paths
    require_docker
    validate_installation
    fetch_models
    ;;
  -h|--help)
    printf '%s\n' 'Usage: sh prepare-nas.sh [prepare|fetch-models] [--include-behavior]'
    printf '%s\n' 'prepare: fresh CPU installation, interactive origins/tenant and hidden credentials, then three vision model downloads.'
    printf '%s\n' 'fetch-models: validate the existing pinned installation and resume downloads without replacing configuration.'
    printf '%s\n' '--include-behavior: also download optional Qwen weights; does not start or enable behavior recognition.'
    ;;
  *) fail 'Unknown command. Use prepare or fetch-models.' ;;
esac
