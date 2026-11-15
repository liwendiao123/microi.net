import path from 'node:path';

// 发布候选只改变包输入/输出位置；平台微服务源码仍由原发布契约唯一定位。
export function platformPackageDirectories(scriptDirectory, args = []) {
  const read = name => {
    const values = args.filter(value => value === name || value.startsWith(name + '='));
    if (values.length > 1 || values[0] === name || values[0]?.endsWith('=')) throw new Error(`${name} 必须提供唯一非空目录`);
    return values[0]?.slice(name.length + 1);
  };
  const input = read('--input-dir'), output = read('--output-dir');
  const canonical = path.resolve(scriptDirectory);
  const inputDirectory = path.resolve(input || canonical);
  const outputDirectory = path.resolve(output || canonical);
  return {
    canonicalDirectory: canonical,
    inputDirectory,
    outputDirectory,
    readDirectory: args.includes('--verify-only') ? outputDirectory : inputDirectory,
    bootstrapOutputDirectory: outputDirectory === canonical
      ? path.resolve(canonical, '../../Microi.Upgrade/Resource')
      : path.join(outputDirectory, 'bootstrap'),
    isolated: outputDirectory !== canonical,
  };
}
