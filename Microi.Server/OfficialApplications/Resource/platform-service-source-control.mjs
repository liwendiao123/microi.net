// 与标准MCP源码目录发布的本地状态文件规则一致；它们是发布器控制状态，不是应用源码。
export const platformServiceSourceExcludedDirectories = Object.freeze([
  'dist',
  'node_modules',
  '.microi-source-edit',
]);

const excludedFiles=new Set(['.ds_store','thumbs.db','.microi-micro-app-sync.json','.microi-build-evidence.json']);
export function isPlatformServiceSourceControlFile(name){
 return excludedFiles.has(String(name).toLowerCase())||/^(?:\.sync-seg-.*|sync-source-files\.json)$/iu.test(String(name));
}
