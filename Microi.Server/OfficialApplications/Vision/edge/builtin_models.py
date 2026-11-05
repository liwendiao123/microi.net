"""可选独立模型镜像层的受控默认值；无网络、无目录扫描、不替换显式运维配置。"""
import hashlib
import os
from pathlib import Path
import stat


MODEL_ROOT = Path('/opt/microi-vision/models')
MODEL_SPECS = {
    'current_person_model': {
        'file': 'yolox_s.onnx', 'bytes': 35858002,
        'sha256': 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
    },
    'file_frame_person_model': {
        'file': 'yolox-s-coco-1280-fp32.onnx', 'bytes': 35897058,
        'sha256': 'b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110',
    },
    'helmet_model': {
        'file': 'damoyolo-helmet-native-fp32.onnx', 'bytes': 65303296,
        'sha256': 'ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6',
    },
}


def optional_model_path(kind, explicit=None, *, mode='auto'):
    """显式路径沿用原加载器；仅缺省时在唯一镜像目录中校验指定文件。"""
    if kind not in MODEL_SPECS or mode not in ('auto', 'disabled'):
        raise ValueError('BuiltinModelSelectionInvalid')
    if explicit is not None:
        if not isinstance(explicit, (str, Path)):
            raise ValueError('ExplicitModelPathInvalid')
        # 空CLI值保持旧行为：显式关闭这一可选模型。JSON null旧launch会省略，不代表关闭。
        return Path(explicit).resolve() if str(explicit) else None
    if mode == 'disabled':
        return None
    root = MODEL_ROOT
    # Windows原生节点没有Linux镜像内的绝对目录；不把/opt解释成当前盘的另一路径。
    if not root.is_absolute():
        return None
    for directory in (*reversed(root.parents), root):
        try:
            metadata = directory.lstat()
        except FileNotFoundError:
            return None
        if stat.S_ISLNK(metadata.st_mode) or not stat.S_ISDIR(metadata.st_mode):
            raise ValueError('BuiltinModelDirectoryRejected')
    spec = MODEL_SPECS[kind]
    target = root / spec['file']
    try:
        before = target.lstat()
    except FileNotFoundError:
        # 通用无模型镜像或只含一模型时，另一个能力保持未就绪，不去其它目录/网络补模型。
        return None
    if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
        raise ValueError('BuiltinModelFileRejected')
    if before.st_size != spec['bytes']:
        raise ValueError('BuiltinModelSizeMismatch')
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
    with os.fdopen(os.open(target, flags), 'rb') as source:
        opened = os.fstat(source.fileno())
        if (opened.st_dev, opened.st_ino, opened.st_size) != (before.st_dev, before.st_ino, before.st_size):
            raise ValueError('BuiltinModelChangedDuringValidation')
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
    after = target.lstat()
    if (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (
            before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns):
        raise ValueError('BuiltinModelChangedDuringValidation')
    if digest != spec['sha256']:
        raise ValueError('BuiltinModelHashMismatch')
    return target


def optional_models(current=None, native=None, *, mode='auto'):
    return {
        'current_person_model': optional_model_path('current_person_model', current, mode=mode),
        'file_frame_person_model': optional_model_path('file_frame_person_model', native, mode=mode),
    }
