import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify, TextDecoder } from 'node:util';

export const SOURCE_EDIT_DIRECTORY = '.microi-source-edit';
export const SOURCE_EDIT_CONCURRENT_MESSAGE = '可能有两位开发者正在修改同一个微服务。建议其中一方暂停、保留本地改动，待另一方提交后重新拉取并合并。';
const shaPattern = /^[a-f0-9]{64}$/u;
const idPattern = /^[a-f0-9-]{36}$/u;
const mergeFile = promisify(execFile);
const decoder = new TextDecoder('utf-8', { fatal: true });
const maxMergeBytes = 4 * 1024 * 1024;

export type SourceEditKind = 'frontend' | 'backend';
export interface SourceEditFile {
  relativePath: string;
  size: number;
  sha256: string;
}

export interface SourceEditSnapshot {
  appId: string;
  version: string | null;
  generation: number;
  sha256: string | null;
  object?: string;
}

export interface SourceEditTarget {
  apiBase: string;
  osClient: string;
  osClientType: string;
  osClientNetwork: string;
  kind: SourceEditKind;
}

interface StoredSnapshot {
  id: string;
  remote: SourceEditSnapshot;
  files: SourceEditFile[];
}

interface SourceEditState {
  target: SourceEditTarget;
  directory: string;
  editId: string;
  verifiedAt?: string;
  base: StoredSnapshot | null;
  pending?: StoredSnapshot & { conflicts: string[] };
}

export interface SourceEditOptions {
  directory: string;
  target: SourceEditTarget;
  readRemote: () => Promise<SourceEditSnapshot>;
  download: (remote: SourceEditSnapshot, directory: string, editId: string) => Promise<SourceEditFile[]>;
  scanLocal: (directory: string) => Promise<SourceEditFile[]>;
  track?: (appId: string, editId: string, action: 'Begin' | 'End') => Promise<boolean | null>;
}

export function checkedSourcePath(relativePath: string): string {
  const invalid = relativePath.split('/').some(segment =>
    !segment || segment === '.' || segment === '..' || /[. ]$/u.test(segment)
    || /[<>:"\\|?*\x00-\x1f]/u.test(segment)
    || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(segment)
    || [SOURCE_EDIT_DIRECTORY, '.git', '.hg', '.svn'].includes(segment.toLowerCase()));
  if (invalid) throw new Error(`无效或不安全的源码路径：${relativePath}`);
  return relativePath;
}

export function sourceEditManifestHash(files: readonly SourceEditFile[]): string {
  return createHash('sha256').update([...files].sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  ).map(file => `${file.relativePath}\t${file.sha256}\t${file.size}`).join('\n')).digest('hex');
}

export async function hashSourceEditFile(file: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

function indexFiles(files: readonly SourceEditFile[]): Map<string, SourceEditFile> {
  const index = new Map<string, SourceEditFile>();
  for (const file of files) {
    const name = checkedSourcePath(file.relativePath).toLowerCase();
    if (index.has(name) || !shaPattern.test(file.sha256)
      || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`源码清单重复或无效：${file.relativePath}`);
    }
    index.set(name, file);
  }
  for (const name of index.keys()) {
    for (let parent = path.posix.dirname(name); parent !== '.'; parent = path.posix.dirname(parent)) {
      if (index.has(parent)) throw new Error(`源码路径同时被文件和目录占用：${parent}`);
    }
  }
  return new Map(files.map(file => [file.relativePath, file]));
}

function sameSnapshot(left: SourceEditSnapshot, right: SourceEditSnapshot): boolean {
  return left.appId === right.appId && left.version === right.version && left.generation === right.generation
    && left.sha256 === right.sha256 && left.object === right.object;
}

