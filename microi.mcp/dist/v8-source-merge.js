import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mergeText } from './microservice-edit.js';
const normalizeNewlines = (source) => source.replace(/\r\n?/g, '\n');
export function v8SourceSha256(source) {
    return createHash('sha256').update(normalizeNewlines(source)).digest('hex');
}
/** 三份源码只在本轮独占的临时目录内比较。冲突时不生成可误推送的源码。 */
export async function mergeV8SourceText(base, local, remote) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'microi-v8-merge-'));
    const files = ['base.js', 'local.js', 'remote.js'].map(name => path.join(directory, name));
    try {
        for (const [index, value] of [base, local, remote].entries()) {
            await fs.writeFile(files[index], normalizeNewlines(value), { flag: 'wx', mode: 0o600 });
        }
        return (await mergeText(files[0], files[1], files[2]))?.toString('utf8');
    }
    finally {
        for (const file of files) {
            await fs.unlink(file).catch(error => { if (error.code !== 'ENOENT')
                throw error; });
        }
        await fs.rmdir(directory);
    }
}
//# sourceMappingURL=v8-source-merge.js.map