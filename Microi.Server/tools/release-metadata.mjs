import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 旧发行号可能含两位修订号。沿用吾码规则，逢十向前进一位，溢出的位归零。
export function nextPlatformVersion(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`无效的三段吾码版本号 ${version}`);
  }
  let [major, minor, patch] = version.split('.').map(BigInt);
  patch += 1n;
  if (patch >= 10n) { patch = 0n; minor += 1n; }
  if (minor >= 10n) { minor = 0n; major += 1n; }
  return `${major}.${minor}.${patch}`;
}

function shanghaiTimestamp(started) {
  const seconds = Number(started);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error('缺少原发布会话开始时间');
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(seconds * 1000));
  const { year, month, day, hour, minute, second } = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

export function prepareReleaseMetadata(root, version, started) {
  // 安装器页首与运行输出曾直到整轮 C# 测试才发现错版，直接从两处生产声明预检。
  const installer = fs.readFileSync(path.join(root, '数据库、案例、文档、资料', 'install-microi.sh'), 'utf8');
  const header = /^# 版本[：:]\s*(v\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s*$/m.exec(installer)?.[1];
  const runtime = /^SCRIPT_VERSION="([^"]+)"\s*$/m.exec(installer)?.[1];
  if (!header || header !== runtime) throw new Error('安装器页首版本与 SCRIPT_VERSION 必须一致并精确到秒');

  const file = path.join(root, 'microi.doc/docs/doc/about/update-log.md');
  const text = fs.readFileSync(file, 'utf8');
  const headings = [...text.matchAll(/^## v([^\r\n ]+)[^\r\n]*/gm)];
  const [current, previous] = headings;
  if (!previous || current[1] !== version || nextPlatformVersion(previous[1]) !== version) {
    throw new Error(`请核对官网最新两条版本记录。新正式版须从上一正式版按吾码规则加一，本轮目标 v${version}`);
  }
  if (!text.slice(current.index + current[0].length, previous.index).trim()) throw new Error(`请填写 v${version} 的实际更新内容`);
  if (!/^## v\d+\.\d+\.\d+ - \(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?\)$/.test(current[0])) {
    throw new Error('请核对新版本的更新日志标题格式');
  }
  // 只替换首条标题，原会话续发复用同一秒。历史标题和发布说明逐字保留。
  const heading = `## v${version} - (${shanghaiTimestamp(started)})`;
  if (heading !== current[0]) {
    fs.writeFileSync(file, text.slice(0, current.index) + heading + text.slice(current.index + current[0].length));
  }
  return heading;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [action, ...args] = process.argv.slice(2);
    if (action === 'next' && args.length === 1) console.log(nextPlatformVersion(args[0]));
    else if (action === 'prepare' && args.length === 3) console.log(prepareReleaseMetadata(...args));
    else throw new Error('使用 next <当前版本> 或 prepare <工作区> <目标版本> <原会话 Unix 秒>');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
