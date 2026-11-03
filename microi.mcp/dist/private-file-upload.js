import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
export function privateUploadCheckpointPath(identity) {
    if (!/^[a-f0-9]{64}$/u.test(identity))
        throw Error('PrivateUploadCheckpointIdentityInvalid');
    const directory = path.join(os.homedir(), '.microi-private-upload-checkpoints');
    if (!fs.existsSync(directory))
        fs.mkdirSync(directory, { mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform !== 'win32'
        && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)))
        throw Error('PrivateUploadCheckpointDirectoryInvalid');
    return path.join(directory, identity + '.json');
}
export function readPrivateUploadCheckpoint(file) {
    let fd;
    try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    }
    catch (e) {
        if (e.code === 'ENOENT')
            return undefined;
        throw e;
    }
    try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size > 16384 || (process.platform !== 'win32'
            && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)))
            throw Error('PrivateUploadCheckpointInvalid');
        return JSON.parse(fs.readFileSync(fd, 'utf8'));
    }
    finally {
        fs.closeSync(fd);
    }
}
export function writePrivateUploadCheckpoint(file, value) {
    const temporary = file + '.' + crypto.randomBytes(12).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
    // 只清理本次独占临时文件；写入或 fsync 失败也不能遗留原片元数据。
    try {
        try {
            fs.writeFileSync(fd, JSON.stringify(value), 'utf8');
            fs.fsyncSync(fd);
        }
        finally {
            fs.closeSync(fd);
        }
        fs.renameSync(temporary, file);
    }
    finally {
        if (fs.existsSync(temporary))
            fs.unlinkSync(temporary);
    }
}
export const PRIVATE_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;
export const PRIVATE_UPLOAD_MAX_BYTES = 32 * 1024 * 1024 * 1024;
export async function planPrivateFileUpload(localFilePath, maximumBytes = PRIVATE_UPLOAD_MAX_BYTES) {
    const file = path.resolve(localFilePath);
    const before = fs.lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink() || before.size <= 0
        || before.size > Math.min(maximumBytes, PRIVATE_UPLOAD_MAX_BYTES))
        throw Error('PrivateUploadLocalFileOrSizeInvalid');
    const whole = crypto.createHash('sha256');
    let part = crypto.createHash('sha256');
    const parts = [];
    let current = 0;
    for await (const value of fs.createReadStream(file, { highWaterMark: 65536 })) {
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
        whole.update(bytes);
        for (let offset = 0; offset < bytes.length;) {
            const length = Math.min(PRIVATE_UPLOAD_CHUNK_BYTES - current, bytes.length - offset);
            part.update(bytes.subarray(offset, offset + length));
            offset += length;
            current += length;
            if (current === PRIVATE_UPLOAD_CHUNK_BYTES) {
                parts.push(part.digest('hex'));
                part = crypto.createHash('sha256');
                current = 0;
            }
        }
    }
    if (current)
        parts.push(part.digest('hex'));
    const after = fs.lstatSync(file);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || !after.isFile() || after.isSymbolicLink())
        throw Error('PrivateUploadLocalFileChanged');
    return { FileName: path.basename(file), TotalSize: after.size, Sha256: whole.digest('hex'), PartSha256: parts };
}
export function validatePrivateUploadReceipt(value, plan, target, complete = false) {
    const r = value;
    if (!r || r.Protocol !== 'PrivateFileUpload/1' || r.Target !== target || r.Private !== (target !== 'BackupPublic')
        || (target === 'BackupPublic' && (r.StagingPrivate !== true || r.PublishPublic !== true))
        || r.TotalSize !== plan.TotalSize || r.Sha256 !== plan.Sha256 || r.FileName !== plan.FileName
        || r.ChunkSize !== PRIVATE_UPLOAD_CHUNK_BYTES || r.TotalParts !== plan.PartSha256.length
        || !/^fup1-[a-f0-9]{40}$/u.test(String(r.SessionId)) || !/^[a-f0-9]{64}$/u.test(String(r.StorageBindingHash))
        || (complete && (r.Status !== 'Completed' || r.VerifiedSize !== plan.TotalSize || r.VerifiedSha256 !== plan.Sha256)))
        throw Error('PrivateUploadReceiptMismatch');
}
export function validatePublicUploadReadback(value, plan) {
    let url;
    try {
        url = new URL(String(value.PublicUrl));
    }
    catch {
        throw Error('PrivateUploadPublicReadbackMissing');
    }
    if (value.ReadbackVerifiedNow !== true || value.PublicReadbackVerified !== true
        || value.PublicReadbackBytes !== Math.min(plan.TotalSize, PRIVATE_UPLOAD_CHUNK_BYTES)
        || value.PublicReadbackSha256 !== plan.PartSha256[0] || value.PublicReadbackScope !== 'AnonymousHeadAndFirstPartRange'
        || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
        throw Error('PrivateUploadPublicReadbackMissing');
}
//# sourceMappingURL=private-file-upload.js.map