#!/usr/bin/env python3
"""视觉服务器部署准备器。只使用标准库；私密配置不进入参数、日志或公开包。"""
import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
LOCK = json.loads((HERE / 'models.lock.json').read_text(encoding='utf-8'))
OLLAMA = 'ollama/ollama:0.40.13@sha256:93c1376d651a9f1579ee40cc5763852f08b204466371e4bb64bca2a1d8d08e2d'
MEDIA = 'bluenviron/mediamtx:1.21.3@sha256:a620222875948ed1a9c7706d8089a82a09bb33726e3b2cfbfddbc8959aee95dd'


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def plain_path(path):
    """拒绝符号链接/重解析点，配置只能写在运维明确给定的数据目录。"""
    path = Path(path)
    if not path.is_absolute():
        raise ValueError('部署目录必须是绝对路径')
    for item in (path, *path.parents):
        if item.is_symlink() or (hasattr(item, 'is_junction') and item.is_junction()):
            raise ValueError('部署目录及祖先不能是链接')
    if path == Path(path.anchor) or path == Path.home():
        raise ValueError('不能使用盘符根或用户主目录作为部署目录')
    return path


def secure_mode(path, private=False, writable=False):
    if os.name != 'posix' or os.geteuid() != 0:
        raise ValueError('服务器初始化须在 Linux 以 root 执行，以设置容器 UID 10001 的最小权限')
    # 只调整本准备器刚创建的文件；不放宽已有目录或用户文件的 ACL。
    os.chown(path, 10001 if writable else 0, 10001 if private or writable else 0)
    os.chmod(path, (0o750 if private or writable else 0o755) if path.is_dir() else (0o640 if private else 0o644))


def require_linux_root():
    if os.name != 'posix' or os.geteuid() != 0:
        raise ValueError('init 必须在 Linux 以 root 执行')


def prepare_ollama_catalog_directories(root):
    # Ollama 0.40.13 会同时枚举新旧目录；必须在挂载只读模型卷之前准备两者。
    # 只处理固定目录，不替换链接/文件，不递归改已有模型、别名或凭据的权限。
    models = plain_path(Path(root) / 'runtime/ollama-models')
    if not models.is_dir():
        raise ValueError('Ollama 模型根必须是已有普通目录')
    catalogs = [plain_path(models / name) for name in ('manifests', 'manifests-v2')]
    for path in catalogs:
        if path.exists() and not path.is_dir():
            raise ValueError('Ollama 模型清单路径必须是普通目录')
    # 先检查全部目标再创建；重复调用不触碰既有目录，竞争创建则拒绝而非覆盖。
    for path in catalogs:
        plain_path(path)
        if path.is_dir():
            continue
        path.mkdir(mode=0o755)
        plain_path(path)
        secure_mode(path)


def write_new(path, value, private=False):
    # 从创建瞬间即仅安装用户可读，避免依赖宿主默认 umask 的短暂泄漏。
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8', newline='\n') as target:
        target.write(value)
    secure_mode(path, private=private)


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def validate_origin(value):
    parsed = urlsplit(value)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ('', '/') or parsed.query or parsed.fragment:
        raise ValueError('API 和前端必须填写不含路径、口令和查询参数的可信 HTTPS 来源')
    return value.rstrip('/')


def read_secret_file(value):
    path = plain_path(value)
    if not path.is_file() or path.stat().st_size > 4096:
        raise ValueError('凭据输入须为有界普通文件')
    if os.name == 'posix' and path.stat().st_mode & 0o007:
        raise ValueError('凭据文件不能向其它用户开放，请使用已有受保护的私有文件')
    return path.read_text(encoding='utf-8-sig').strip()


