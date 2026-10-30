import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFileUploadConfig } from './file-upload-config.js';
test('附件权限默认值与私有存储约束', () => {
  const input = { EnableRolePermission: true, Limit: false, Multiple: true, MaxCount: 10 };
  assert.deepEqual(buildFileUploadConfig(input), { FileUpload: { ...input, Limit: true, HideUnauthorizedFiles: false, ShowUnauthorizedFileName: false, DisableRoleInheritance: false, ConfigurableRoleIds: [] } });
  assert.equal(input.Limit, false);
  assert.throws(() => buildFileUploadConfig({ EnableRolePermission: 'false' }), /boolean/);
  assert.equal((buildFileUploadConfig({}).FileUpload as Record<string, unknown>).EnableRolePermission, false);
  assert.deepEqual((buildFileUploadConfig({ ConfigurableRoleIds: ['r1', 'r1'] }).FileUpload as Record<string, unknown>).ConfigurableRoleIds, ['r1']);
  assert.throws(() => buildFileUploadConfig({ ConfigurableRoleIds: 'r1' }), /ConfigurableRoleIds/);
  assert.throws(() => buildFileUploadConfig({ ConfigurableRoleIds: [{}] }), /ConfigurableRoleIds/);
});

test('媒体类型允许普通文件/图片/视频，严格拒绝错误值并保留原配置', () => {
  for (const MediaType of ['file', 'image', 'video']) {
    const source = { MediaType, Limit: true, Multiple: true, MaxSize: 10, MaxCount: 3 };
    const result = buildFileUploadConfig(source).FileUpload as Record<string, unknown>;
    for (const key of Object.keys(source)) assert.equal(result[key], source[key as keyof typeof source]);
  }
  assert.equal((buildFileUploadConfig({ MediaType: ' VIDEO ' }).FileUpload as Record<string, unknown>).MediaType, 'video');
  for (const MediaType of ['', null, true, {}, 'audio']) assert.throws(() => buildFileUploadConfig({ MediaType }), /MediaType/);
  assert.equal((buildFileUploadConfig({}).FileUpload as Record<string, unknown>).MediaType, undefined);
});
