"""准备独立受控模型层构建上下文；只接受本地已验证字节，绝不下载模型或读取密钥。"""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess


HERE = Path(__file__).resolve().parent
EDGE = HERE.parent.parent / 'OfficialApplications/Vision/edge'
BASE_IMAGE = 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.9-rc2@sha256:b030133e86a3ed4e5bf2f159470f6ac4b7eeee608b93df802f308c6c05cf6518'
LOCAL_TAG = 'microi-vision-node:1.9.9-rc5-local'


def digest(file):
    with Path(file).open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def safe_regular(file):
    file = Path(file)
    if not file.is_absolute():
        raise ValueError('AbsoluteInputPathRequired')
    for item in (file, *file.parents):
        if item.is_symlink():
            raise ValueError('InputSymlinkRejected')
    if not file.is_file():
        raise ValueError('InputRegularFileRequired')
    return file


def registry(edge):
    edge = Path(edge)
    lock = json.loads((edge / 'bundled-models.lock.json').read_text('utf-8'))
    if (lock.get('schemaVersion') != 1 or lock.get('modelDirectory') != '/opt/microi-vision/models'
            or not isinstance(lock.get('models'), list) or not 1 <= len(lock['models']) <= 16
            or not isinstance(lock.get('activeProfiles'), list) or not lock['activeProfiles']):
        raise ValueError('ModelRegistryInvalid')
    # 只解析固定字面登记，不执行外部Python；未来新增注册profile仍受同一白名单和哈希门禁。
    tree = ast.parse((edge / 'builtin_models.py').read_text('utf-8'))
    nodes = [node for node in tree.body if isinstance(node, ast.Assign)
             and any(isinstance(target, ast.Name) and target.id == 'MODEL_SPECS' for target in node.targets)]
    if len(nodes) != 1:
        raise ValueError('BuiltinRegistryLiteralRequired')
    specs = ast.literal_eval(nodes[0].value)
    profiles = {}
    for model in lock['models']:
        if (not isinstance(model, dict) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', str(model.get('profile', '')))
                or model['profile'] in profiles or not re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9_.-]{0,120}\.onnx', str(model.get('file', '')))
                or type(model.get('bytes')) is not int or not 0 < model['bytes'] <= 1024**3
                or not re.fullmatch(r'[a-f0-9]{64}', str(model.get('sha256', '')))
                or model.get('license') != 'Apache-2.0' or type(model.get('accuracyValidated')) is not bool):
            raise ValueError('ModelRegistrationInvalid')
        profiles[model['profile']] = model
    if len(set(lock['activeProfiles'])) != len(lock['activeProfiles']) or not set(lock['activeProfiles']) <= set(profiles):
        raise ValueError('ActiveProfilesInvalid')
    active = [profiles[key] for key in lock['activeProfiles']]
    if len({model['file'] for model in active}) != len(active) or len({model.get('configKey') for model in active}) != len(active):
        raise ValueError('AmbiguousActiveModels')
    for model in active:
        expected = specs.get(model.get('configKey'))
        if expected != {key: model[key] for key in ('file', 'bytes', 'sha256')}:
            raise ValueError('ActiveLoaderRegistrationMismatch')
    return lock, active


def runtime_files(edge):
    edge = Path(edge)
    lines = [line.split()[1:-1] for line in (edge / 'Dockerfile').read_text('utf-8').splitlines()
             if line.startswith('COPY ') and line.endswith(' /app/')]
    if len(lines) != 1:
        raise ValueError('CanonicalRuntimeCopyRequired')
    files = lines[0]
    if (len(set(files)) != len(files) or not files
            or any(not re.fullmatch(r'[A-Za-z0-9_]+\.py', name) for name in files)
            or set(files) != {file.name for file in edge.glob('*.py')}):
        raise ValueError('CanonicalRuntimeClosureInvalid')
    # vendored ByteTrack 是运行闭包的一部分；只收纳审定文件，不递归携带任意客户目录。
    vendor = ['vendor/__init__.py'] + ['vendor/bytetrack/' + name for name in (
        '__init__.py', 'basetrack.py', 'byte_tracker.py', 'kalman_filter.py',
        'matching.py', 'LICENSE', 'UPSTREAM.json')]
    if (edge / 'vendor').exists():
        actual = {file.relative_to(edge).as_posix() for file in (edge / 'vendor').rglob('*')
                  if file.is_file() and '__pycache__' not in file.parts}
        if actual != set(vendor):
            raise ValueError('CanonicalVendorClosureInvalid')
        return files + ['requirements.txt'] + vendor
    return files + ['requirements.txt']