def compose_text(project, install_id, image, provider):
    # Docker内部名称用于互访；只有本机健康端口暴露，手机通过平台HTTPS中继。
    gpu = '\n    gpus: all' if provider == 'cuda' else ''
    return f'''name: {project}
services:
  vision:
    image: {image}
    platform: linux/amd64
    restart: unless-stopped
    labels: {{microi.vision.installation: "{install_id}"}}{gpu}
    ports: ["127.0.0.1:61507:61502"]
    volumes:
      - ./runtime/models:/models:ro
      - ./runtime/media:/data
      - ./runtime/private/node.json:/run/config/node.json:ro
      - ./runtime/private/streams.json:/run/config/streams.json:ro
      - ./runtime/private/signing.key:/run/secrets/signing.key:ro
      - ./runtime/private/relay.key:/run/secrets/relay.key:ro
    entrypoint: ["python", "-B", "/app/launch.py", "--config", "/run/config/node.json"]
    read_only: true
    tmpfs: ["/tmp:size=256m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
    depends_on: [media]
  behavior:
    profiles: [behavior]
    image: {OLLAMA}
    platform: linux/amd64
    restart: unless-stopped
    labels: {{microi.vision.installation: "{install_id}"}}{gpu}
    environment:
      OLLAMA_HOST: 0.0.0.0:11434
      OLLAMA_MODELS: /models
      OLLAMA_NO_CLOUD: "true"
      OLLAMA_NOPRUNE: "true"
      OLLAMA_NUM_PARALLEL: "1"
      OLLAMA_MAX_LOADED_MODELS: "1"
      OLLAMA_KEEP_ALIVE: 1m
    volumes: ["./runtime/ollama-models:/models:ro"]
    read_only: true
    tmpfs: ["/tmp:size=256m", "/root/.ollama:size=16m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
  media:
    image: {MEDIA}
    platform: linux/amd64
    restart: unless-stopped
    labels: {{microi.vision.installation: "{install_id}"}}
    command: ["/run/config/mediamtx.yml"]
    volumes: ["./runtime/private/mediamtx.yml:/run/config/mediamtx.yml:ro"]
    read_only: true
    tmpfs: ["/tmp:size=128m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
'''


def initialize(args):
    root = plain_path(args.root)
    if root.exists() and (not root.is_dir() or any(root.iterdir())):
        raise ValueError('部署目录已包含内容；拒绝覆盖现有配置，请复用原编排或明确选择新的空目录')
    require_linux_root()
    api, origin = validate_origin(args.api), validate_origin(args.origin)
    if not re.fullmatch(r'[A-Za-z0-9_.-]{1,100}', args.tenant):
        raise ValueError('tenant 格式无效')
    if not re.fullmatch(r'[A-Za-z0-9._:/-]+@sha256:[a-f0-9]{64}', args.image):
        raise ValueError('vision 镜像必须是已经发布的仓库地址及 sha256 摘要')
    relay = read_secret_file(args.relay_key_file) if args.relay_key_file else getpass.getpass('节点受限访问密钥（隐藏输入）：').strip()
    if not 32 <= len(relay) <= 500 or any(not 33 <= ord(char) <= 126 for char in relay):
        raise ValueError('节点访问密钥格式无效')
    signing_file = getattr(args, 'signing_key_file', None)
    signing = read_secret_file(signing_file) if signing_file else secrets.token_urlsafe(48)
    if not 32 <= len(signing) <= 512 or any(not 33 <= ord(char) <= 126 for char in signing):
        raise ValueError('签名密钥必须是32至512个可见ASCII字符')
    # 所有参数验证先完成，之后只创建新文件；中断残留仍拒绝自动覆盖。
    root.mkdir(mode=0o750, parents=False, exist_ok=True)
    install_id = secrets.token_hex(16)
    project = 'microi-vision-' + install_id[:12]
    directories = ['runtime', 'runtime/models', 'runtime/media', 'runtime/ollama-models', 'runtime/ollama-models/blobs', 'runtime/private']
    for name in directories:
        path = root / name
        path.mkdir()
        secure_mode(path, private=name == 'runtime/private', writable=name == 'runtime/media')
    prepare_ollama_catalog_directories(root)
    node = {'host': '0.0.0.0', 'port': 61502, 'data': '/data', 'model': '/models/rfdetr_large.onnx', 'face_models': '/models', 'provider': args.provider, 'api': api, 'tenant': args.tenant, 'signing_key_file': '/run/secrets/signing.key', 'relay_credential_file': '/run/secrets/relay.key', 'streams': '/run/config/streams.json', 'origins': [origin]}
    media_password = secrets.token_urlsafe(36)
    private = root / 'runtime/private'
    write_new(private / 'node.json', json_text(node), True)
    write_new(private / 'signing.key', signing + '\n', True)
    write_new(private / 'relay.key', relay + '\n', True)
    write_new(private / 'streams.json', json_text({'gateway': {'baseUrl': 'http://media:8888', 'user': 'vision-reader', 'password': media_password}, 'streams': []}), True)
    media_config = f'''# 摄像头RTSP来源仅在此私有文件登记。默认没有匿名发布/读取权限。
logLevel: warn
rtsp: true
rtspTransports: [tcp]
rtspAddress: :8554
hls: true
hlsAddress: :8888
hlsVariant: mpegts
hlsSegmentDuration: 1s
rtmp: false
webrtc: false
srt: false
api: false
metrics: false
pprof: false
playback: false
authMethod: internal
authInternalUsers:
  - user: vision-reader
    pass: {media_password}
    ips: []
    permissions:
      - action: read
        path: ""
paths: {{}}
'''
    write_new(private / 'mediamtx.yml', media_config, True)
    write_new(root / 'compose.yaml', compose_text(project, install_id, args.image, args.provider))
    write_new(root / 'compose.prepare.yaml', '# 仅导入模型期间使用，导入结束必须回到主编排的只读挂载。\nservices:\n  behavior:\n    volumes: ["./runtime/ollama-models:/models:rw"]\n')
    write_new(root / 'deployment.json', json_text({'schemaVersion': 1, 'installationId': install_id, 'project': project, 'provider': args.provider, 'image': args.image, 'modelsLockSha256': digest(HERE / 'models.lock.json')}))
    print('部署目录已准备；行为复核默认关闭。请通过 MCP 核对私有 signing.key 与当前租户 Vision.Edge.SigningKey 同值；已有租户必须复用既有密钥，不覆盖其它节点的密钥。')


