import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dockerLoadedIdentity } from './release-built-image-identity.mjs';
import { cleanupReleaseScratch, createReleaseScratch } from './release-scratch.mjs';

export function verifyClientImage(image, receiptFile, candidateFile, {
  runDocker = (args, options) => execFileSync('docker', args, options),
} = {}) {
  const receiptPath = path.resolve(receiptFile);
  const receiptBytes = fs.readFileSync(receiptPath);
  const receipt = JSON.parse(receiptBytes);
  const candidatePath = path.resolve(candidateFile);
  const candidateBytes = fs.readFileSync(candidatePath);
  assert.equal(receipt.schema, 1);
  assert.deepEqual(receipt.candidate, JSON.parse(candidateBytes), 'PC artifact belongs to another frozen source candidate');
  assert.ok(receipt.files && typeof receipt.files === 'object' && !Array.isArray(receipt.files),
    'Frozen PC artifact file list is missing');
  assert.ok(Object.keys(receipt.files).every(name =>
    name === 'Dockerfile' || name === 'default.conf' || name.startsWith('dist/')),
  'Unexpected files in PC artifact receipt');
  // 在实际 Docker 镜像中校验站点和 Nginx 配置，不能拿编译目录的哈希替代镜像内容。
  const expected = Object.fromEntries(Object.entries(receipt.files).filter(([name]) => name !== 'Dockerfile'));
  const inspect = () => dockerLoadedIdentity(JSON.parse(
    runDocker(['image', 'inspect', image, '--format', '{{json .}}'], { encoding: 'utf8' }).trim(),
  ));
  const identity = inspect();
  assert.equal(image, identity.imageId, 'PC verification requires an immutable local image ID');
  const directory = createReleaseScratch(path.dirname(receiptPath));
  let failure;
  try {
    const archive = path.join(directory, 'image.tar');
    runDocker(['image', 'save', '--output', archive, identity.imageId], { stdio: ['ignore', 'pipe', 'pipe'] });
    const parser = fileURLToPath(new URL('./inspect-docker-image-dlls.py', import.meta.url));
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const expectedImage = identity.configId || identity.imageId;
    const result = JSON.parse(execFileSync(python, [parser, archive, expectedImage, '--client-stdin'], {
      input: JSON.stringify(expected),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }));
    assert.equal(result.imageId, expectedImage, 'PC image archive has another immutable image identity');
    assert.equal(result.filesVerified, Object.keys(expected).length, 'Incomplete PC image verification');
    assert.deepEqual(inspect(), identity, 'PC Docker image identity changed during verification');
    assert.deepEqual(fs.readFileSync(receiptPath), receiptBytes, 'PC artifact receipt changed during verification');
    assert.deepEqual(fs.readFileSync(candidatePath), candidateBytes, 'PC source candidate changed during verification');
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    return {
      imageId: identity.imageId, configId: result.configId, filesVerified: result.filesVerified,
      candidateSha256: sha(candidateBytes), artifactSha256: sha(receiptBytes),
    };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      cleanupReleaseScratch(directory);
    } catch (error) {
      if (!failure) throw error;
      console.error(`PC image verification cleanup failed: ${error.message}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [image, receiptFile, candidateFile] = process.argv.slice(2);
  try {
    assert.ok(image && receiptFile && candidateFile,
      'Usage: release-client-image-verification.mjs <image ID> <PC artifact receipt> <source candidate>');
    console.log(JSON.stringify(verifyClientImage(image, receiptFile, candidateFile)));
  } catch (error) {
    const detail = error.stderr?.trim();
    console.error(detail || error.message);
    process.exitCode = 1;
  }
}