async function lstatIfPresent(file: string) {
  return fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

async function checkDirectory(directory: string, create = false): Promise<string> {
  if (!path.isAbsolute(directory) || path.parse(path.resolve(directory)).root === path.resolve(directory)) {
    throw new Error('请指定微服务工程的绝对目录。');
  }
  const root = path.resolve(directory);
  const parent = path.dirname(root);
  if (path.relative(await fs.realpath(parent), parent)) throw new Error('工程目录的父级不能通过符号链接访问。');
  if (create && !(await lstatIfPresent(root))) await fs.mkdir(root);
  const stats = await fs.lstat(root);
  if (!stats.isDirectory() || stats.isSymbolicLink() || path.relative(await fs.realpath(root), root)) {
    throw new Error('微服务工程必须位于真实目录。');
  }
  return root;
}

async function readState(metadata: string): Promise<SourceEditState | undefined> {
  const file = path.join(metadata, 'state.json');
  const stats = await lstatIfPresent(file);
  if (!stats) return undefined;
  if (!stats.isFile() || stats.isSymbolicLink()) throw new Error('源码编辑回执必须是普通文件。');
  const state = JSON.parse(await fs.readFile(file, 'utf8')) as SourceEditState;
  if (!idPattern.test(state.editId) || (state.base && !idPattern.test(state.base.id))
    || (state.pending && !idPattern.test(state.pending.id))) throw new Error('本地源码基线回执无效。');
  return state;
}

async function writeState(metadata: string, state: SourceEditState): Promise<void> {
  const temporary = path.join(metadata, `${randomUUID()}.json`);
  try {
    await fs.writeFile(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, path.join(metadata, 'state.json'));
  } finally {
    await fs.unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

function checkTarget(state: SourceEditState | undefined, target: SourceEditTarget, directory: string, appId: string): void {
  if (!state) return;
  const savedAppId = state.base?.remote.appId ?? state.pending?.remote.appId;
  if (JSON.stringify(state.target) !== JSON.stringify(target) || state.directory !== directory || savedAppId !== appId) {
    throw new Error('本地工程属于另一服务器、租户或微服务，请使用对应的工程目录。');
  }
}

async function removeSnapshot(metadata: string, id: string | undefined): Promise<void> {
  if (!id || !idPattern.test(id)) return;
  const directory = path.join(metadata, id);
  const stats = await lstatIfPresent(directory);
  if (stats?.isDirectory() && !stats.isSymbolicLink() && !path.relative(await fs.realpath(directory), directory)) {
    await fs.rm(directory, { recursive: true });
  }
}

export async function mergeText(base: string, local: string, remote: string): Promise<Buffer | undefined> {
  for (const file of [base, local, remote]) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > maxMergeBytes) return undefined;
    const bytes = await fs.readFile(file);
    if (bytes.includes(0)) return undefined;
    try { decoder.decode(bytes); } catch { return undefined; }
  }
  try {
    const { stdout } = await mergeFile('git', ['merge-file', '-p', '--', local, base, remote], {
      encoding: 'buffer', timeout: 15_000, maxBuffer: 3 * maxMergeBytes, windowsHide: true,
    });
    return stdout;
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === 'number' || (error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

async function projectFile(root: string, relative: string, createParents = false): Promise<string> {
  const segments = checkedSourcePath(relative).split('/');
  const name = segments.pop()!;
  let parent = root;
  for (const segment of segments) {
    parent = path.join(parent, segment);
    const stats = await lstatIfPresent(parent);
    if (stats && (!stats.isDirectory() || stats.isSymbolicLink())) throw new Error(`源码目录存在文件或链接冲突：${relative}`);
    if (!stats && createParents) await fs.mkdir(parent);
  }
  const file = path.join(parent, name);
  const stats = await lstatIfPresent(file);
  if (stats && (!stats.isFile() || stats.isSymbolicLink())) throw new Error(`源码文件存在目录或链接冲突：${relative}`);
  return file;
}

interface PlannedFile {
  relativePath: string;
  before?: SourceEditFile;
  from?: string;
}

async function applyFiles(directory: string, scratch: string, changes: PlannedFile[], commit: () => Promise<void>): Promise<void> {
  const backups: string[] = [];
  const changed: Array<{ file: string; backup?: string }> = [];
  for (const change of changes) {
    await projectFile(directory, change.relativePath);
  }
  try {
    for (const change of changes) {
      const file = await projectFile(directory, change.relativePath, Boolean(change.from));
      const stats = await lstatIfPresent(file);
      const actual = stats ? await hashSourceEditFile(file) : undefined;
      if (actual !== change.before?.sha256) throw new Error(`合并期间本地文件已改变：${change.relativePath}`);
      let backup: string | undefined;
      if (stats) {
        backup = path.join(scratch, randomUUID());
        await fs.copyFile(file, backup);
        backups.push(backup);
      }
      if (change.from) {
        const candidate = path.join(scratch, randomUUID());
        await fs.copyFile(change.from, candidate);
        await fs.rename(candidate, file);
      } else {
        await fs.unlink(file);
      }
      changed.push({ file, backup });
    }
    await commit();
  } catch (error) {
    for (const { file, backup } of changed.reverse()) {
      if (backup) await fs.rename(backup, file);
      else await fs.unlink(file);
    }
    throw error;
  } finally {
    for (const backup of backups) await fs.unlink(backup).catch(() => {});
  }
}

export async function prepareSourceEdit(
  options: SourceEditOptions,
  resolution?: { preparationId: string; files: Record<string, string | null> },
) {
  const directory = await checkDirectory(options.directory, true);
  const metadata = await checkDirectory(path.join(directory, SOURCE_EDIT_DIRECTORY), true);
  const lock = path.join(metadata, 'preparing');
  const handle = await fs.open(lock, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('这个工作副本正在拉取或合并，等待完成后再试。');
    throw error;
  });
  const id = randomUUID();
  const incoming = path.join(metadata, id);
  const scratch = path.join(incoming, 'scratch');
  const source = path.join(incoming, 'source');
  let keepSnapshot = false;
  try {
    const previous = await readState(metadata);
    const remote = await options.readRemote();
    checkTarget(previous, options.target, directory, remote.appId);
    const editId = previous?.editId ?? randomUUID();
    await fs.mkdir(source, { recursive: true, mode: 0o700 });
    await fs.mkdir(scratch);
    const files = await options.download(remote, source, editId);
    const remoteFiles = indexFiles(files);
    for (const file of files) {
      const filePath = await projectFile(source, file.relativePath);
      if ((await fs.stat(filePath)).size !== file.size || await hashSourceEditFile(filePath) !== file.sha256) {
        throw new Error(`私有源码字节与清单不一致：${file.relativePath}`);
      }
    }
    const assertRemoteUnchanged = async () => {
      if (!sameSnapshot(remote, await options.readRemote())) {
        throw new Error(`SOURCE_EDIT_BASELINE_CHANGED：拉取或合并期间版本已变化。${SOURCE_EDIT_CONCURRENT_MESSAGE}`);
      }
    };
    await assertRemoteUnchanged();
    const local = indexFiles(await options.scanLocal(directory));
    const base = indexFiles(previous?.base?.files || []);
    const previousBase = previous?.base && await checkDirectory(path.join(metadata, previous.base.id, 'source'));
    const pending = previous?.pending;
    if (resolution && (!pending || resolution.preparationId !== pending.id
      || !sameSnapshot(pending.remote, remote) || Object.keys(resolution.files).length !== pending.conflicts.length
      || !pending.conflicts.every(file => Object.hasOwn(resolution.files, file)
        && resolution.files[file] === (local.get(file)?.sha256 ?? null)))) {
      throw new Error('冲突解法与当前文件或远端快照不一致，请重新拉取并核对差异。');
    }
    const changes: PlannedFile[] = [];
    const conflicts: Array<{ path: string; baseSha256: string | null; localSha256: string | null; remoteSha256: string | null }> = [];
    const retained: string[] = [];
    const merged: string[] = [];
    const names = [...new Set([...local.keys(), ...remoteFiles.keys(), ...base.keys()])].sort();
    const legacyDirectory = !previous?.base && local.size > 0 && files.length > 0;
    for (const name of names) {
      const localFile = local.get(name);
      const baseFile = base.get(name);
      const remoteFile = remoteFiles.get(name);
      if (localFile?.sha256 === remoteFile?.sha256 || (resolution && Object.hasOwn(resolution.files, name))) continue;
      const remotePath = path.join(source, name);
      if (!legacyDirectory && localFile?.sha256 === baseFile?.sha256) {
        changes.push({ relativePath: name, before: localFile, from: remoteFile ? remotePath : undefined });
      } else if (!legacyDirectory && remoteFile?.sha256 === baseFile?.sha256) {
        retained.push(name);
      } else {
        const basePath = previousBase && await projectFile(previousBase, name);
        const text = localFile && remoteFile && baseFile && basePath
          && await hashSourceEditFile(basePath) === baseFile.sha256
          ? await mergeText(basePath, await projectFile(directory, name), remotePath) : undefined;
        if (text) {
          const mergedPath = path.join(scratch, randomUUID());
          await fs.writeFile(mergedPath, text);
          changes.push({ relativePath: name, before: localFile, from: mergedPath });
          merged.push(name);
        } else {
          conflicts.push({ path: name, baseSha256: baseFile?.sha256 ?? null,
            localSha256: localFile?.sha256 ?? null, remoteSha256: remoteFile?.sha256 ?? null });
        }
      }
    }
    const changedPaths = new Set(changes.map(change => change.relativePath));
    indexFiles([...local.values()].filter(file => !changedPaths.has(file.relativePath))
      .concat(changes.flatMap(change => change.from
        ? [remoteFiles.get(change.relativePath)!] : [])));
    await assertRemoteUnchanged();
    const downloaded = { id, remote, files };
    const verifiedAt = new Date().toISOString();
    const state: SourceEditState = { directory, target: options.target, editId, base: previous?.base ?? null, verifiedAt };
    const parallel = await options.track?.(remote.appId, editId, 'Begin') ?? null;
    await assertRemoteUnchanged();
    if (conflicts.length) {
      state.pending = { ...downloaded, conflicts: conflicts.map(item => item.path) };
      await writeState(metadata, state);
    } else {
      state.base = downloaded;
      await applyFiles(directory, scratch, changes, async () => {
        await assertRemoteUnchanged();
        await writeState(metadata, state);
      });
    }
    keepSnapshot = true;
    if (!conflicts.length) await removeSnapshot(metadata, previous?.base?.id);
    await removeSnapshot(metadata, previous?.pending?.id);
    const remoteChanged = Boolean(previous?.base && !sameSnapshot(previous.base.remote, remote));
    return {
      readyToEdit: conflicts.length === 0, directory, target: options.target, editId, preparationId: id, verifiedAt,
      appId: remote.appId, version: remote.version, generation: remote.generation, sourceSha256: remote.sha256,
      verifiedFileCount: files.length, verifiedBytes: files.reduce((total, file) => total + file.size, 0),
      remoteChanged, parallelEdit: parallel,
      warning: remoteChanged || parallel || conflicts.length ? SOURCE_EDIT_CONCURRENT_MESSAGE : undefined,
      conflicts, retainedLocalPaths: retained, autoMergedPaths: merged,
      incomingDirectory: conflicts.length ? source : undefined,
      baseDirectory: conflicts.length && state.base ? path.join(metadata, state.base.id, 'source') : undefined,
    };
  } finally {
    try {
      if (!keepSnapshot) await removeSnapshot(metadata, id);
      else if (!path.relative(await fs.realpath(scratch), scratch)) await fs.rm(scratch, { recursive: true });
    } finally {
      await handle.close();
      await fs.unlink(lock);
    }
  }
}

export async function requirePreparedSourceEdit(
  options: Pick<SourceEditOptions, 'directory' | 'target' | 'readRemote' | 'track'>,
  editId: string | undefined,
  observed?: SourceEditSnapshot,
  expectedPreviousSha256?: string,
): Promise<SourceEditSnapshot> {
  if (!editId || !idPattern.test(editId) || !options.directory) {
    throw new Error('SOURCE_EDIT_RECEIPT_REQUIRED：先调用 microi_prepare_microservice_edit 完整拉取、核验并合并，使用本地目录及返回的 editId。');
  }
  const directory = await checkDirectory(options.directory);
  const metadata = await checkDirectory(path.join(directory, SOURCE_EDIT_DIRECTORY));
  if (await lstatIfPresent(path.join(metadata, 'preparing'))) throw new Error('源码正在合并，稍后再发布。');
  const state = await readState(metadata);
  const remote = observed ?? await options.readRemote();
  checkTarget(state, options.target, directory, remote.appId);
  if (!state?.base || state.pending || state.editId !== editId) {
    throw new Error('SOURCE_EDIT_RECEIPT_REQUIRED：工程未完成拉取和冲突合并。');
  }
  if (expectedPreviousSha256 !== undefined) {
    // 只供进入重新拉取的路径使用。必须先证明调用方持有旧基线，禁止用最新哈希给旧文件续票。
    if (state.base.remote.sha256 !== expectedPreviousSha256) {
      throw new Error('SOURCE_EDIT_BASELINE_CHANGED：提供的源码哈希与原始编辑回执不一致。');
    }
    return state.base.remote;
  }
  if (!sameSnapshot(state.base.remote, remote)) {
    throw new Error(`SOURCE_EDIT_BASELINE_CHANGED：私有源码或运行世代已更新，请重新拉取、合并和构建。${SOURCE_EDIT_CONCURRENT_MESSAGE}`);
  }
  return remote;
}

export async function finishSourceEdit(options: Pick<SourceEditOptions, 'directory' | 'target' | 'readRemote' | 'track'>, editId: string) {
  const directory = await checkDirectory(options.directory);
  const metadata = await checkDirectory(path.join(directory, SOURCE_EDIT_DIRECTORY));
  const state = await readState(metadata);
  const remote = await options.readRemote();
  checkTarget(state, options.target, directory, remote.appId);
  if (!state || state.editId !== editId) throw new Error('源码编辑会话不匹配。');
  return { ended: await options.track?.(remote.appId, editId, 'End') ?? null, directory, editId };
}