def deployment(root):
    root = plain_path(root)
    marker = json.loads(plain_path(root / 'deployment.json').read_text(encoding='utf-8'))
    if marker.get('schemaVersion') != 1 or not re.fullmatch(r'[a-f0-9]{32}', marker.get('installationId', '')):
        raise ValueError('部署归属标记无效')
    if marker['modelsLockSha256'] != digest(HERE / 'models.lock.json'):
        raise ValueError('模型锁清单变化；请先执行显式升级核验，不能自动更换模型')
    return root, marker


def model_path(root, row):
    return root / 'runtime' / ('models/' + row['file'] if row['kind'] == 'vision' else 'ollama-models/blobs/sha256-' + row['sha256'])


def verify(path, row):
    plain_path(path)
    return path.is_file() and path.stat().st_size == row['bytes'] and digest(path) == row['sha256']


def fetch_one(path, row):
    if path.exists():
        if verify(path, row):
            return 'reused'
        raise ValueError('现有模型大小或 SHA-256 不符，已保留且未覆盖：' + row['file'])
    pending = path.with_name(path.name + '.download')
    plain_path(pending)
    if pending.exists() and pending.stat().st_size > row['bytes']:
        raise ValueError('模型断点文件超出声明大小')
    if shutil.disk_usage(path.parent).free < row['bytes'] + 2 * 1024**3:
        raise ValueError('模型磁盘空间不足；需要剩余文件大小及 2 GiB 余量')
    for attempt in range(3):
        offset = pending.stat().st_size if pending.exists() else 0
        if offset == row['bytes']:
            break
        request = urllib.request.Request(row['url'], headers={'Range': f'bytes={offset}-'} if offset else {})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                if offset and (response.status != 206 or not response.headers.get('Content-Range', '').startswith(f'bytes {offset}-')):
                    raise ValueError('下载源未返回正确断点范围，保留断点文件')
                with pending.open('ab' if offset else 'wb') as output:
                    while data := response.read(1024 * 1024):
                        offset += len(data)
                        if offset > row['bytes']:
                            raise ValueError('模型响应超过固定大小')
                        output.write(data)
            if offset == row['bytes']:
                break
        except (OSError, TimeoutError):
            if attempt == 2:
                raise RuntimeError('模型下载失败，保留断点文件；稍后运行同一命令续传') from None
            time.sleep(attempt + 1)
    if not verify(pending, row):
        raise ValueError('下载模型大小或 SHA-256 不符，未安装：' + row['file'])
    if path.exists():
        raise ValueError('下载期间目标出现，拒绝覆盖')
    pending.rename(path)
    secure_mode(path)
    return 'downloaded'