def validate_base_dependencies(base_image, edge=EDGE):
    """COPY模型层不会安装依赖；禁止把新实时源码覆盖到缺SciPy的旧CPU镜像上。"""
    if 'scipy==1.16.3' in (Path(edge)/'requirements.txt').read_text('utf-8'):
        subprocess.run(['docker','run','--rm','--network','none','--read-only','--cpus','1',
            '--memory','256m','--pids-limit','32','--entrypoint','python',base_image,'-I','-B','-c',
            "import importlib.metadata as m; assert m.version('scipy')=='1.16.3', 'UpdatedCpuBaseRequired'"],
            check=True,timeout=30)


def prepare_context(output, supplied, *, edge=EDGE, base_image=BASE_IMAGE):
    """完整校验通过才创建新目录；从不覆盖既有目录，也不自动删除未知/失败上下文。"""
    output, edge = Path(output), Path(edge)
    if not output.is_absolute() or output.exists() or not output.parent.is_dir():
        raise ValueError('NewAbsoluteContextRequired')
    if any((output.parent / (output.name + suffix)).exists() for suffix in ('.manifest.json', '.failed.json')):
        raise ValueError('ExistingContextEvidenceRejected')
    for parent in output.parents:
        if parent.is_symlink():
            raise ValueError('ContextParentSymlinkRejected')
    if not re.fullmatch(r'registry\.cn-hangzhou\.aliyuncs\.com/microios/microi-vision-node:[A-Za-z0-9_.-]+@sha256:[a-f0-9]{64}', base_image):
        raise ValueError('ImmutableApprovedCpuBaseRequired')
    lock, models = registry(edge)
    if set(supplied) != {model['profile'] for model in models}:
        raise ValueError('ExactActiveModelInputsRequired')
    code_names = runtime_files(edge)
    inputs, model_inputs = [], []
    for name in code_names:
        file = safe_regular(edge / name)
        inputs.append({'path': 'runtime/' + name, 'source': file, 'bytes': file.stat().st_size, 'sha256': digest(file)})
    for model in models:
        file = safe_regular(supplied[model['profile']])
        # 大小门禁先于哈希：错误路径不能变成任意私有文件读取/散列工具。
        if file.stat().st_size != model['bytes']:
            raise ValueError('ModelInputSizeMismatch')
        if digest(file) != model['sha256']:
            raise ValueError('ModelInputDigestMismatch')
        model_inputs.append({'path': 'models/' + model['file'], 'source': file,
                             'bytes': model['bytes'], 'sha256': model['sha256'], 'profile': model['profile']})
    notice = safe_regular(edge / 'BUNDLED-MODEL-NOTICE.txt')
    text = notice.read_text('utf-8')
    if ('Apache License' not in text or 'Copyright 2021 Megvii, Base Detection' not in text
            or any(model['sha256'] not in text for model in models)):
        raise ValueError('ModelLicenseNoticeIncomplete')
    recipe = safe_regular(edge / 'Dockerfile.bundled')
    recipe_text = recipe.read_text('utf-8')
    if ('ARG CPU_IMAGE' not in recipe_text or 'FROM ${CPU_IMAGE}' not in recipe_text
            or 'COPY runtime/ /app/' not in recipe_text or 'models/*.onnx models/NOTICE.txt /opt/microi-vision/models/' not in recipe_text
            or 'USER 0:0\nRUN mkdir -p /opt/microi-vision/models && chmod 0555 /opt/microi-vision/models\nUSER 10001:10001' not in recipe_text
            or any(line.lstrip().startswith('ADD ') or
                   (line.lstrip().startswith('RUN ') and line.strip() !=
                    'RUN mkdir -p /opt/microi-vision/models && chmod 0555 /opt/microi-vision/models')
                   for line in recipe_text.splitlines())):
        raise ValueError('BundledRecipeBoundaryInvalid')
    required = sum(item['bytes'] for item in inputs + model_inputs) + notice.stat().st_size + 64 * 1024**2
    if shutil.disk_usage(output.parent).free < required * 2:
        raise ValueError('ContextDiskReserveInsufficient')
    output.mkdir()
    copied = []
    try:
        for item in inputs + model_inputs:
            target = output / item['path']; target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(item['source'], target)
            if target.stat().st_size != item['bytes'] or digest(target) != item['sha256']:
                raise ValueError('ContextByteReadbackMismatch')
            copied.append({key: value for key, value in item.items() if key != 'source'})
        shutil.copyfile(notice, output / 'models/NOTICE.txt')
        shutil.copyfile(recipe, output / 'Dockerfile')
        (output / '.dockerignore').write_text('*\n!Dockerfile\n!runtime/\n' + ''.join('!runtime/' + name + '\n' for name in sorted({*code_names, 'vendor/', 'vendor/bytetrack/'})) + '!models/\n!models/*.onnx\n!models/NOTICE.txt\n', 'utf-8')
        manifest = {'schema': 'VisionControlledBundledImageContext/1', 'baseImage': base_image,
                    'modelRegistrySha256': digest(edge / 'bundled-models.lock.json'), 'activeProfiles': lock['activeProfiles'],
                    'files': copied, 'runtimePy': sum(name.endswith('.py') for name in code_names), 'models': len(models),
                    'modelBytes': sum(item['bytes'] for item in model_inputs), 'noticeSha256': digest(notice),
                    'dockerfileSha256': digest(output / 'Dockerfile'), 'containsSecrets': False,
                    'containsCustomerMedia': False, 'networkModelDownload': False, 'built': False,
                    'canonicalPipRebuild': False, 'commercialAcceptance': False, 'accuracy90Established': False}
        with (output.parent / (output.name + '.manifest.json')).open('x', encoding='utf-8') as receipt:
            receipt.write(json.dumps(manifest, indent=2) + '\n')
        return manifest
    except BaseException:
        # 失败保留本次可解释的小型构建输入供诊断，不递归清理/覆盖其它目标；调用者按归属回收。
        (output.parent / (output.name + '.failed.json')).write_text(json.dumps({'context': str(output),
                'owned': True, 'modelsCopied': len([row for row in copied if row['path'].startswith('models/')]),
                'retainedForDiagnosis': True}) + '\n', 'utf-8')
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--context', required=True)
    parser.add_argument('--model', action='append', default=[], help='已注册profile=本地绝对文件路径；不接受URL')
    parser.add_argument('--base-image', default=BASE_IMAGE)
    parser.add_argument('--build', action='store_true', help='显式执行本地COPY构建；绝不推送镜像')
    args = parser.parse_args()
    supplied = {}
    for pair in args.model:
        key, separator, file = pair.partition('=')
        if not separator or key in supplied:
            raise ValueError('ModelInputMappingInvalid')
        supplied[key] = Path(file)
    manifest = prepare_context(args.context, supplied, base_image=args.base_image)
    if args.build:
        validate_base_dependencies(args.base_image)
        # 构建仅继承固定CPU依赖和复制已核字节；宿主资源门禁由发行入口持有，不能发布浮动通道。
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '--network', 'none', '--provenance=false',
                '--build-arg', 'CPU_IMAGE=' + args.base_image, '--tag', LOCAL_TAG, str(Path(args.context))], check=True)
    print(json.dumps({'context': str(Path(args.context)), 'runtimePy': manifest['runtimePy'],
            'modelBytes': manifest['modelBytes'], 'models': manifest['models'], 'built': bool(args.build),
            'tag': LOCAL_TAG if args.build else None, 'pushed': False}))


if __name__ == '__main__':
    main()
