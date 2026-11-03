import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

export function privateUploadCheckpointPath(identity: string): string {
  if (!/^[a-f0-9]{64}$/u.test(identity)) throw Error('PrivateUploadCheckpointIdentityInvalid');
  const directory = path.join(os.homedir(), '.microi-private-upload-checkpoints');
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform !== 'win32'
    && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0))) throw Error('PrivateUploadCheckpointDirectoryInvalid');
  return path.join(directory, identity + '.json');
}

export function readPrivateUploadCheckpoint(file: string): Record<string, unknown> | undefined {
  let fd: number;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw e; }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 16384 || (process.platform !== 'win32'
      && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0))) throw Error('PrivateUploadCheckpointInvalid');
    return JSON.parse(fs.readFileSync(fd, 'utf8')) as Record<string, unknown>;
  } finally { fs.closeSync(fd); }
}

export function writePrivateUploadCheckpoint(file: string, value: Record<string, unknown>): void {
  const temporary = file + '.' + crypto.randomBytes(12).toString('hex') + '.tmp';
  const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
  // 只清理本次独占临时文件；写入或 fsync 失败也不能遗留原片元数据。
  try {
    try { fs.writeFileSync(fd, JSON.stringify(value), 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

export const PRIVATE_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;
export const PRIVATE_UPLOAD_MAX_BYTES = 32 * 1024 * 1024 * 1024;
export interface PrivateUploadPlan {
  FileName: string; TotalSize: number; Sha256: string; PartSha256: string[];
}
export async function planPrivateFileUpload(localFilePath: string, maximumBytes = PRIVATE_UPLOAD_MAX_BYTES): Promise<PrivateUploadPlan> {
  const file = path.resolve(localFilePath);
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size <= 0
    || before.size > Math.min(maximumBytes, PRIVATE_UPLOAD_MAX_BYTES)) throw Error('PrivateUploadLocalFileOrSizeInvalid');
  const whole = crypto.createHash('sha256'); let part = crypto.createHash('sha256');
  const parts: string[] = []; let current = 0;
  for await (const value of fs.createReadStream(file, { highWaterMark: 65536 })) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
    whole.update(bytes);
    for (let offset = 0; offset < bytes.length;) {
      const length = Math.min(PRIVATE_UPLOAD_CHUNK_BYTES - current, bytes.length - offset);
      part.update(bytes.subarray(offset, offset + length)); offset += length; current += length;
      if (current === PRIVATE_UPLOAD_CHUNK_BYTES) { parts.push(part.digest('hex')); part = crypto.createHash('sha256'); current = 0; }
    }
  }
  if (current) parts.push(part.digest('hex'));
  const after = fs.lstatSync(file);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || !after.isFile() || after.isSymbolicLink())
    throw Error('PrivateUploadLocalFileChanged');
  return { FileName: path.basename(file), TotalSize: after.size, Sha256: whole.digest('hex'), PartSha256: parts };
}

export function validatePrivateUploadReceipt(value: unknown, plan: PrivateUploadPlan, target: string, complete = false): asserts value is Record<string, unknown> {
  const r = value as Record<string, unknown> | null;
  if (!r || r.Protocol !== 'PrivateFileUpload/1' || r.Target !== target || r.Private !== (target !== 'BackupPublic')
    || (target === 'BackupPublic' && (r.StagingPrivate !== true || r.PublishPublic !== true))
    || r.TotalSize !== plan.TotalSize || r.Sha256 !== plan.Sha256 || r.FileName !== plan.FileName
    || r.ChunkSize !== PRIVATE_UPLOAD_CHUNK_BYTES || r.TotalParts !== plan.PartSha256.length
    || !/^fup1-[a-f0-9]{40}$/u.test(String(r.SessionId)) || !/^[a-f0-9]{64}$/u.test(String(r.StorageBindingHash))
    || (complete && (r.Status !== 'Completed' || r.VerifiedSize !== plan.TotalSize || r.VerifiedSha256 !== plan.Sha256)))
    throw Error('PrivateUploadReceiptMismatch');
}

export function validatePublicUploadReadback(value: Record<string, unknown>, plan: PrivateUploadPlan): void {
  let url: URL;
  try { url = new URL(String(value.PublicUrl)); } catch { throw Error('PrivateUploadPublicReadbackMissing'); }
  if (value.ReadbackVerifiedNow !== true || value.PublicReadbackVerified !== true
    || value.PublicReadbackBytes !== Math.min(plan.TotalSize, PRIVATE_UPLOAD_CHUNK_BYTES)
    || value.PublicReadbackSha256 !== plan.PartSha256[0] || value.PublicReadbackScope !== 'AnonymousHeadAndFirstPartRange'
    || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('PrivateUploadPublicReadbackMissing');
}

export const PRIVATE_FILE_OPERATIONS = ['Complete', 'Verify', 'PublishPublic', 'ProbePublic'] as const;
export type PrivateFileOperation = typeof PRIVATE_FILE_OPERATIONS[number];
export interface PrivateFileOperationScope {
  ApiBase: string; OsClient: string; OwnerId: string; Operation: PrivateFileOperation;
  Target: string; SessionId: string; StorageBindingHash: string; PublishPublic?: true;
}
export interface PrivateFileOperationJournal extends PrivateFileOperationScope {
  OperationProtocol: 'PrivateFileOperation/1'; RequestId: string; TaskId?: string;
  State: 'Pending' | 'Terminal'; TaskStatus?: string;
}
export interface PrivateFileOperationResponse {
  Code: number; Data: unknown; Msg: string; DataAppend?: Record<string, unknown>;
}
const operationScopeKeys = ['ApiBase', 'OsClient', 'OwnerId', 'Operation', 'Target', 'SessionId', 'StorageBindingHash', 'PublishPublic'] as const;
function sameOperationScope(value: Record<string, unknown>, scope: PrivateFileOperationScope): boolean {
  return operationScopeKeys.every(key => value[key] === scope[key]);
}
export function privateFileOperationCheckpoint(scope: Omit<PrivateFileOperationScope, 'OwnerId'>): string {
  // 会话本身已绑定服务端 owner；文件名不依赖可与真实 Token 不同的配置 username。
  const identity = crypto.createHash('sha256').update(JSON.stringify(['PrivateFileOperation/1',
    scope.ApiBase, scope.OsClient, scope.Target, scope.SessionId, scope.StorageBindingHash, scope.Operation])).digest('hex');
  return privateUploadCheckpointPath(identity);
}

function withOperationJournal<T>(file: string, action: () => T): T {
  const lock = file + '.lock'; const nonce = crypto.randomBytes(16).toString('hex');
  const owner = JSON.stringify({ pid: process.pid, nonce });
  let fd: number;
  try { fd = fs.openSync(lock, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // 锁只覆盖毫秒级本机 journal 写入，不覆盖 HTTP。活进程、坏锁和 PID 复用均不抢占。
    // 回收锁串行化死亡进程的短锁恢复，避免两个恢复者删除彼此刚取得的新锁。
    // 回收者本身崩溃留下的锁不自动抢占；安全失败不生成新的操作号。
    const recovery = lock + '.recovery';
    let recoveryFd: number;
    try { recoveryFd = fs.openSync(recovery, 'wx', 0o600); }
    catch { throw Error('PrivateUploadOperationJournalLocked'); }
    try {
      const old = readPrivateUploadCheckpoint(lock); const pid = old?.pid;
      if (!Number.isSafeInteger(pid) || Number(pid) <= 0 || !/^[a-f0-9]{32}$/u.test(String(old?.nonce)))
        throw Error('PrivateUploadOperationJournalLocked');
      let dead = false;
      try { process.kill(Number(pid), 0); } catch (e) { dead = (e as NodeJS.ErrnoException).code === 'ESRCH'; }
      if (!dead) throw Error('PrivateUploadOperationJournalLocked');
      fs.unlinkSync(lock);
      fd = fs.openSync(lock, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600);
    } finally { fs.closeSync(recoveryFd); fs.unlinkSync(recovery); }
  }
  const ownedStat = fs.fstatSync(fd);
  try {
    fs.writeFileSync(fd, owner, 'utf8'); fs.fsyncSync(fd);
    return action();
  } finally {
    fs.closeSync(fd);
    // 即使首次 write/fsync 失败，仍可按本次独占文件身份清理，不能解析半写 JSON 掩盖原错误。
    const current = fs.lstatSync(lock, { throwIfNoEntry: false });
    if (current?.isFile() && !current.isSymbolicLink() && current.ino === ownedStat.ino && current.dev === ownedStat.dev) fs.unlinkSync(lock);
  }
}

export function beginPrivateFileOperation(file: string, scope: PrivateFileOperationScope): PrivateFileOperationJournal {
  return withOperationJournal(file, () => {
    const prior = readPrivateUploadCheckpoint(file);
    if (prior) {
      if (Object.keys(prior).some(key => ![...operationScopeKeys, 'OperationProtocol', 'RequestId', 'TaskId', 'State', 'TaskStatus'].includes(key))
        || prior.OperationProtocol !== 'PrivateFileOperation/1' || !sameOperationScope(prior, scope)
        || !/^[A-Za-z0-9_-]{8,128}$/u.test(String(prior.RequestId))
        || !['Pending', 'Terminal'].includes(String(prior.State))
        || (prior.TaskId !== undefined && !/^[a-f0-9]{32}$/u.test(String(prior.TaskId))))
        throw Error('PrivateUploadOperationCheckpointMismatch');
      if (prior.State === 'Pending') return prior as unknown as PrivateFileOperationJournal;
      // 后续 Verify 必须建立新任务；保留上一终态元数据，不把旧证明叫作本次实时回读。
      const archive = file + '.' + prior.RequestId + '.completed';
      if (!fs.existsSync(archive)) fs.linkSync(file, archive);
    }
    const journal: PrivateFileOperationJournal = { ...scope, OperationProtocol: 'PrivateFileOperation/1',
      RequestId: 'fop1-' + crypto.randomBytes(24).toString('hex'), State: 'Pending' };
    writePrivateUploadCheckpoint(file, { ...journal });
    return journal;
  });
}

export function savePrivateFileOperation(file: string, journal: PrivateFileOperationJournal): void {
  withOperationJournal(file, () => {
    const current = readPrivateUploadCheckpoint(file);
    if (!current || current.RequestId !== journal.RequestId || !sameOperationScope(current, journal)
      || (current.TaskId !== undefined && current.TaskId !== journal.TaskId)) throw Error('PrivateUploadOperationCheckpointChanged');
    // 同任务的迟到 Pending 回包不能覆盖另一进程已确认的终态，避免下一次 Verify 复用旧证明。
    if (current.State === 'Terminal' && journal.State === 'Pending') return;
    writePrivateUploadCheckpoint(file, { ...journal });
  });
}

export function validatePrivateFileOperationResponse(response: PrivateFileOperationResponse, journal: PrivateFileOperationJournal): Record<string, unknown> | undefined {
  const meta = (response.Code === 2 ? response.Data : response.DataAppend?.Operation) as Record<string, unknown> | undefined;
  // 排队前的权限/配置拒绝没有任务 metadata，原失败直接上抛给调用方，不能编造任务。
  if (!meta && response.Code !== 1 && response.Code !== 2) return undefined;
  if (!meta || meta.OperationProtocol !== 'PrivateFileOperation/1'
    || !/^[a-f0-9]{32}$/u.test(String(meta.TaskId)) || (journal.TaskId && meta.TaskId !== journal.TaskId)
    || ['OwnerId', 'Operation', 'Target', 'SessionId', 'StorageBindingHash', 'RequestId'].some(key => meta[key] !== journal[key as keyof PrivateFileOperationJournal])
    || (response.Code === 2 ? !['Pending', 'Running', 'Retrying'].includes(String(meta.TaskStatus))
      : response.Code === 1 ? meta.TaskStatus !== 'Succeeded' : !['Failed', 'Canceled'].includes(String(meta.TaskStatus))))
    throw Error('PrivateUploadOperationReceiptMismatch');
  return meta;
}

export async function pollPrivateFileOperation(options: {
  journal: PrivateFileOperationJournal; send: (request: Record<string, unknown>, timeoutMs: number) => Promise<PrivateFileOperationResponse>;
  persist: (value: PrivateFileOperationJournal) => void; validate: (value: unknown) => void;
  timeoutMs?: number; now?: () => number; wait?: (ms: number) => Promise<void>;
}): Promise<PrivateFileOperationResponse> {
  const now = options.now || Date.now;
  const wait = options.wait || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const budget = Number.isFinite(options.timeoutMs) ? Math.max(1000, Math.min(7200000, Number(options.timeoutMs))) : 7200000;
  const deadline = now() + budget; const journal = options.journal;
  let transportFailures = 0; let last: PrivateFileOperationResponse | undefined;
  while (now() < deadline) {
    const scope = { Target: journal.Target, SessionId: journal.SessionId, StorageBindingHash: journal.StorageBindingHash };
    let response: PrivateFileOperationResponse;
    try {
      response = await options.send(journal.TaskId
        ? { Action: 'GetOperation', ...scope, TaskId: journal.TaskId }
        : { Action: 'QueueOperation', ...scope, Operation: journal.Operation, RequestId: journal.RequestId,
            ...(journal.PublishPublic ? { PublishPublic: true } : {}) }, Math.max(1, Math.min(20_000, deadline - now())));
      transportFailures = 0;
    } catch {
      // 首次响应未知只能同 RequestId 恢复；有 TaskId 后只读查询，不自动 Cancel 或切回同步写。
      if (++transportFailures >= 3) break;
      await wait(Math.min(1500, Math.max(0, deadline - now()))); continue;
    }
    const meta = validatePrivateFileOperationResponse(response, journal);
    if (!meta) return response;
    journal.TaskId = String(meta.TaskId); journal.TaskStatus = String(meta.TaskStatus);
    // 先记已知 TaskId；即使完成证明不合格，下次也只能查询该任务，不能再排队。
    options.persist(journal);
    if (response.Code !== 2) {
      if (response.Code === 1) options.validate(response.Data);
      journal.State = 'Terminal'; options.persist(journal);
      return response;
    }
    last = response;
    const interval = typeof meta.PollAfterMs === 'number' && Number.isFinite(meta.PollAfterMs)
      ? Math.max(1000, Math.min(5000, meta.PollAfterMs)) : 1500;
    await wait(Math.min(interval, Math.max(0, deadline - now())));
  }
  return { Code: 2, Data: { ...(last?.Data as Record<string, unknown> || {}),
    OperationProtocol: journal.OperationProtocol, RequestId: journal.RequestId, TaskId: journal.TaskId,
    Operation: journal.Operation, Target: journal.Target, SessionId: journal.SessionId,
    StorageBindingHash: journal.StorageBindingHash, OwnerId: journal.OwnerId,
    TaskStatus: journal.TaskStatus || 'Unknown', ResumeRequired: true }, Msg: 'PrivateUploadOperationPendingOrUncertain' };
}