def fetch_models(args):
    root, _ = deployment(args.root)
    include_behavior = getattr(args, 'include_behavior', False)
    # 保留旧 --only vision 的调用兼容；--only all 不再隐式下载大型可选模型。
    if getattr(args, 'only', None) == 'all' and not include_behavior:
        raise ValueError('下载可选行为模型须显式指定 --include-behavior')
    if getattr(args, 'only', None) == 'vision' and include_behavior:
        raise ValueError('--only vision 与 --include-behavior 不能同时指定')
    for row in LOCK['models']:
        if row['kind'] == 'behavior' and not include_behavior:
            continue
        print(row['file'] + ': ' + fetch_one(model_path(root, row), row), flush=True)


def docker(root, arguments, source=None):
    result = subprocess.run(['docker', 'compose', '--project-directory', str(root), *arguments], input=source, text=True, capture_output=True, timeout=600)
    if result.returncode:
        # 工具错误可能包含私有路径/响应，默认只给操作名，原输出不混入公开回执。
        raise RuntimeError('Docker 操作失败：' + arguments[-1] + '；请在服务器检查该编排状态')
    return result.stdout


def check_owner(root, marker):
    ids = docker(root, ['--profile', 'behavior', '-f', str(root / 'compose.yaml'), 'ps', '-aq']).split()
    for container in ids:
        r = subprocess.run(['docker', 'inspect', '--format', '{{json .Config.Labels}}', container], capture_output=True, text=True, check=True, timeout=30)
        labels = json.loads(r.stdout)
        if labels.get('microi.vision.installation') != marker['installationId'] or labels.get('com.docker.compose.project') != marker['project']:
            raise ValueError('编排容器归属不一致，拒绝修改')


def import_client(payload):
    # 一次性客户端只用标准库，不启动检测服务；没有监听端口，也不将密钥送到行为服务。
    return '''import json,time,urllib.request
deadline=time.monotonic()+60
while True:
 remaining=deadline-time.monotonic()
 if remaining<=0: raise RuntimeError('Ollama readiness timed out')
 try:
  with urllib.request.urlopen('http://behavior:11434/api/version',timeout=min(5,remaining)) as response:
   if not json.load(response).get('version'): raise ValueError('Ollama invalid readiness response')
  break
 except (OSError,ValueError): time.sleep(min(1,max(0,deadline-time.monotonic())))
body=PAYLOAD
request=urllib.request.Request('http://behavior:11434/api/create',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
result=json.load(urllib.request.urlopen(request,timeout=480))
if result.get('status')!='success': raise RuntimeError('Model import failed')
rows=json.load(urllib.request.urlopen('http://behavior:11434/api/tags',timeout=15))['models']
model=next(m for m in rows if m['name']==body['model'])
print(json.dumps({'model':body['model'],'digest':model['digest'],'imported':True}))
'''.replace('PAYLOAD', repr(payload))


def import_behavior(args):
    root, marker = deployment(args.root)
    rows = [row for row in LOCK['models'] if row['kind'] == 'behavior']
    if not all(verify(model_path(root, row), row) for row in rows):
        raise ValueError('行为模型文件缺失或校验失败，请先 fetch-models --include-behavior')
    check_owner(root, marker)
    base = ['--profile', 'behavior', '-f', str(root / 'compose.yaml')]
    prepare = [*base, '-f', str(root / 'compose.prepare.yaml')]
    # GGUF导入不会可靠推断Instruct模板；固定renderer并避免启动时清理尚未注册的blob。
    payload = {'model': LOCK['behaviorAlias'], 'files': {row['file']: 'sha256:' + row['sha256'] for row in rows}, 'renderer': 'qwen3-vl-instruct', 'parameters': {'stop': ['<|im_end|>']}, 'stream': False}
    client = import_client(payload)
    try:
        docker(root, [*prepare, 'up', '-d', '--no-deps', 'behavior'])
        output = docker(root, [*base, 'run', '--rm', '--no-deps', '-T', '--entrypoint', 'python', 'vision', '-B', '-'], client)
        receipt = json.loads(output.strip())
        if receipt.get('model') != LOCK['behaviorAlias'] or receipt.get('imported') is not True or not re.fullmatch(r'[a-f0-9]{64}', receipt.get('digest', '')):
            raise ValueError('Ollama 未返回有效模型摘要')
        receipt['accuracyValidated'] = False
        receipt['sourceHashes'] = [row['sha256'] for row in rows]
        target = root / 'behavior-import.json'
        if target.exists() and json.loads(target.read_text(encoding='utf-8')) != receipt:
            raise ValueError('已有模型导入回执与新结果不同，已保留原回执')
        if not target.exists():
            write_new(target, json_text(receipt))
        print('Instruct 模型已导入并核验摘要；尚未启用行为识别，也不代表准确率通过。')
    finally:
        # 不论导入成功或失败，恢复同一服务的只读模型挂载；不删除模型卷或其它容器。
        docker(root, [*base, 'up', '-d', '--no-deps', 'behavior'])


