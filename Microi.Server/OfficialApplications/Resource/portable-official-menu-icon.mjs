// 官方默认菜单图片属于固定公有资源，跨租户安装不能把它们改指向目标空 MinIO。
// 仅处理可信官方包和已知目录；普通应用、私有目录、签名查询串及已有绝对地址保持原样。
export function normalizeOfficialMenuIcon(value, trusted) {
  if (trusted !== true || typeof value !== 'string' || !value) return value;
  function normalizePath(path) {
    if (typeof path !== 'string' || path.indexOf('..') >= 0) return path;
    if (/^\/(?:itdos\/(?:microi\/(?:webos-icons|menu-icons)\/|sysmenu\/)|upload\/sysmenu\/)[A-Za-z0-9_./-]+\.(?:webp|png|jpe?g|gif|svg|ico)$/i.test(path))
      return 'https://file.microi.net' + path;
    return path;
  }
  var plain = normalizePath(value);
  if (plain !== value || !/^[\[{]/.test(value.trim())) return plain;
  try {
    var model = JSON.parse(value), changed = false;
    function visit(node, depth) {
      if (!node || typeof node !== 'object' || depth > 8) return;
      if (Array.isArray(node)) { for (var i=0;i<node.length;i++) visit(node[i],depth+1); return; }
      for (var j=0;j<3;j++) {
        var key=['Path','Url','Icon'][j];
        if (!Object.prototype.hasOwnProperty.call(node,key)) continue;
        if (typeof node[key] === 'string') { var next=normalizePath(node[key]);if(next!==node[key]){node[key]=next;changed=true;} }
        else visit(node[key],depth+1);
      }
    }
    visit(model,0);
    return changed ? JSON.stringify(model) : value;
  } catch (error) { return value; }
}

export function buildPortableOfficialMenuIconSql(rows) {
  // 生成隔离模板用的静态 SQL，保留原值比较以避免覆盖后续改动；所有值独立转义。
  function quote(value) { return "'"+String(value).replace(/\\/g,'\\\\').replace(/'/g,"''")+"'"; }
  var statements=[];
  for(var i=0;i<rows.length;i++) {
    var row=rows[i];if(!row.Id || row.Icon==null)continue;
    var current=String(row.Icon),next=normalizeOfficialMenuIcon(current,true);
    if(next!==current) statements.push('UPDATE sys_menu SET Icon='+quote(next)+' WHERE Id='+quote(row.Id)+' AND Icon='+quote(current)+';');
  }
  return {Sql:statements.join('\n'),Count:statements.length};
}
