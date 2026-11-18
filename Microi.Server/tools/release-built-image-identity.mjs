import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dockerConfigIdentity } from './release-encryption.mjs';

export function dockerLoadedIdentity(inspect) {
  const descriptor = inspect?.Descriptor;
  if (!descriptor || descriptor.annotations?.['config.digest'] !== undefined) return dockerConfigIdentity(inspect);
  // 本地 Buildx load 的 containerd 描述符可能不含 registry 补充的 config.digest。
  assert.match(inspect?.Id || '', /^sha256:[a-f0-9]{64}$/, 'Invalid immutable local image ID');
  assert.equal(descriptor.digest, inspect.Id, 'Docker descriptor differs from immutable image ID');
  assert.ok(['application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json']
    .includes(descriptor.mediaType), 'Docker image must identify a single manifest');
  return { imageId: inspect.Id, configId: null };
}

export function verifyLoadedBuild(iidFile, tag, inspect) {
  const file = fs.lstatSync(iidFile);
  assert.ok(file.isFile() && !file.isSymbolicLink() && file.size <= 128, 'Invalid build IID file');
  const iid = fs.readFileSync(iidFile, 'utf8').trim();
  assert.match(iid, /^sha256:[a-f0-9]{64}$/, 'No valid image ID produced by this build');
  const identity = dockerLoadedIdentity(inspect(tag));
  // 传统存储的 ID 是 config digest，containerd 也可能把 OCI manifest digest 用作本地 ID。
  assert.ok(iid === identity.configId || iid === identity.imageId, 'Loaded image does not match this build IID');
  assert.deepEqual(dockerLoadedIdentity(inspect(identity.imageId)), identity,
    'Loaded tag and immutable image identify different content');
  return identity;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [iidFile, tag] = process.argv.slice(2);
    const result = verifyLoadedBuild(iidFile, tag, ref => JSON.parse(
      execFileSync('docker', ['image', 'inspect', ref, '--format', '{{json .}}'], { encoding: 'utf8' }),
    ));
    console.log(result.imageId);
  } catch (error) {
    console.error(`Cannot verify local image build output: ${error.message}`);
    process.exitCode = 1;
  }
}