def evaluate_behavior_accuracy(evidence, model_digest):
    """与应用 VisionAccuracy/1 保持同一计数口径，不信任手写汇总指标。"""
    if not isinstance(evidence, dict) or evidence.get('modelDigest') != model_digest or evidence.get('protocol') != 'VisionAccuracy/1' or evidence.get('split') != 'holdout' or evidence.get('independentLabels') is not True:
        raise ValueError('验收须为绑定模型摘要、独立标注的 VisionAccuracy/1 留出集')
    rows = evidence.get('cases')
    if not isinstance(rows, list) or not rows:
        raise ValueError('验收缺少逐例真值与预测；旧汇总式回执不能启用行为能力')
    capabilities = ('person', 'phoneUse', 'noHelmet', 'photography', 'unauthorizedEntry', 'workstationPresence')
    identifiers = set()
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get('id'), str) or not row['id'].strip() or row['id'] in identifiers:
            raise ValueError('验收样本编号缺失或重复')
        identifiers.add(row['id'])
        if not isinstance(row.get('sourceSha256'), str) or not re.fullmatch(r'[a-f0-9]{64}', row['sourceSha256']) or not isinstance(row.get('group'), str) or not row['group'].strip():
            raise ValueError('验收缺少原始素材摘要或场景分组')
        if row.get('capability') not in capabilities or type(row.get('expected')) is not bool or 'predicted' not in row or (row['predicted'] is not None and type(row['predicted']) is not bool):
            raise ValueError('验收标签或预测无效；未知须明确使用 null')
    metrics = {}
    for feature in ('noHelmet', 'phoneUse', 'photography'):
        cases = [row for row in rows if row['capability'] == feature]
        positive = sum(row['expected'] is True for row in cases)
        negative = sum(row['expected'] is False for row in cases)
        groups = len({row['group'] for row in cases})
        if positive < 30 or negative < 30 or groups < 3:
            raise ValueError('每项行为至少30正例、30反例和3组独立场景：' + feature)
        tp = sum(row['expected'] is True and row['predicted'] is True for row in cases)
        fp = sum(row['expected'] is False and row['predicted'] is True for row in cases)
        tn = sum(row['expected'] is False and row['predicted'] is False for row in cases)
        unknown = sum(row['predicted'] is None for row in cases)
        values = {'accuracy': (tp + tn) / len(cases), 'precision': tp / (tp + fp) if tp + fp else 0, 'recall': tp / positive, 'specificity': tn / negative, 'coverage': 1 - unknown / len(cases)}
        if any(value <= .9 for value in values.values()):
            raise ValueError('行为准确率/精确率/召回率/特异度/覆盖率须全部超过90%：' + feature)
        metrics[feature] = dict(values, positive=positive, negative=negative, groups=groups, unknown=unknown)
    return metrics


def imported_behavior(root):
    imported = json.loads(plain_path(root / 'behavior-import.json').read_text(encoding='utf-8'))
    if imported.get('model') != LOCK['behaviorAlias'] or imported.get('imported') is not True or not re.fullmatch(r'[a-f0-9]{64}', imported.get('digest', '')):
        raise ValueError('行为模型导入回执无效')
    return imported


