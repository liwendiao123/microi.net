"""为独占、无默认路由的 Hyper-V 验收机生成最小 NoCloud ISO（仅 Python 标准库）。"""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import struct


def both16(value):
    return struct.pack('<H', value) + struct.pack('>H', value)


def both32(value):
    return struct.pack('<I', value) + struct.pack('>I', value)


def build(output, public_key, instance):
    if not public_key.startswith('ssh-ed25519 ') or '\n' in public_key:
        raise ValueError('只接受单个公开 SSH 公钥')
    now = datetime.now(timezone.utc)
    stamp = bytes((now.year - 1900, now.month, now.day, now.hour, now.minute, now.second, 0))
    def record(name, sector, size, directory=False):
        length = 33 + len(name) + (len(name) % 2 == 0)
        return bytes((length, 0)) + both32(sector) + both32(size) + stamp + bytes((2 if directory else 0, 0, 0)) + both16(1) + bytes((len(name),)) + name + (b'\0' if len(name) % 2 == 0 else b'')
    files = {
        b'META-DATA;1': f'instance-id: {instance}\nlocal-hostname: microi-offline-lab\n'.encode(),
        b'NETWORK-CONFIG;1': b'version: 2\nethernets:\n  acceptance:\n    match:\n      name: "eth*"\n    dhcp4: false\n    dhcp6: false\n    addresses: [198.18.29.2/24]\n',
        b'USER-DATA;1': f'''#cloud-config
hostname: microi-offline-lab
manage_etc_hosts: true
ssh_pwauth: false
disable_root: true
package_update: false
package_upgrade: false
users:
  - name: offlineadmin
    shell: /bin/bash
    lock_passwd: true
    sudo: ALL=(ALL) NOPASSWD:ALL
    ssh_authorized_keys:
      - {public_key}
write_files:
  - path: /var/lib/microi-offline-acceptance-owner
    permissions: '0600'
    content: {instance}
  - path: /etc/cloud/cloud.cfg.d/99-offline-acceptance.cfg
    content: 'datasource_list: [ NoCloud, None ]'
final_message: 'Microi offline acceptance lab ready'
'''.encode(),
    }
    block = 2048
    extents = {}; sector = 21
    for name, body in files.items():
        extents[name] = sector; sector += (len(body) + block - 1) // block
    image = bytearray(sector * block)
    pvd = bytearray(block); pvd[:7] = b'\x01CD001\x01'
    pvd[8:40] = b'LINUX'.ljust(32); pvd[40:72] = b'CIDATA'.ljust(32)
    pvd[80:88] = both32(sector); pvd[120:124] = both16(1); pvd[124:128] = both16(1)
    pvd[128:132] = both16(block); pvd[132:140] = both32(10)
    pvd[140:144] = struct.pack('<I', 18); pvd[148:152] = struct.pack('>I', 19)
    pvd[156:190] = record(b'\0', 20, block, True)
    for offset, text in [(190, instance), (318, 'MICROI OFFLINE ACCEPTANCE'), (446, 'MICROI OFFLINE ACCEPTANCE'), (574, 'NOCLOUD SEED')]:
        pvd[offset:offset + 128] = text.encode().ljust(128)
    date = now.strftime('%Y%m%d%H%M%S00').encode() + b'\0'
    for offset in [813, 830, 847, 864]:
        pvd[offset:offset + 17] = date
    pvd[881] = 1
    image[16 * block:17 * block] = pvd
    image[17 * block:17 * block + 7] = b'\xffCD001\x01'
    image[18 * block:18 * block + 10] = b'\x01\x00' + struct.pack('<I', 20) + struct.pack('<H', 1) + b'\0\0'
    image[19 * block:19 * block + 10] = b'\x01\x00' + struct.pack('>I', 20) + struct.pack('>H', 1) + b'\0\0'
    directory = record(b'\0', 20, block, True) + record(b'\x01', 20, block, True)
    for name, body in files.items():
        directory += record(name, extents[name], len(body))
        image[extents[name] * block:extents[name] * block + len(body)] = body
    if len(directory) > block:
        raise ValueError('ISO 根目录超出单块预算')
    image[20 * block:20 * block + len(directory)] = directory
    output.write_bytes(image)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--public-key', type=Path, required=True)
    parser.add_argument('--instance', required=True)
    args = parser.parse_args()
    build(args.output, args.public_key.read_text().strip(), args.instance)
