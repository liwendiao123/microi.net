import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { checkedSourcePath, hashSourceEditFile, sourceEditManifestHash, } from './microservice-edit.js';
const shaPattern = /^[a-f0-9]{64}$/u;
const maxBackendSourceBytes = 2 * 1024 * 1024 * 1024;
const maxSourceEntries = 5_000;
function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function text(value) {
    return typeof value === 'string' ? value : '';
}
function generation(value) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('目标微服务未返回可验证的版本世代。');
    }
    return value;
}
function isActivePrivateSource(value) {
    const scope = text(value.StorageScope).trim().toLowerCase();
    if (Number(value.IsDirectory || 0) === 1)
        return false;
    if (scope)
        return scope === 'private';
    const normalize = (storage) => text(storage).trim().replace(/\\+/gu, '/').replace(/\/+/gu, '/').replace(/^\/|\/$/gu, '').toLowerCase();
    const hdfs = normalize(value.HdfsPath);
    return !hdfs || hdfs !== normalize(value.PublishHdfsPath);
}
export function frontendSourceSnapshot(response) {
    if (response.Code !== 1)
        throw new Error(`读取前端微服务失败：${response.Msg || response.Code}`);
    const context = record(response.Data);
    const app = record(context.Application);
    const appId = text(app.Id);
    if (!appId || !Array.isArray(context.Files))
        throw new Error('远端未返回完整的应用标识和源码清单。');
    const sha256 = text(context.SourceManifestHash) || null;
    const files = context.Files.map(record).filter(isActivePrivateSource).map(file => ({
        relativePath: checkedSourcePath(text(file.FilePath ?? file.Path ?? file.RelativePath)),
        size: Number(file.Size),
        sha256: text(file.ContentHash ?? file.Sha256).toLowerCase(),
    }));
    if ((files.length ? sourceEditManifestHash(files) : null) !== sha256
        || files.length > maxSourceEntries || files.some(file => !Number.isSafeInteger(file.size) || file.size < 0 || !shaPattern.test(file.sha256))) {
        throw new Error('私有源码清单不完整或 SHA-256 不一致，请检查应用源码及 API 版本。');
    }
    return {
        snapshot: { appId, version: text(app.AppVersion) || null, generation: generation(app.CurrentVersion), sha256 },
        files, appType: text(app.ApplicationType ?? app.AppType),
        hasPublishedRuntime: Boolean(app.ActivePublishVersionId || app.CommittedPublishVersionId
            || record(context.Runtime).BuildVersion || app.CurrentVersionNo),
    };
}
export function backendSourceSnapshot(response, appId) {
    if (response.Code !== 1)
        throw new Error(`读取后端微服务失败：${response.Msg || response.Code}`);
    const data = record(response.Data);
    if (data.Configured !== true || data.AppKey !== appId)
        throw new Error('面板未确认已登记的后端微服务。');
    const currentGeneration = generation(data.generation ?? data.Generation);
    const active = record(data.active ?? data.Active);
    if (!Object.keys(active).length && currentGeneration === 0) {
        return { appId, version: null, generation: 0, sha256: null };
    }
    const version = text(active.version ?? active.Version);
    const object = text(active.sourceObject ?? active.SourceObject);
    const sha256 = text(active.sourceSha256 ?? active.SourceSha256);
    if (!version || !object || !shaPattern.test(sha256))
        throw new Error('活动版本缺少已核验的私有源码归档。');
    return { appId, version, generation: currentGeneration, sha256, object };
}
export async function readBackendSourceArchive(archive, destination) {
    const stats = await fs.lstat(archive);
    if (!stats.isFile() || stats.size < 1 || stats.size > maxBackendSourceBytes) {
        throw new Error('后端私有源码必须是 2 GiB 以内的普通 ZIP 文件。');
    }
    const zip = await yauzl.openPromise(archive, { strictFileNames: true, validateEntrySizes: true });
    const files = [];
    const seen = new Set();
    let unpacked = 0;
    try {
        if (zip.entryCount > maxSourceEntries)
            throw new Error('后端源码 ZIP 文件数超限。');
        for await (const entry of zip.eachEntry()) {
            const directory = entry.fileName.endsWith('/');
            const relativePath = checkedSourcePath(directory ? entry.fileName.slice(0, -1) : entry.fileName);
            const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
            if (seen.has(relativePath.toLowerCase()) || (fileType && fileType !== (directory ? 0o040000 : 0o100000))
                || (entry.generalPurposeBitFlag & 1)) {
                throw new Error(`后端源码 ZIP 包含重复、加密、链接或特殊文件：${relativePath}`);
            }
            seen.add(relativePath.toLowerCase());
            if (directory)
                continue;
            unpacked += entry.uncompressedSize;
            if (unpacked > maxBackendSourceBytes)
                throw new Error('后端源码 ZIP 解压大小超限。');
            const digest = createHash('sha256');
            let size = 0;
            const reader = await zip.openReadStreamPromise(entry);
            if (destination) {
                const output = path.join(destination, relativePath);
                await fs.mkdir(path.dirname(output), { recursive: true });
                await pipeline(reader, new Transform({
                    transform(bytes, _encoding, callback) {
                        digest.update(bytes);
                        size += bytes.length;
                        callback(null, bytes);
                    },
                }), createWriteStream(output, { flags: 'wx', mode: 0o600 }));
            }
            else {
                for await (const bytes of reader) {
                    digest.update(bytes);
                    size += bytes.length;
                }
            }
            if (size !== entry.uncompressedSize)
                throw new Error(`后端源码 ZIP 文件大小不一致：${relativePath}`);
            files.push({ relativePath, size, sha256: digest.digest('hex') });
        }
    }
    finally {
        zip.close();
    }
    if (!files.length)
        throw new Error('后端源码 ZIP 没有可编辑的源码文件。');
    return files;
}
export async function verifyBackendReleaseSource(options, input) {
    const zip = input.sourceArchivePath;
    if (!zip || !path.isAbsolute(zip))
        throw new Error('请提供本次构建所用工程的本机源码 ZIP 绝对路径 sourceArchivePath。');
    const archive = await readBackendSourceArchive(zip);
    if (await hashSourceEditFile(zip) !== input.sourceSha256
        || sourceEditManifestHash(archive) !== sourceEditManifestHash(await options.scanLocal(options.directory))) {
        throw new Error('发布源码 ZIP 与当前合并后的本机工程或私有上传回执不一致，请重新打包、构建和上传。');
    }
}
export function makeSourceEditOptions(client, target, appIdOrKey, directory, scanLocal) {
    let frontend;
    const readRemote = async () => {
        if (target.kind === 'backend') {
            return backendSourceSnapshot(await client.controlJavaWorkload({ action: 'Status', appKey: appIdOrKey }), appIdOrKey);
        }
        frontend = frontendSourceSnapshot(await client.getApplicationContext({ AppIdOrKey: appIdOrKey, IncludeContents: false }));
        if (!frontend.snapshot.sha256 && frontend.hasPublishedRuntime) {
            throw new Error('该版本没有完整私有源码，无法建立安全的编辑基线。');
        }
        return frontend.snapshot;
    };
    return {
        directory, target, scanLocal, readRemote,
        track: (appId, editId, action) => client.trackMicroserviceEdit({ appId, kind: target.kind, editId, action }),
        async download(remote, destination, editId) {
            if (!remote.sha256)
                return [];
            if (target.kind === 'backend') {
                const archive = path.join(path.dirname(destination), 'source.zip');
                try {
                    await client.downloadBackendWorkloadSource(appIdOrKey, remote.generation, remote.sha256, archive, editId);
                    return await readBackendSourceArchive(archive, destination);
                }
                finally {
                    await fs.unlink(archive).catch((error) => {
                        if (error.code !== 'ENOENT')
                            throw error;
                    });
                }
            }
            const files = frontend.files;
            for (const file of files) {
                const response = await client.getApplicationFile({
                    AppIdOrKey: remote.appId, FilePath: file.relativePath, IncludeContents: true, MaxFileBytes: Math.max(1, file.size),
                });
                const result = record(record(response.Data).File);
                if (response.Code !== 1 || result.ContentReadError || result.ContentSkipped
                    || text(result.FilePath ?? result.Path) !== file.relativePath || !isActivePrivateSource(result)) {
                    throw new Error(`私有源码读取不完整：${file.relativePath}`);
                }
                const bytes = typeof result.FileByteBase64 === 'string'
                    ? Buffer.from(result.FileByteBase64, 'base64')
                    : typeof result.Content === 'string' ? Buffer.from(result.Content, 'utf8') : undefined;
                if (!bytes || bytes.length !== file.size || createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
                    throw new Error(`私有源码字节或 SHA-256 不一致：${file.relativePath}`);
                }
                const output = path.join(destination, file.relativePath);
                await fs.mkdir(path.dirname(output), { recursive: true });
                await fs.writeFile(output, bytes, { flag: 'wx', mode: 0o600 });
            }
            return files;
        },
    };
}
//# sourceMappingURL=microservice-edit-remote.js.map