def configure_behavior_candidate(args):
    """连接已导入模型用于实际候选复核；不产生或伪造正式准确率回执。"""
    root, _ = deployment(args.root)
    imported = imported_behavior(root)
    if not all(verify(model_path(root, row), row) for row in LOCK['models'] if row['kind'] == 'behavior'):
        raise ValueError('行为模型文件缺失或摘要变化，请先完成真实下载与导入')
    if args.gpu_layers is not None and not 0 <= args.gpu_layers <= 200:
        raise ValueError('GPU层数须为0至200')
    node_path = plain_path(root / 'runtime/private/node.json')
    node = json.loads(node_path.read_text(encoding='utf-8'))
    expected = dict(ollama='http://behavior:11434', behavior_model=imported['model'],
                    behavior_digest=imported['digest'], behavior_mode='candidate')
    if node.get('ollama'):
        if all(node.get(key) == value for key, value in expected.items()) and (args.gpu_layers is None or node.get('behavior_gpu_layers') == args.gpu_layers):
            print('同一候选模型已经配置；原配置保持不变，正式准确率仍未授予。')
            return
        raise ValueError('已有不同模型或正式行为配置，拒绝覆盖或降级；请先核验迁移')
    write_new(node_path.with_name('node.before-behavior.json'), json_text(node), True)
    node.update(expected)
    if args.gpu_layers is not None:
        node['behavior_gpu_layers'] = args.gpu_layers
    pending = node_path.with_name('node.pending.json')
    write_new(pending, json_text(node), True)
    pending.replace(node_path)
    print('已配置固定模型的异步候选复核；须使用支持 behavior_mode 的新版节点后生效。结果仅供人工复核，未通过正式准确率验收，不用于确证违规或处罚。')


def enable_behavior(args):
    root, _ = deployment(args.root)
    imported = imported_behavior(root)
    evidence = json.loads(Path(args.acceptance).read_text(encoding='utf-8'))
    evaluate_behavior_accuracy(evidence, imported['digest'])
    if args.gpu_layers is not None and not 0 <= args.gpu_layers <= 200:
        raise ValueError('GPU层数须为0至200')
    node_path = plain_path(root / 'runtime/private/node.json')
    node = json.loads(node_path.read_text(encoding='utf-8'))
    candidate = (node.get('behavior_mode') == 'candidate' and node.get('ollama') == 'http://behavior:11434'
                 and node.get('behavior_model') == imported['model'] and node.get('behavior_digest') == imported['digest'])
    if node.get('ollama') and not candidate:
        raise ValueError('行为模型已经启用，拒绝覆盖；升级需重新核验')
    backup = node_path.with_name('node.before-validated-behavior.json' if candidate else 'node.before-behavior.json')
    write_new(backup, json_text(node), True)
    node.update(ollama='http://behavior:11434', behavior_model=imported['model'], behavior_digest=imported['digest'], behavior_mode='validated')
    if args.gpu_layers is not None:
        node['behavior_gpu_layers'] = args.gpu_layers
    pending = node_path.with_name('node.pending.json')
    write_new(pending, json_text(node), True)
    pending.replace(node_path)
    print('配置已启用通过验收的固定模型；在本编排执行 docker compose --profile behavior up -d behavior，再执行 docker compose --profile behavior up -d --force-recreate vision 后生效。验收真值和独立分组真实性仍由交付责任人负责。')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    init = sub.add_parser('init')
    for key in ('root', 'api', 'tenant', 'origin', 'image'):
        init.add_argument('--' + key, required=True)
    init.add_argument('--provider', choices=['cpu', 'cuda'], default='cpu')
    init.add_argument('--relay-key-file')
    init.add_argument('--signing-key-file', help='已有租户必填：复用受保护文件中的同租户签名密钥，不生成第二把密钥')
    for command in ('fetch-models', 'import-behavior', 'configure-behavior-candidate', 'enable-behavior'):
        child = sub.add_parser(command)
        child.add_argument('--root', required=True)
        if command == 'fetch-models':
            child.add_argument('--include-behavior', action='store_true', help='显式选装 Qwen GGUF 与视觉投影器；默认仅下载3个人员/身份模型')
            child.add_argument('--only', choices=['vision', 'all'], help='旧参数兼容：all 仍须同时指定 --include-behavior')
        if command == 'enable-behavior':
            child.add_argument('--acceptance', required=True)
        if command in ('configure-behavior-candidate', 'enable-behavior'):
            child.add_argument('--gpu-layers', type=int)
    args = parser.parse_args()
    {'init': initialize, 'fetch-models': fetch_models, 'import-behavior': import_behavior,
     'configure-behavior-candidate': configure_behavior_candidate, 'enable-behavior': enable_behavior}[args.command](args)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        print('准备失败：' + (str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__), file=sys.stderr)
        sys.exit(1)
