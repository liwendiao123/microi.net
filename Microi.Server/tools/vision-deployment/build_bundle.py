#!/usr/bin/env python3
"""生成可分发的轻量部署包；白名单排除私有配置、模型、客户视频与应用其它源码。"""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

HERE = Path(__file__).resolve().parent


def build(output, include_edge=False):
    output = Path(output)
    if not output.is_absolute() or output.exists() or output.suffix.lower() != '.zip':
        raise ValueError('输出必须是尚不存在的绝对 ZIP 路径')
    sources = {name: HERE / name for name in ('deploy.py', 'models.lock.json', 'README.md')}
    edge = HERE.parent.parent / 'OfficialApplications/Vision/edge'
    sources['licenses/THIRD-PARTY-NOTICES.md'] = edge / 'THIRD-PARTY-NOTICES.md'
    if include_edge:
        # 显式白名单覆盖 Docker COPY 的完整运行闭包，不扫描私有配置或模型目录。
        for name in (
            'Dockerfile', 'Dockerfile.cuda', '.dockerignore', 'requirements.txt', 'THIRD-PARTY-NOTICES.md',
            'server.py', 'behavior_jobs.py', 'relay.py', 'rtdetr.py', 'rfdetr.py',
            'launch.py', 'remote_media.py', 'range_bridge.py', 'timeline_jobs.py',
            'timeline_service.py', 'timeline_behavior.py', 'timeline_faces.py',
            'face_locations.py', 'models.lock.json', 'person_locations.py', 'fov_person.py', 'speed_person.py', 'realtime_profiles.py', 'motion_regions.py', 'current_behavior.py',
            'tracking.py', 'tracking_service.py', 'tracking_batch.py', 'identity_pool.py',
            'file_frame_detector.py', 'file_frame_service.py', 'builtin_models.py', 'helmet_detector.py', 'helmet_candidates.py',
            'public_trial.py', 'realtime_frames.py', 'body_relative_faces.py', 'current_phone_roi.py', 'low_frequency_phone_roi.py', 'visible_faces.py', 'behavior_provider.py', 'vendor/__init__.py',
            'vendor/bytetrack/__init__.py', 'vendor/bytetrack/basetrack.py',
            'vendor/bytetrack/byte_tracker.py', 'vendor/bytetrack/kalman_filter.py',
            'vendor/bytetrack/matching.py', 'vendor/bytetrack/LICENSE', 'vendor/bytetrack/UPSTREAM.json',
        ):
            sources['edge-source/' + name] = edge / name
    contents = {name: path.read_bytes() for name, path in sources.items()}
    manifest = {'schemaVersion': 1, 'containsModels': False, 'containsSecrets': False, 'files': [{'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()} for name, data in sorted(contents.items())]}
    contents['bundle-manifest.json'] = (json.dumps(manifest, indent=2) + '\n').encode()
    # 固定归档元数据，使同一源码输入具有相同ZIP字节和CDN校验值。
    with zipfile.ZipFile(output, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(contents.items()):
            info = zipfile.ZipInfo('microi-vision-deployment/' + name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    with zipfile.ZipFile(output) as archive:
        if archive.testzip():
            raise ValueError('生成的部署包校验失败')
        for name, data in contents.items():
            if archive.read('microi-vision-deployment/' + name) != data:
                raise ValueError('部署包回读字节不一致')
    with output.open('rb') as source:
        sha = hashlib.file_digest(source, 'sha256').hexdigest()
    print(json.dumps({'file': output.name, 'bytes': output.stat().st_size, 'sha256': sha, 'files': len(contents)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True)
    parser.add_argument('--include-edge-source', action='store_true')
    args = parser.parse_args()
    build(args.output, args.include_edge_source)
