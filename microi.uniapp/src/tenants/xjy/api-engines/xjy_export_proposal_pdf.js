/*
 * V8 ApiEngine
 * ApiEngineKey: xjy_export_proposal_pdf
 * Version: v1.1.9
 * Function:
 * - 按当前用户权限导出需求方案，所有板块支持多段说明及前后位置，图文三列内说明独立续页，自建说明板块可替代已删除费用板块；保留字段权限、权威费用计算、私有图片、历史模板及草稿预览。
 */

/*
 * ApiEngineKey: xjy_export_proposal_pdf
 * Function: 按当前用户权限导出已保存的需求方案，包含完整点位、对应设备商品图、费用测算及现场附件。
 */
// 复用已发布的比价引擎作为权限和费用事实源；不保存表单、不另写一套费用公式。
var PAGE_WIDTH = 1240, PAGE_HEIGHT = 1754, MAX_POINTS = 30, MAX_PAGES = 46;
var warnings = [], imageCache = {}, started = Date.now(), imageStarted = started;
var timings = { CacheHit:false };
// 字段来源固定为需求方案和安装点位；元数据只提供名称/标签，不执行其中的 SQL 或 V8。
function proposalPdfCatalogFromRows(rows){
  var result=[],seen={},allowed=['Text','Textarea','NumberText','Money','DateTime','Date','Time','Select','MultipleSelect','Radio','Checkbox','Switch','Rate','AutoNumber'];
  rows.forEach(function(f){
    var source=String(f.TableName).toLowerCase()==='diy_kehufaxx'?'proposal':String(f.TableName).toLowerCase()==='diy_anzhuang_dw'?'point':'';
    var name=String(f.Name||''),key=source+'.'+name,config={};
    try{config=typeof f.Config==='string'?JSON.parse(f.Config||'{}'):f.Config||{};}catch(ignore){return;}
    if(!source||!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name)||seen[key]||allowed.indexOf(f.Component)<0)return;
    if(/^(Id|UserId|IsDeleted|TenantId|TenantName|AnzhuangdianweiId)$/i.test(name)||/(?:Id|Ids)$/i.test(name)||/password|pwd|token|secret|credential|privatekey/i.test(name)||config.TextShowPassword===true||Number(config.TextShowPassword)===1)return;
    var label=String(f.Label||name);if(label.length>80)return;
    seen[key]=true;result.push({Key:key,Label:label,Source:source,Name:name,Component:String(f.Component)});
  });return result;
}
// 固定表与参数绑定查询，不允许模板提供表名、字段表达式、查询文本或任意关联路径。
function loadProposalPdfFieldCatalog(){
  var rows=V8.Db.FromSql('SELECT f.Name,f.Label,f.Component,f.Config,t.Name AS TableName FROM diy_field f INNER JOIN diy_table t ON f.TableId=t.Id WHERE f.IsDeleted=0 AND t.IsDeleted=0 AND t.Name IN (@main,@point) ORDER BY f.Sort,f.Id')
    .AddInParameter('@main','diy_kehufaxx').AddInParameter('@point','diy_anzhuang_dw').ToArray();
  return proposalPdfCatalogFromRows(JSON.parse(JSON.stringify(rows||[])));
}
// 仅将经过当前账号 FormEngine 投影的数据映射为展示值；不修改计算对象或保存任何业务记录。
function proposalPdfSourceValue(value){
  if(value===null||value===undefined)return '';
  if(typeof value==='string'&&/^[\[{]/.test(value.trim())){try{return proposalPdfSourceValue(JSON.parse(value));}catch(ignore){}}
  if(Array.isArray(value))return value.map(proposalPdfSourceValue).filter(function(v){return v!=='';}).join('、');
  if(typeof value==='object'){var keys=['Label','Name','Value','Key'];for(var i=0;i<keys.length;i++)if(Object.prototype.hasOwnProperty.call(value,keys[i]))return proposalPdfSourceValue(value[keys[i]]);return '';}
  if(typeof value==='boolean')return value?'是':'否';
  return String(value).replace(/<[^>]*>/g,' ').replace(/[\r\n\t]+/g,' ').trim();
}
// 只投影实际可见板块中的可见字段，隐藏字段不会增加数据访问或进入缓存指纹。
function proposalPdfRequiredFields(layout){
  var result={proposal:[],point:[]};
  function visit(block){if(!block.Visible)return;(block.Fields||[]).forEach(function(f){var m=/^(proposal|point)\.([A-Za-z][A-Za-z0-9_]{0,79})$/.exec(f.Key);if(f.Visible&&m&&result[m[1]].indexOf(m[2])<0)result[m[1]].push(m[2]);});(block.Blocks||[]).forEach(visit);}
  layout.Sections.forEach(visit);return result;
}
function proposalPdfProjectFields(row,names,source,computed){
  var values={};names.forEach(function(name){
    // FormEngine 未返回所选列时拒绝导出，不能绕过字段权限再从 SQL 补读。
    if(!Object.prototype.hasOwnProperty.call(row,name))throw new Error('字段 '+name+' 不存在或无权读取，请检查模板');
    var value=computed&&Object.prototype.hasOwnProperty.call(computed,name)?computed[name]:row[name];
    values[source+'.'+name]=proposalPdfSourceValue(value);
  });return values;
}

// 默认说明与旧版逐字保持一致，作为编辑器“恢复默认”和未配置历史模板的共同来源。
function costNotes(pointOnly){
  return [
    '费用说明',
    '预计合作金额不含水电费；累计总成本含水电及服务费，买断设备款只计一次。',
    pointOnly?'本表为本点位合计；资料不全显示待完善，免费项目须填 0。':'总览汇总各点位；仅展示资料完整的方案合计，免费项目须填 0。',
    '年水费：现状非桶装水＝人数×2.4×现有设备数；桶装水＝单价×20×人数×现有设备数；合作后＝点位人数×2.4。',
    '年电费：现状开水机/电水壶＝人数×90×现有设备数；直饮机/桶装水＝人数×30×现有设备数；合作后＝点位人数×30。',
    '2.4、90、30 的单位为元/人/年；桶装水按20桶/人/年；合作后分摊单台、四舍五入到分再汇总。',
    '人数口径：现状按单台，合作后按点位；不计算节省率，不作节省承诺。'
  ];
}
function proposalPdfEffectiveCostNotes(block,pointOnly){
  var notes=block&&block.CostNotes;
  if(notes!==undefined)return {Visible:notes.Visible,Title:notes.Title,Text:notes.Text};
  var lines=costNotes(pointOnly);return {Visible:true,Title:lines[0],Text:lines.slice(1).join('\n')};
}
// Notes 是全板块统一协议。缺省才兼容旧费用说明，显式 [] 表示已删除；读取不能改写历史快照。
function proposalPdfEffectiveNotes(block){
  if(block.Notes!==undefined)return block.Notes;
  if(block.Key==='summaryCosts'||block.Key==='pointCosts'){
    var n=proposalPdfEffectiveCostNotes(block,block.Key==='pointCosts');
    return [{Id:'legacy_cost_notes',Visible:n.Visible,Title:n.Title,Text:n.Text,Position:'After'}];
  }
  return [];
}

// 纯声明式协议同时供管理接口与导出使用；所有字段均来自服务端白名单，不执行模板代码。
function createProposalPdfTemplateKit(sourceFields) {
  sourceFields=sourceFields||[];
  var catalog={
    overview:[['FanganMC','方案名称'],['CustomerName','客户'],['YujiHZSJ','预计合作时间'],['PointCount','安装点位'],['DeviceCount','拟配设备']],
    device:[['AnzhuangCS','安装场所'],['ShebeiMC','设备名称'],['ShebeiXH','设备型号'],['ShebeiSL','拟安装数量'],['DangqianYSFS','现有饮水方式'],['DangqianYSSBSL','现有设备'],['Renshu','人数（录入值）'],['ShebeiDJZL','租赁单价'],['ShebeiDJ','买断单价'],['GenghuanLXJG','滤芯服务']],
    requirements:[['ShuizhiYQ','水质'],['DashuiFS','打水方式'],['JiareFS','加热方式'],['ShuiwenYQ','水温'],['GaofengSDKSL','高峰时段开水量']],
    costs:[['complete','完成测算点位'],['quantity','设备数量（台）'],['purchase','一次性设备购置款'],['electricity','年用电费用'],['water','年用水费用'],['service','年服务 / 租赁费用'],['annual','年度使用成本'],['total','{Years} 年累计总成本'],['cooperation','{Years} 年预计合作金额']],
    attachments:[['XianchangZP','现场照片'],['AnzhuangXGT','安装效果图']]
  };
  // 每个板块同时保留原预设项和真实表单字段；主表板块不能引用含多条记录的点位值。
  function available(key){
    var custom=/^custom_(proposal|point)_[A-Za-z0-9_]{1,40}$/.exec(key);
    if(custom){var preset=custom[1]==='proposal'?catalog.overview:catalog.device.concat(catalog.requirements);return preset.map(function(f){return {Key:f[0],Label:f[1],Source:'builtin',Name:f[0]};}).concat(sourceFields.filter(function(f){return f.Source==='proposal'||custom[1]==='point';}));}
    var type=key==='summaryCosts'||key==='pointCosts'?'costs':key;
    var base=(catalog[type]||[]).filter(function(f){return key!=='pointCosts'||f[0]!=='complete';}).map(function(f){return {Key:f[0],Label:f[1],Source:'builtin',Name:f[0]};});
    if(['overview','summaryCosts','device','requirements','pointCosts'].indexOf(key)<0)return base;
    return base.concat(sourceFields.filter(function(f){return f.Source==='proposal'||['device','requirements','pointCosts'].indexOf(key)>=0;}));
  }
  // 返回全新默认对象，避免一次编辑污染另一次请求。
  function fields(key){return catalog[key].map(function(f){return {Key:f[0],Label:f[1],Visible:true,Span:f[0]==='FanganMC'?2:1,Empty:key==='requirements'?'':'未填写'};});}
  function block(key,title,source){return {Key:key,Title:title,Visible:true,Columns:2,BreakBefore:false,Fields:fields(source||key)};}
  function defaults(){
    var costs=block('summaryCosts','费用对比','costs');costs.Modes=['Current','Rental','Buyout'];
    var device=block('device','设备信息');device.Image=true;
    var pc=block('pointCosts','本点位费用测算','costs');pc.Fields.shift();pc.Modes=['Current','Rental','Buyout'];
    var attach=block('attachments','现场资料与安装效果');attach.ImagesPerPage=2;attach.BreakBefore=true;
    return {SchemaVersion:1,Page:{Brand:'新纪源 · 饮水需求方案',Title:'饮水需求方案',Color:'#e94b2c',FontSize:24,Margin:64,ShowPageNumber:true},Sections:[
      block('overview','方案概况'),costs,{Key:'points',Title:'安装点位与费用测算',Visible:true,BreakBefore:true,Blocks:[device,block('requirements','用水要求'),pc]},
      attach,{Key:'notes',Title:'补充说明',Visible:false,BreakBefore:false,Text:''}
    ]};
  }
  function check(ok,msg){if(!ok)throw new Error(msg);}
  function keys(o,allowed){check(o&&typeof o==='object'&&!Array.isArray(o),'配置必须为对象');Object.keys(o).forEach(function(k){check(allowed.indexOf(k)>=0,'未知配置项：'+k);});}
  function str(v,max){check(typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v),'文字配置无效或过长');}
  function bool(v){check(typeof v==='boolean','显示开关必须是布尔值');}
  function integer(v,min,max){check(typeof v==='number'&&Math.floor(v)===v&&v>=min&&v<=max,'尺寸或数量超出范围');}
  function list(v,min,max){check(Array.isArray(v)&&v.length>=min&&v.length<=max,'配置列表数量无效');}
  // 对完整树做严格验证，拒绝未知键、重复键及跨板块字段；缺字段不擅自恢复成可见。
  function validate(input){
    check(JSON.stringify(input).length<=48000,'模板超过大小限制');
    var d=JSON.parse(JSON.stringify(input));keys(d,['SchemaVersion','Page','Sections']);check(d.SchemaVersion===1,'不支持的模板结构版本');
    keys(d.Page,['Brand','Title','Color','FontSize','Margin','ShowPageNumber','Headers']);str(d.Page.Brand,32);str(d.Page.Title,32);
    // 新属性只在显式编辑时保存，不补写旧快照，避免改变历史版本哈希及草稿修订号。
    if(d.Page.Headers!==undefined){keys(d.Page.Headers,['overview','points','attachments','notes','warnings']);Object.keys(d.Page.Headers).forEach(function(k){str(d.Page.Headers[k],32);});}
    check(/^#[0-9a-fA-F]{6}$/.test(d.Page.Color),'主题色无效');integer(d.Page.FontSize,18,32);integer(d.Page.Margin,40,100);bool(d.Page.ShowPageNumber);
    var customCount=0;
    function validateFields(s){
      integer(s.Columns,1,3);list(s.Fields,0,120);var fieldSeen={},allowed=available(s.Key);
      s.Fields.forEach(function(f){keys(f,['Key','Label','Visible','Span','Empty']);check(allowed.some(function(c){return c.Key===f.Key;})&&!fieldSeen[f.Key],'未知、已删除或重复字段：'+f.Key);fieldSeen[f.Key]=true;str(f.Label,80);str(f.Empty,40);bool(f.Visible);integer(f.Span,1,2);});
    }
    function blocks(items,expected,scope){
      list(items,0,expected.length+20);var seen={};
      items.forEach(function(s){
        keys(s,['Key','Name','Title','Visible','Columns','BreakBefore','Fields','Modes','Image','ImagesPerPage','Blocks','Text','ItemOrder','PageTitle','CostNotes','Notes']);
        // 每块最多十段、全模板仍受总大小限制；拒绝同时提供旧新来源，避免静默丢弃编辑。
        if(s.Notes!==undefined){
          check(s.CostNotes===undefined,'请勿同时配置旧费用说明和说明内容');list(s.Notes,0,10);var noteSeen={};
          s.Notes.forEach(function(n){keys(n,['Id','Visible','Title','Text','Position']);check(typeof n.Id==='string'&&/^[A-Za-z0-9_]{1,48}$/.test(n.Id)&&!noteSeen[n.Id],'说明标识无效或重复');noteSeen[n.Id]=true;bool(n.Visible);str(n.Title,80);str(n.Text,6000);check(n.Position==='Before'||n.Position==='After','说明位置无效');});
        }
        // 费用说明只接受受限纯文字；显式空白/隐藏不恢复默认，也不能附带脚本或查询配置。
        if(s.CostNotes!==undefined){check(s.Key==='summaryCosts'||s.Key==='pointCosts','费用说明只适用于费用板块');keys(s.CostNotes,['Visible','Title','Text']);bool(s.CostNotes.Visible);str(s.CostNotes.Title,80);str(s.CostNotes.Text,6000);}
        var custom=/^custom_(proposal|point)_[A-Za-z0-9_]{1,40}$/.exec(s.Key);
        check((expected.indexOf(s.Key)>=0||custom&&custom[1]===scope)&&!seen[s.Key],'未知、跨层或重复板块');seen[s.Key]=true;str(s.Title,80);bool(s.Visible);bool(s.BreakBefore);
        // 自建块只能声明字段及静态文字，不开放 SQL、脚本、附件地址或新的嵌套查询。
        if(custom){
          check(++customCount<=20,'自建板块最多 20 个');keys(s,['Key','Name','Title','Visible','Columns','BreakBefore','Fields','Text','PageTitle','Notes']);str(s.Name,80);check(!!s.Name.trim(),'请填写板块名称');validateFields(s);
          if(s.Text!==undefined)str(s.Text,2000);if(s.PageTitle!==undefined){check(scope==='proposal','点位子板块沿用安装点位页文档标题');str(s.PageTitle,32);}return;
        }
        check(s.Name===undefined&&s.PageTitle===undefined,'预设板块不接受自建属性');
        if(s.Key==='points'){
          check(!s.Fields&&!s.Modes&&!s.Text,'点位板块配置无效');if(s.Columns!==undefined)integer(s.Columns,1,3);
          if(s.ItemOrder!==undefined){list(s.ItemOrder,3,3);var ordered={};s.ItemOrder.forEach(function(k){check(['image','device','requirements'].indexOf(k)>=0&&!ordered[k],'点位内容顺序无效');ordered[k]=true;});}
          blocks(s.Blocks,['device','requirements','pointCosts'],'point');return;
        }
        check(s.ItemOrder===undefined,'内容顺序只适用于点位组合');
        if(s.Key==='notes'){str(s.Text,2000);return;}
        validateFields(s);var type=s.Key==='summaryCosts'||s.Key==='pointCosts'?'costs':s.Key;
        if(type==='costs'){list(s.Modes,1,3);var modes={};s.Modes.forEach(function(m){check(['Current','Rental','Buyout'].indexOf(m)>=0&&!modes[m],'费用模式无效');modes[m]=true;});}
        if(s.Key==='device')bool(s.Image);
        if(s.Key==='attachments')integer(s.ImagesPerPage,1,2);
      });
    }
    blocks(d.Sections,['overview','summaryCosts','points','attachments','notes'],'proposal');check(d.Sections.some(function(s){return s.Visible&&s.Key!=='notes';}),'至少显示一个业务板块');return d;
  }
  return {defaults:defaults,validate:validate,catalog:catalog,available:available};
}

// 每类页面及其续页使用同一文档标题。旧 Page.Title 仅作为总览页兼容值。
function proposalPdfDocumentTitle(layout,key){
  var headers=layout.Page.Headers||{},fallback={overview:'方案总览与费用测算',points:'安装点位与费用测算',attachments:'现场资料与安装效果',notes:'补充说明',warnings:'资料完善提示'};
  if(Object.prototype.hasOwnProperty.call(headers,key))return headers[key];
  if(key==='overview'&&layout.Page.Title&&layout.Page.Title!=='饮水需求方案')return layout.Page.Title;
  return fallback[key]||'';
}

function proposalCostRows(plan,states,compact){var c=plan.CostFields;
  var valid = [states.Current === plan.PointCount && plan.PointCount > 0, states.Rental === plan.PointCount && plan.PointCount > 0, states.Buyout === plan.PointCount && plan.PointCount > 0];
  var rows = [
    ['设备数量（台）',number(c.DangqianYSSBSL)?c.DangqianYSSBSL:'待完善',number(c.HezuoHYSSBSL)?c.HezuoHYSSBSL:'待完善',number(c.HezuoHYSSBSLMD)?c.HezuoHYSSBSLMD:'待完善'],
    ['一次性设备购置款','无','无',valid[2]?money(c.ShebeiMDCBDT):'待完善'],
    ['年用电费用',valid[0]?money(c.DangqianYDCB):'待完善',valid[1]?money(c.HezuoHYDCB):'待完善',valid[2]?money(c.HezuoHYDCBMD):'待完善'],
    ['年用水费用',valid[0]?money(c.DangqianYSCB):'待完善',valid[1]?money(c.HezuoHYSCB):'待完善',valid[2]?money(c.HezuoHYSCBMD):'待完善'],
    ['年服务 / 租赁费用',valid[0]?money(c.DangqianFWCB):'待完善',valid[1]?money(c.HezuoHFWCB):'待完善',valid[2]?money(c.HezuoHFWCBMD):'待完善'],
    ['年度使用成本',valid[0]?money(plan.CurrentAnnualCost):'待完善',valid[1]?money(plan.RentalAnnualCost):'待完善',valid[2]?money(plan.BuyoutAnnualCost):'待完善'],
    [plan.Years+' 年累计总成本',valid[0]?money(plan.CurrentMultiYearCost):'待完善',valid[1]?money(plan.RentalMultiYearCost):'待完善',valid[2]?money(plan.BuyoutMultiYearCost):'待完善'],
    [plan.Years+' 年预计合作金额','无',valid[1]?money(c.YujihezuoJEZL):'待完善',valid[2]?money(c.YujihezuoJEMD):'待完善']
  ];
  if(!compact) rows.unshift(['完成测算点位',states.Current+'/'+plan.PointCount,states.Rental+'/'+plan.PointCount,states.Buyout+'/'+plan.PointCount]);
return rows;}
// 复用原有图片授权、金额及 PDF 封装，仅将声明式布局转换为页面元素。
function renderConfiguredProposal(layout,plan,customer,states,cards,attachments){
  var pages=[],p=null,y=200,m=layout.Page.Margin,w=PAGE_WIDTH-2*m,size=layout.Page.FontSize,kind='overview',customPageTitle='';
  function newPage(title){
    if(pages.length>=MAX_PAGES)throw new Error('导出页数超过限制，请减少内容');
    p={Elements:[],Images:[],Title:title};pages.push(p);y=200;
    rect(p.Elements,0,0,PAGE_WIDTH,16,layout.Page.Color);
    label(p.Elements,layout.Page.Brand,m,48,30,layout.Page.Color,true);
    var documentTitle=kind==='custom'?customPageTitle:proposalPdfDocumentTitle(layout,kind);
    if(text(documentTitle))label(p.Elements,documentTitle,m,98,28,'#172033',true);
    rect(p.Elements,m,160,w,2,'#e4e7ec');
  }
  function ensure(h,title){if(!p||y+h>1615)newPage(title||'内容续页');}
  // 按真实换行逐行分页，任意长文本不会越过页脚或被截断。
  function write(value,font,bold,color){
    if(!text(value))return;
    var lines=wrapped(value,w,font),step=font*1.45;
    for(var i=0;i<lines.length;i++){ensure(step,'内容续页');label(p.Elements,lines[i],m,y,font,color||'#243247',bold);y+=step;}y+=10;
  }
  function heading(s){if(s.BreakBefore||!p)newPage(s.Title);if(text(s.Title)){ensure(65,s.Title);write(s.Title,28,true);}}
  function notesFor(s,position){return proposalPdfEffectiveNotes(s).filter(function(n){return n.Visible&&n.Position===position&&(text(n.Title)||text(n.Text));});}
  // 所有板块共用说明排版，位置分组后保持数组顺序；超长正文逐行续排，空白不产生占位。
  function drawNotes(s,position){
    notesFor(s,position).forEach(function(n){
      var paragraphs=n.Text.split(/\r\n|\r|\n/).filter(function(t){return !!text(t);});
      var titleHeight=text(n.Title)?wrapped(n.Title,w,26).length*26*1.45+10:0;
      if(paragraphs.length)ensure(titleHeight+Math.min(1000,wrapped(paragraphs[0],w,22).length*22*1.45)+20,s.Title+'（续）');
      write(n.Title,26,true,'#667085');paragraphs.forEach(function(t){write(t,22,false,'#667085');});
    });
  }
  function value(f,row){
    if(/^(proposal|point)\./.test(f.Key)){var source=row.PdfFields||{};return Object.prototype.hasOwnProperty.call(source,f.Key)&&source[f.Key]!==''?source[f.Key]:f.Empty;}
    var v=row[f.Key];if(v===null||v===undefined||text(v)==='')return f.Empty;
    if(['ShebeiDJ','ShebeiDJZL','GenghuanLXJG'].indexOf(f.Key)>=0)return money(v)+(f.Key==='ShebeiDJ'?' 元/台':' 元/台/年');
    if(['ShebeiSL','DangqianYSSBSL','DeviceCount'].indexOf(f.Key)>=0)return text(v)+' 台';
    if(f.Key==='PointCount')return text(v)+' 个';if(f.Key==='Renshu')return text(v)+' 人';
    if(f.Key==='GaofengSDKSL')return text(v)+' L';if(f.Key==='YujiHZSJ')return text(v).substring(0,10);return text(v);
  }
  function drawFields(s,row,sourceOnly){
    var fields=s.Fields.filter(function(f){return f.Visible&&(!sourceOnly||/^(proposal|point)\./.test(f.Key))&&value(f,row)!=='';}),i=0;
    while(i<fields.length){
      var f=fields[i++],pair=[f],columns=s.Columns||1;
      while(f.Span!==2&&pair.length<columns&&i<fields.length&&fields[i].Span!==2)pair.push(fields[i++]);
      var cw=f.Span===2?w:(w-32*(columns-1))/columns,lines=pair.map(function(a){return wrapped(a.Label+'：'+value(a,row),cw,size);});
      var height=Math.max.apply(null,lines.map(function(l){return l.length;}))*size*1.45+14;
      if(height>1300){pair.forEach(function(a){write(a.Label+'：'+value(a,row),size,false);});continue;}
      ensure(height,s.Title+'（续）');
      lines.forEach(function(ls,col){for(var j=0;j<ls.length;j++)label(p.Elements,ls[j],m+col*(cw+32),y+j*size*1.45,size);});y+=height;
    }
  }
  // 点位组合按槽位分配列宽，图、信息、需求独立换行。每段取最高列，续页保持列宽和所属页标题。
  // 只合并相邻的图文块，费用被用户移动到中间时仍遵守板块顺序；子块强制分页也不会失效。
  function pointRow(group,blocks,card,pointTitle){
    var byKey={};blocks.forEach(function(b){byKey[b.Key]=b;});
    var order=group.ItemOrder||['image'].concat(blocks.map(function(b){return b.Key;}));
    var slots=[];
    order.forEach(function(key){
      var b=key==='image'?byKey.device:byKey[key];if(!b)return;
      if(key==='image'){if(b.Image)slots.push({Key:key,Block:b});return;}
      var visible=b.Fields.filter(function(f){return f.Visible&&value(f,card.Point)!=='';});
      if(visible.length||text(b.Title)||notesFor(b,'Before').length||notesFor(b,'After').length)slots.push({Key:key,Block:b,Fields:visible});
    });
    var columns=group.Columns===undefined?3:group.Columns;
    var breakSeen={};slots.forEach(function(s){s.Break=!!s.Block.BreakBefore&&!breakSeen[s.Block.Key];breakSeen[s.Block.Key]=true;});
    for(var start=0;start<slots.length;){
      var batch=[slots[start++]];
      while(start<slots.length&&batch.length<columns&&!slots[start].Break)batch.push(slots[start++]);
      if(batch[0].Break)newPage(group.Title);
      // 纵向内容区才应用子板块自身的字段列数；横向组合中每个槽位保持独立纵排。
      if(columns===1&&batch[0].Key!=='image'){if(text(batch[0].Block.Title))write(batch[0].Block.Title,26,true);drawNotes(batch[0].Block,'Before');drawFields(batch[0].Block,card.Point);drawNotes(batch[0].Block,'After');continue;}
      var gap=24,totalWeight=0;
      batch.forEach(function(s){s.Weight=batch.length===3?(s.Key==='image'?0.85:s.Key==='device'?1.2:0.95):1;totalWeight+=s.Weight;});
      var offset=0;
      batch.forEach(function(s){
        s.Width=(w-gap*(batch.length-1))*s.Weight/totalWeight;s.X=m+offset;offset+=s.Width+gap;s.Lines=[];s.Cursor=0;s.ImageDone=s.Key!=='image';
        function lines(v,font,bold,color){if(text(v))wrapped(v,s.Width,font).forEach(function(t){s.Lines.push({Text:t,Font:font,Bold:bold,Color:color||'#243247',Height:font*1.45});});}
        function columnNotes(position){notesFor(s.Block,position).forEach(function(n){
          lines(n.Title,26,true,'#667085');var lastTitle=s.Lines.length-1;
          n.Text.split(/\r\n|\r|\n/).forEach(function(t){lines(t,22,false,'#667085');});
          // 列内说明也避免标题孤立在页尾；其它列可继续消耗当前页，下一页再从标题续排。
          if(text(n.Title)&&lastTitle>=0&&s.Lines.length>lastTitle+1)s.Lines[lastTitle].KeepNext=true;
        });}
        if(s.Key!=='image'){lines(s.Block.Title,26,true);columnNotes('Before');s.Fields.forEach(function(f){lines(f.Label+'：'+value(f,card.Point),size,false);});columnNotes('After');}
      });
      var natural=Math.max.apply(null,batch.map(function(s){return s.Key==='image'?328:s.Lines.reduce(function(n,l){return n+l.Height;},0);}));
      // 中等卡片整体移到下一页，超长卡片逐行分段；不能留下孤立点位名或截掉长字段。
      var minimum=Math.min(natural,Math.max(328,size*1.45*3));
      if(y+minimum>1615){newPage(group.Title);write(pointTitle+'（续）',28,true);}
      var remaining=true;
      while(remaining){
        var top=y,maxHeight=0,available=1615-y;
        batch.forEach(function(s){
          var used=0;
          if(!s.ImageDone&&available>=328){placeImage(p,card.Image,s.X,top,s.Width,300,'设备图片待补充');label(p.Elements,'设备商品图',s.X,top+300,18,'#667085');used=328;s.ImageDone=true;}
          while(s.Cursor<s.Lines.length&&used+s.Lines[s.Cursor].Height<=available){
            var next=s.Lines[s.Cursor];if(next.KeepNext&&used+next.Height+s.Lines[s.Cursor+1].Height>available)break;
            var line=s.Lines[s.Cursor++];label(p.Elements,line.Text,s.X,top+used,line.Font,line.Color,line.Bold);used+=line.Height;
          }
          maxHeight=Math.max(maxHeight,used);
        });
        y=top+maxHeight;remaining=batch.some(function(s){return !s.ImageDone||s.Cursor<s.Lines.length;});
        if(remaining){newPage(group.Title);write(pointTitle+'（续）',28,true);}else y+=20;
      }
    }
  }
  function costs(s,data,status,compact,fieldRow){
    var rows=proposalCostRows(data,status,compact),keys=['quantity','purchase','electricity','water','service','annual','total','cooperation'];if(!compact)keys.unshift('complete');
    var lookup={};for(var i=0;i<keys.length;i++)lookup[keys[i]]=rows[i];
    var modes=s.Modes,modeIndex={Current:1,Rental:2,Buyout:3},names={Current:'现状（测算）',Rental:'租赁方案',Buyout:'买断方案'},titleWidth=w*0.36,colWidth=(w-titleWidth)/modes.length;
    function header(){ensure(60,s.Title+'（续）');rect(p.Elements,m,y,w,54,'#243247');label(p.Elements,'费用项目 / 人民币元',m+10,y+14,22,'#ffffff',true);modes.forEach(function(mode,j){label(p.Elements,names[mode],m+titleWidth+j*colWidth+10,y+14,22,'#ffffff',true);});y+=54;}
    if(s.Fields.some(function(f){return f.Visible&&lookup[f.Key];}))header();
    s.Fields.filter(function(f){return f.Visible&&lookup[f.Key];}).forEach(function(f,index){
      var title=f.Label.replace(/\{Years\}/g,String(data.Years)),ls=wrapped(title,titleWidth-20,22),rh=Math.max(56,ls.length*32+16);
      if(y+rh>1615){newPage(s.Title+'（续）');header();}
      var highlight=f.Key==='total';rect(p.Elements,m,y,w,rh,highlight?'#fff0eb':index%2?'#ffffff':'#f5f7fa');
      ls.forEach(function(t,j){label(p.Elements,t,m+10,y+12+j*32,22,'#243247',highlight);});
      modes.forEach(function(mode,j){label(p.Elements,lookup[f.Key][modeIndex[mode]],m+titleWidth+j*colWidth+10,y+14,22,'#243247',highlight);});y+=rh;
    });y+=20;
    drawFields(s,fieldRow||data,true);
  }
  function pointBlocks(group){
    cards.forEach(function(card,index){
      if(group.BreakBefore||!p)newPage(group.Title);
      var title='点位 '+(index+1)+' · '+(text(card.Point.AnzhuangCS)||'场所待填写');
      ensure(440,group.Title);write(title,28,true);if(text(group.Title)&&group.Title!==proposalPdfDocumentTitle(layout,'points'))write(group.Title,28,true);
      drawNotes(group,'Before');
      var blocks=group.Blocks.filter(function(b){return b.Visible;});
      for(var i=0;i<blocks.length;){var b=blocks[i++];
        if(b.Key==='device'||b.Key==='requirements'){
          var batch=[b];while(i<blocks.length&&['device','requirements'].indexOf(blocks[i].Key)>=0&&!blocks[i].BreakBefore)batch.push(blocks[i++]);
          pointRow(group,batch,card,title);
        }else if(b.Key==='pointCosts'){heading(b);drawNotes(b,'Before');var cs=completePoint(card.Point);costs(b,pointCostPlan(card.Point,plan.Years),{Current:cs.Current?1:0,Rental:cs.Rental?1:0,Buyout:cs.Buyout?1:0},true,card.Point);drawNotes(b,'After');}
        else{heading(b);drawNotes(b,'Before');drawFields(b,card.Point);if(b.Text)write(b.Text,size,false);drawNotes(b,'After');}
      }
      drawNotes(group,'After');
    });
  }
  layout.Sections.filter(function(s){return s.Visible;}).forEach(function(s){
    if(/^custom_proposal_/.test(s.Key)){
      // 同页追加时继承当前页标题；显式分页的自建块可独立设置文档标题，续页保持一致。
      if(s.BreakBefore||!p){kind='custom';customPageTitle=s.PageTitle!==undefined?s.PageTitle:(text(s.Title)||proposalPdfDocumentTitle(layout,'overview'));}
      heading(s);drawNotes(s,'Before');var row=plain(plan);row.CustomerName=customer;drawFields(s,row);if(s.Text)write(s.Text,size,false);drawNotes(s,'After');return;
    }
    var nextKind=s.Key==='summaryCosts'?'overview':s.Key;
    if(nextKind!==kind)p=null;kind=nextKind;
    if(s.Key==='points'){pointBlocks(s);return;}
    if(s.Key==='attachments'){
      var enabled={};s.Fields.forEach(function(f){if(f.Visible)enabled[f.Key]=f.Label;});var selected=attachments.filter(function(a){return enabled[a.Key];});
      drawNotes(s,'Before');
      selected.forEach(function(a,i){
        if(!p||i>0&&i%s.ImagesPerPage===0)newPage(s.Title);
        var caption=a.PointTitle+' · '+enabled[a.Key],height=s.ImagesPerPage===1?1120:560;
        // 说明后的首张图优先接排；附图标题和图片整体预留，不能标题在上一页而图片在下一页。
        ensure(wrapped(caption,w,26).length*26*1.45+height+45,s.Title);
        write(caption,26,true);placeImage(p,a.Image,m,y,w,height,'图片暂不可用');y+=height+35;
      });drawNotes(s,'After');return;
    }
    heading(s);
    drawNotes(s,'Before');
    if(s.Key==='overview'){var data=plain(plan);data.CustomerName=customer;drawFields(s,data);}
    if(s.Key==='summaryCosts')costs(s,plan,states,false);
    if(s.Key==='notes'&&s.Text)write(s.Text,size,false);
    drawNotes(s,'After');
  });
  if(!pages.length)newPage(layout.Page.Title);
  return pages;
}

var activeLayout=null;
function success(data) { timings.TotalMs=Date.now()-started; return {Code:1,Msg:data.WarningCount?'PDF 已生成，请查看资料完善提示':'PDF 生成成功',Data:data,DataAppend:timings}; }
function fail(message) { return { Code: 0, Msg: message }; }
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function text(value) {
  if (value === null || typeof value === 'undefined') return '';
  if (typeof value === 'string' && /^[\[{]/.test(value.trim())) {
    try { return text(JSON.parse(value)); } catch (ignore) { /* 普通文字继续显示。 */ }
  }
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join('、');
  if (typeof value === 'object') return text(value.Label || value.Name || value.Value || value.Key || '');
  return String(value).replace(/<[^>]*>/g, ' ').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function number(value, integer) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return false;
  var n = Number(value);
  return isFinite(n) && n >= 0 && n < 100000000000 && (!integer || (n > 0 && Math.floor(n) === n));
}
function money(value) {
  if (!number(value)) return '待完善';
  return Number(value).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function warn(value) { if (warnings.indexOf(value) < 0) warnings.push(value); }
function wrapped(value, width, size) {
  var s = text(value) || '未填写', out = [], line = '', units = 0, max = width / size * 1.8;
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i), u = c.charCodeAt(0) > 255 ? 2 : 1;
    if (line && units + u > max) { out.push(line); line = ''; units = 0; }
    line += c; units += u;
  }
  if (line) out.push(line);
  return out;
}
function rect(e, x, y, w, h, color) { e.push({ Type: 'rectangle', X:x, Y:y, Width:w, Height:h, FillColor:color }); }
function label(e, value, x, y, size, color, bold) {
  e.push({ Type:'text', X:x, Y:y, Text:text(value), FontSize:size || 26, Color:color || '#243247', FontStyle:bold ? 'bold' : 'normal', VerticalAlign:'top' });
}
function paragraph(e, value, x, y, width, size, color, bold) {
  var lines = wrapped(value, width, size), step = size * 1.45;
  for (var i = 0; i < lines.length; i++) label(e, lines[i], x, y + i * step, size, color, bold);
  return lines.length * step;
}
function page(title) {
  var p = { Elements:[], Images:[], Title:title };
  rect(p.Elements, 0, 0, PAGE_WIDTH, 16, activeLayout?activeLayout.Page.Color:'#e94b2c');
  label(p.Elements, activeLayout?activeLayout.Page.Brand:'新纪源 · 饮水需求方案', 64, 48, 30, activeLayout?activeLayout.Page.Color:'#e94b2c', true);
  var kind=title.indexOf('资料完善')>=0?'warnings':title.indexOf('现场资料')>=0?'attachments':title.indexOf('点位')>=0?'points':'overview';
  var documentTitle=activeLayout?proposalPdfDocumentTitle(activeLayout,kind):title;
  if(text(documentTitle))label(p.Elements, documentTitle, 64, 98, 28, '#172033', true);
  rect(p.Elements, 64, 160, 1112, 2, '#e4e7ec');
  return p;
}
function arrayOf(result, message) {
  if (!result || Number(result.Code) !== 1) throw new Error((result && result.Msg) || message);
  return plain(result.Data || []);
}
function uploads(raw, isPrivate) {
  if (!raw) return [];
  if (typeof raw === 'string' && /^[\[{]/.test(raw.trim())) {
    try { raw = JSON.parse(raw); } catch (ignore) { return []; }
  }
  var list = Array.isArray(raw) ? raw : [raw], out = [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i], path = typeof item === 'string' ? item : item &&
      (item.Path || item.path || item.FilePathName || item.filePathName || item.FilePath || item.filePath || item.FullPath || item.fullPath || item.Url || item.url || item.FileUrl || item.fileUrl || item.Src || item.src);
    if (!path || (item && typeof item === 'object' && item.State !== undefined && Number(item.State) !== 1)) continue;
    var limit = isPrivate || (item && typeof item === 'object' && (item.Limit === true || Number(item.Limit) === 1));
    out.push({ Path:String(path), Private:!!limit, Size:Number(item && item.Size || 0) });
  }
  return out;
}
function assetUrl(entry) {
  var path = entry.Path, root = String(V8.SysConfig && V8.SysConfig.FileServer || '').replace(/\/+$/, '');
  // 业务字段不能提供任意下载地址；绝对地址只接受当前 FileServer 下的对象。
  if (/^https?:\/\//i.test(path)) {
    if (path.indexOf(root + '/') !== 0 || !root) return '';
    path = path.substring(root.length);
  }
  var decoded = path;
  try { for (var d = 0; d < 2; d++) decoded = decodeURIComponent(decoded); } catch (ignore) { return ''; }
  if (/[:\\?#\x00-\x1f]/.test(decoded) || decoded.indexOf('..') >= 0 || /^\/\//.test(decoded)) return '';
  if (entry.Private) {
    // 私有桶签发失败即缺图，不回退到公开 CDN。文件来自已经授权的记录与字段。
    var signed = V8.Method.GetPrivateFileUrl({ OsClient:V8.OsClient, FilePathName:path, Limit:true });
    var data = signed && (signed.Data || signed);
    var url = typeof data === 'string' ? data : data && (data.Url || data.FileUrl || data.RealPath);
    return /^https:\/\//i.test(String(url || '')) ? String(url) : '';
  }
  if (!/^https:\/\//i.test(root)) return '';
  return root + '/' + decoded.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
}
function imageFor(raw, privateField) {
  var entries = uploads(raw, privateField);
  // 图片逐个下载无法合并 HTTP 请求；最多试前三张，每张 8 秒，整次下载预算 60 秒，同图缓存。
  for (var i = 0; i < Math.min(entries.length, 3); i++) {
    var entry = entries[i], key = (entry.Private ? 'private:' : 'public:') + entry.Path;
    if (imageCache[key] !== undefined) { if (imageCache[key]) return imageCache[key]; continue; }
    imageCache[key] = null;
    if (entry.Size > 8 * 1024 * 1024 || Date.now() - imageStarted > 60000) continue;
    try {
      var url = assetUrl(entry);
      if (!url) continue;
      var response = V8.Http.GetResponse({ Url:url, Timeout:8 });
      var size = response && response.RawBytes && Number(response.RawBytes.Length || response.RawBytes.length || 0);
      if (Number(response && response.StatusCode) !== 200 || !size || size > 8 * 1024 * 1024) continue;
      var image = V8.Image.Resize({ FileByteBase64:System.Convert.ToBase64String(response.RawBytes), Width:1000, Height:1000,
        Fit:'contain', OutputFormat:'jpeg', Quality:88, BackgroundColor:'#ffffff' });
      if (!image || Number(image.Code) !== 1 || !image.Data || !image.Data.FileByteBase64) continue;
      imageCache[key] = { Base64:image.Data.FileByteBase64, Width:Number(image.Data.Width), Height:Number(image.Data.Height) };
      return imageCache[key];
    } catch (ignore) { /* 当前照片失败允许尝试同字段下一张，最终缺图必须显式提示。 */ }
  }
  return null;
}
function placeImage(p, img, x, y, w, h, missing) {
  // 图片按比例居中，剩余区域沿用页面背景，不绘制灰色占位底板。
  if (!img) { paragraph(p.Elements, missing, x + 20, y + h / 2 - 20, w - 40, 23, '#667085'); return; }
  var scale = Math.min(w / img.Width, h / img.Height), iw = img.Width * scale, ih = img.Height * scale;
  p.Images.push({ FileByteBase64:img.Base64, X:x + (w-iw)/2, Y:y + (h-ih)/2, Width:iw, Height:ih, Fit:'contain', ZIndex:10 });
}
function completePoint(point) {
  var base = number(point.Renshu, true) && number(point.ShebeiSL, true) && !!text(point.ShebeiXH);
  var method = text(point.DangqianYSFS), known = /开水机|直饮机|电水壶|桶装水/.test(method);
  return {
    Current:number(point.Renshu, true) && number(point.DangqianYSSBSL, true) && known &&
      (method.indexOf('桶装水') < 0 || number(point.TongzhuangSDJ)),
    Rental:base && number(point.ShebeiDJZL),
    Buyout:base && number(point.ShebeiDJ) && number(point.GenghuanLXJG)
  };
}
// 总览保留完成点位统计；单点隐藏该统计，金额单位和完整性规则保持一致。
function drawCostTable(p, plan, states, y, compact) {
  var e = p.Elements, c = plan.CostFields, headerHeight = compact ? 56 : 62, rowHeight = compact ? 56 : 64;
  var names = ['费用项目 / 人民币元','现状（测算）','租赁方案','买断方案'], xs = [64,396,656,916];
  rect(e,64,y,1112,headerHeight,'#243247');
  for (var h=0;h<4;h++) label(e,names[h],xs[h]+16,y+16,25,'#ffffff',true);
  y += headerHeight;
  var valid = [states.Current === plan.PointCount && plan.PointCount > 0, states.Rental === plan.PointCount && plan.PointCount > 0, states.Buyout === plan.PointCount && plan.PointCount > 0];
  var rows = [
    ['设备数量（台）',number(c.DangqianYSSBSL)?c.DangqianYSSBSL:'待完善',number(c.HezuoHYSSBSL)?c.HezuoHYSSBSL:'待完善',number(c.HezuoHYSSBSLMD)?c.HezuoHYSSBSLMD:'待完善'],
    ['一次性设备购置款','无','无',valid[2]?money(c.ShebeiMDCBDT):'待完善'],
    ['年用电费用',valid[0]?money(c.DangqianYDCB):'待完善',valid[1]?money(c.HezuoHYDCB):'待完善',valid[2]?money(c.HezuoHYDCBMD):'待完善'],
    ['年用水费用',valid[0]?money(c.DangqianYSCB):'待完善',valid[1]?money(c.HezuoHYSCB):'待完善',valid[2]?money(c.HezuoHYSCBMD):'待完善'],
    ['年服务 / 租赁费用',valid[0]?money(c.DangqianFWCB):'待完善',valid[1]?money(c.HezuoHFWCB):'待完善',valid[2]?money(c.HezuoHFWCBMD):'待完善'],
    ['年度使用成本',valid[0]?money(plan.CurrentAnnualCost):'待完善',valid[1]?money(plan.RentalAnnualCost):'待完善',valid[2]?money(plan.BuyoutAnnualCost):'待完善'],
    [plan.Years+' 年累计总成本',valid[0]?money(plan.CurrentMultiYearCost):'待完善',valid[1]?money(plan.RentalMultiYearCost):'待完善',valid[2]?money(plan.BuyoutMultiYearCost):'待完善'],
    [plan.Years+' 年预计合作金额','无',valid[1]?money(c.YujihezuoJEZL):'待完善',valid[2]?money(c.YujihezuoJEMD):'待完善']
  ];
  if(!compact) rows.unshift(['完成测算点位',states.Current+'/'+plan.PointCount,states.Rental+'/'+plan.PointCount,states.Buyout+'/'+plan.PointCount]);
  for(var r=0;r<rows.length;r++) {
    var highlight=rows[r][0]===plan.Years+' 年累计总成本';
    rect(e,64,y,1112,rowHeight,highlight?'#fff0eb':r%2?'#ffffff':'#f5f7fa');
    for(var col=0;col<4;col++) label(e,rows[r][col],xs[col]+16,y+(compact?16:20),24,highlight?'#c43d23':'#243247',highlight);
    y += rowHeight;
  }
  return y;
}
// 未配置模板的旧版排版继续使用共享默认说明，配置版按 CostNotes 显式覆盖。
// 绘制可换行说明，返回末行之后的位置供分页边界检查。
function drawCostNotes(p, y, pointOnly) {
  var notes = costNotes(pointOnly), e = p.Elements;
  for(var n=0;n<notes.length;n++) y += paragraph(e,notes[n],64,y,1112,n===0?28:22,n===0?'#172033':'#667085',n===0)+8;
  return y;
}
function summaryPage(plan, customer, states) {
  var p = page('方案总览与费用测算'), e = p.Elements, y = 200;
  y += paragraph(e, plan.FanganMC, 64, y, 1112, 36, '#172033', true) + 16;
  // 真正的等宽双列，长客户名换行后整行一起下移，不用会被 text() 折叠的空格排版。
  y += Math.max(paragraph(e,'客户：'+(customer||'未填写'),64,y,536,25),
    paragraph(e,'预计合作时间：'+(text(plan.YujiHZSJ).substring(0,10)||'待定'),640,y,536,25))+12;
  y += Math.max(paragraph(e,'安装点位：'+plan.PointCount+' 个',64,y,536,25),
    paragraph(e,'拟配设备：'+plan.DeviceCount+' 台',640,y,536,25))+28;
  y = drawCostTable(p,plan,states,y,false);
  y = drawCostNotes(p,y+32,false);
  if(y>1620) throw new Error('方案名称或说明过长，请精简后导出');
  return p;
}
// Locations 已由比价引擎重算。这里只把单台金额换算为点位展示口径，年总额/累计额直接使用权威结果。
function pointCostPlan(point, years) {
  function round(value) { return Math.round((value+1e-9)*100)/100; }
  function total(value, qty) { return number(value)&&number(qty,true) ? round(Number(value)*Number(qty)) : null; }
  var c=plain(point), currentQty=point.DangqianYSSBSL, qty=point.ShebeiSL;
  c.DangqianYDCB=total(point.DangqianYDCB,currentQty);
  c.DangqianYSCB=total(point.DangqianYSCB,currentQty);
  c.HezuoHYDCB=total(point.HezuoHYDCB,qty);
  c.HezuoHYSCB=total(point.HezuoHYSCB,qty);
  c.HezuoHYDCBMD=total(point.HezuoHYDCBMD,qty);
  c.HezuoHYSCBMD=total(point.HezuoHYSCBMD,qty);
  c.ShebeiMDCBDT=total(point.ShebeiMDCBDT,qty);
  // 三种服务费已是点位合计，不能再次乘设备数；合作金额沿用现有口径，不含水电。
  c.YujihezuoJEZL=total(point.HezuoHFWCB,years);
  c.YujihezuoJEMD=number(c.ShebeiMDCBDT)&&number(point.HezuoHFWCBMD)
    ? round(c.ShebeiMDCBDT+Number(point.HezuoHFWCBMD)*years) : null;
  return {PointCount:1,Years:years,CostFields:c,
    CurrentAnnualCost:point.DangqianYSZCBAll,CurrentMultiYearCost:point.DuonianLJCB,
    RentalAnnualCost:point.HezuoHYSZCBAll,RentalMultiYearCost:point.DuonianLJCBAfter,
    BuyoutAnnualCost:point.HezuoHYSZCBAllMD,BuyoutMultiYearCost:point.DuonianLJCBMD};
}
// 每个点位独立开始一页；预估完整费用块的高度，长资料续页且保留点位名称。
function appendPointPages(pages, card, years) {
  if(card.Height>1420) throw new Error('第 '+(card.Index+1)+' 个点位内容过长，请精简后导出');
  var p=page('安装点位与费用测算');
  pages.push(p);
  drawCard(p,card,194);
  var y=194+card.Height+22, notes=costNotes(true), blockHeight=42+56*9+24;
  for(var n=0;n<notes.length;n++) {
    var size=n===0?28:22;
    blockHeight+=wrapped(notes[n],1112,size).length*size*1.45+8;
  }
  // 常规点位照片与测算同页；长名称/需求使用明确续页，不能压缩照片或截断费用行。
  if(y+blockHeight>1620) {
    p=page('点位 '+(card.Index+1)+' · 费用测算（续）');
    pages.push(p);
    y=200+paragraph(p.Elements,card.Title.join(''),64,200,1112,28,'#172033',true)+20;
  }
  label(p.Elements,'本点位费用测算',64,y,28,'#172033',true);
  var status=completePoint(card.Point),states={Current:status.Current?1:0,Rental:status.Rental?1:0,Buyout:status.Buyout?1:0};
  y=drawCostTable(p,pointCostPlan(card.Point,years),states,y+42,true);
  y=drawCostNotes(p,y+24,true);
  if(y>1620) throw new Error('第 '+(card.Index+1)+' 个点位名称过长，请精简后导出');
}
function pointCard(point, index, img) {
  var title = wrapped('点位 '+(index+1)+'  '+(text(point.AnzhuangCS)||'场所待填写'),1056,28);
  var details = [
    '设备名称：'+(text(point.ShebeiMC)||'待选型'),
    '设备型号：'+(text(point.ShebeiXH)||'待选型'),
    '拟安装数量：'+(number(point.ShebeiSL,true)?point.ShebeiSL+' 台':'待完善'),
    '现有饮水方式：'+(text(point.DangqianYSFS)||'待完善'),
    '现有设备：'+(number(point.DangqianYSSBSL,true)?point.DangqianYSSBSL+' 台':'待完善'),
    '人数（录入值）：'+(number(point.Renshu,true)?point.Renshu+' 人':'待完善'),
    '租赁：'+money(point.ShebeiDJZL)+' 元/台/年',
    '买断：'+money(point.ShebeiDJ)+' 元/台',
    '滤芯服务：'+money(point.GenghuanLXJG)+' 元/台/年'
  ];
  var lines=[];
  for(var d=0;d<details.length;d++) lines=lines.concat(wrapped(details[d],414,24));
  var needs=[], fields=[['ShuizhiYQ','水质'],['DashuiFS','打水方式'],['JiareFS','加热方式'],['ShuiwenYQ','水温'],['GaofengSDKSL','高峰时段开水量']];
  for(var f=0;f<fields.length;f++) if(text(point[fields[f][0]])) needs.push(fields[f][1]+'：'+text(point[fields[f][0]])+(fields[f][0]==='GaofengSDKSL'?' L':''));
  // 图、设备介绍、需求三列顶端对齐；每项独立换行，卡片高度取三列最大值。
  var needLines=[];
  for(var n=0;n<needs.length;n++) needLines=needLines.concat(wrapped(needs[n],280,24));
  var height=44+title.length*40+Math.max(340,lines.length*34,needLines.length*34)+28, needsBelow=height>1420;
  // 极长的历史需求仍须完整保留；右列超过整页时改为图文下方逐项纵排，费用照常续页。
  if(needsBelow) {
    needLines=[];
    for(var b=0;b<needs.length;b++) needLines=needLines.concat(wrapped(needs[b],1056,24));
    height=44+title.length*40+Math.max(340,lines.length*34)+24+needLines.length*34+28;
  }
  return { Point:point, Index:index, Image:img, Title:title, Lines:lines, Needs:needLines,
    NeedsBelow:needsBelow, Height:height };
}
function drawCard(p, card, y) {
  rect(p.Elements,64,y,1112,card.Height,'#f8fafc');
  rect(p.Elements,64,y,6,card.Height,'#e94b2c');
  var top=y+22;
  for(var t=0;t<card.Title.length;t++) label(p.Elements,card.Title[t],88,top+t*40,28,'#172033',true);
  top+=card.Title.length*40+20;
  placeImage(p,card.Image,88,top,308,308,'设备图片待补充');
  label(p.Elements,'设备商品图',88,top+316,20,'#667085');
  for(var l=0;l<card.Lines.length;l++) label(p.Elements,card.Lines[l],430,top+l*34,24);
  if(card.NeedsBelow) top+=Math.max(340,card.Lines.length*34)+24;
  for(var n=0;n<card.Needs.length;n++) label(p.Elements,card.Needs[n],card.NeedsBelow?88:872,top+n*34,24);
}
function renderPage(p, index, total) {
  if(!activeLayout||activeLayout.Page.ShowPageNumber)p.Elements.push({Type:'text',Text:(index+1)+' / '+total,X:PAGE_WIDTH/2,Y:1666,FontSize:20,Color:'#667085',Align:'center',VerticalAlign:'top'});
  // 老版本继续兼容；原子能力随 V8Engine 升级后自动启用，避免每页字体缓存累积。
  releaseFontCache();
  var created;
  try { created=V8.Image.Create({Width:PAGE_WIDTH,Height:PAGE_HEIGHT,BackgroundColor:'#ffffff',Elements:p.Elements,OutputFormat:'jpeg',Quality:92}); }
  finally { releaseFontCache(); }
  if(!created||Number(created.Code)!==1||!created.Data) throw new Error(created&&created.Msg||'PDF 页面绘制失败');
  if(!p.Images.length) return created.Data.FileByteBase64;
  var images=[{FileByteBase64:created.Data.FileByteBase64,Width:PAGE_WIDTH,Height:PAGE_HEIGHT,ZIndex:0}].concat(p.Images);
  var merged=V8.Image.Overlay({CanvasWidth:PAGE_WIDTH,CanvasHeight:PAGE_HEIGHT,BackgroundColor:'#ffffff',Images:images,OutputFormat:'jpeg',Quality:92});
  if(!merged||Number(merged.Code)!==1||!merged.Data) throw new Error(merged&&merged.Msg||'设备图片合成失败');
  return merged.Data.FileByteBase64;
}
function releaseFontCache() {
  if(timings.FontCacheRelease===false)return;
  try {
    var released=V8.Image.ReleaseFontCache();
    timings.FontCacheRelease=!!released&&Number(released.Code)===1;
  } catch(unavailable) { timings.FontCacheRelease=false; }
}
// 沿用案例册的 JPEG + ASCIIHexDecode PDF 封装，避免增加 C#、字体或客户端打印依赖。
function buildPdf(images) {
  var objects=[null,'<< /Type /Catalog /Pages 2 0 R >>'],kids=[];
  for(var k=0;k<images.length;k++) kids.push((5+k*3)+' 0 R');
  objects[2]='<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+images.length+' >>';
  for(var i=0;i<images.length;i++) {
    // 一次 CLR 批量转换，避免 Jint 对每个 JPEG 字节互操作、装箱并创建字符串数组。
    var stream=String(System.Convert.ToHexString(System.Convert.FromBase64String(images[i])))+'>',n=3+i*3,content='q 595 0 0 842 0 0 cm /Im0 Do Q\n';
    objects[n]='<< /Type /XObject /Subtype /Image /Width '+PAGE_WIDTH+' /Height '+PAGE_HEIGHT+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream';
    objects[n+1]='<< /Length '+content.length+' >>\nstream\n'+content+'endstream';
    objects[n+2]='<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 '+n+' 0 R >> >> /Contents '+(n+1)+' 0 R >>';
  }
  var pdf='%PDF-1.4\n',offsets=[0];
  for(var o=1;o<objects.length;o++){offsets[o]=pdf.length;pdf+=o+' 0 obj\n'+objects[o]+'\nendobj\n';}
  var xref=pdf.length;pdf+='xref\n0 '+objects.length+'\n0000000000 65535 f \n';
  for(var j=1;j<objects.length;j++) pdf+=('0000000000'+offsets[j]).slice(-10)+' 00000 n \n';
  return pdf+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
}

if(!V8.CurrentUser||!V8.CurrentUser.Id) return fail('请先登录后导出');
var id=String(V8.Param.ProposalId||'');
if(!/^(?:[0-9a-fA-F-]{36}|[0-9A-HJKMNP-TV-Z]{26})$/.test(id)) return fail('需求方案参数无效');
try {
  var compared=V8.ApiEngine.Run('xjy_compare_customer_proposals',{Ids:[id]});
  var plans=arrayOf(compared,'方案读取失败');
  if(plans.length!==1||String(plans[0].Id)!==id) return fail('方案不存在或无权查看');
  var plan=plans[0],points=plan.Locations||[];
  // 普通导出只取已发布版本；草稿预览仍由模板接口重新验证管理员，不能靠前端开关绕过。
  var templateResult=V8.ApiEngine.Run('xjy_proposal_pdf_template',{Action:'Resolve',VersionId:String(V8.Param.PreviewVersionId||'')},V8.DbTrans);
  if(!templateResult||Number(templateResult.Code)!==1||!templateResult.Data)throw new Error(templateResult&&templateResult.Msg||'PDF 模板读取失败');
  var templateMeta=plain(templateResult.Data),templateKit=createProposalPdfTemplateKit(loadProposalPdfFieldCatalog());
  activeLayout=templateKit.validate(templateMeta.Layout);
  var neededFields=proposalPdfRequiredFields(activeLayout),mainValues={};
  if(neededFields.proposal.length){
    // 比价入口已确认本记录的数据范围；详情投影保留字段权限，避免列表列裁剪吞掉新增字段。
    var sourceResult=V8.FormEngine.GetFormData('diy_kehufaxx',{
      _SysMenuId:'d242a6ec-6773-4307-9ffd-3f4ce47736fa',Id:id,_SelectFields:['Id'].concat(neededFields.proposal)
    });
    if(!sourceResult||Number(sourceResult.Code)!==1||!sourceResult.Data||String(sourceResult.Data.Id)!==id)throw new Error('需求方案不存在或无权读取所选字段');
    mainValues=proposalPdfProjectFields(plain(sourceResult.Data),neededFields.proposal,'proposal',plan.CostFields);
  }
  plan.PdfFields=mainValues;
  var useConfigured=JSON.stringify(activeLayout)!==JSON.stringify(templateKit.defaults());
  var pointSection=activeLayout.Sections.filter(function(s){return s.Key==='points';})[0];
  var deviceSection=pointSection.Blocks.filter(function(s){return s.Key==='device';})[0];
  var showDeviceImage=pointSection.Visible&&deviceSection.Visible&&deviceSection.Image;
  var attachmentSection=activeLayout.Sections.filter(function(s){return s.Key==='attachments';})[0];
  var enabledAttachments={};attachmentSection.Fields.forEach(function(f){if(attachmentSection.Visible&&f.Visible)enabledAttachments[f.Key]=true;});
  if(!points.length) return fail('请先保存至少一个安装点位');
  if(points.length>MAX_POINTS) return fail('单次最多导出 '+MAX_POINTS+' 个安装点位，请拆分方案');
  var extra=arrayOf(V8.FormEngine.GetTableData('diy_anzhuang_dw',{
    _Where:[['AnzhuangdianweiId','=',id],['IsDeleted','=',0]],_SelectFields:['Id','ShebeiXHID','ShebeiXH','XianchangZP','AnzhuangXGT'].concat(neededFields.point),_PageSize:MAX_POINTS+1
  }),'点位图片资料读取失败');
  if(extra.length!==points.length) return fail('点位资料已变化或部分点位无权读取，请刷新后导出');
  var extraById={},productIds=[];
  for(var a=0;a<extra.length;a++){extraById[String(extra[a].Id)]=extra[a];if(extra[a].ShebeiXHID&&productIds.indexOf(extra[a].ShebeiXHID)<0)productIds.push(extra[a].ShebeiXHID);}
  // 每个点位只使用已授权父记录下的投影；固定次数批量读，不逐字段/逐点位查库。
  points.forEach(function(point){var detail=extraById[String(point.Id)];if(!detail)throw new Error('点位资料已变化');var values=proposalPdfProjectFields(detail,neededFields.point,'point',point);point.PdfFields=plain(mainValues);Object.keys(values).forEach(function(key){point.PdfFields[key]=values[key];});});
  var products=productIds.length?arrayOf(V8.FormEngine.GetTableData('diy_shangpin',{
    _Where:[['Id','In',productIds],['IsDeleted','=',0]],_SelectFields:['Id','ShangpinBH','Tupian'],_PageSize:MAX_POINTS
  }),'设备资料读取失败'):[];
  var productById={};for(var q=0;q<products.length;q++)productById[String(products[q].Id)]=products[q];
  // 仅在方案与记录权限通过后读取三个已知上传字段的桶配置，避免配置改为私有后继续按公有下载。
  var configs=plain(V8.Db.FromSql('SELECT Id,Config FROM diy_field WHERE Id IN (@a,@b,@c) AND IsDeleted=0')
    .AddInParameter('@a','4ea63095-5405-4c7c-8959-2a332df869ac').AddInParameter('@b','01KWGBHM4NSMHEZDDG51Z4JE2H').AddInParameter('@c','01KWGBMZ39BQ2YGXMD4FNNE5FQ').ToArray());
  var privateFields={};
  for(var cf=0;cf<configs.length;cf++){var cfg=typeof configs[cf].Config==='string'?JSON.parse(configs[cf].Config):configs[cf].Config;
    privateFields[configs[cf].Id]=!cfg||!cfg.ImgUpload||cfg.ImgUpload.Limit!==false;}
  var customer='';
  if(plan.CustomerId){var cr=V8.FormEngine.GetFormData('diy_kehu',{Id:plan.CustomerId,_SelectFields:['Id','KehuMC']});if(cr&&Number(cr.Code)===1&&cr.Data)customer=text(cr.Data.KehuMC);else warn('客户名称未能读取');}
  // 每次先重新鉴权和读取权威数据；相同用户短期重试才复用完整 PDF。
  // 单个缓存有大小上限，固定键覆盖，资料/照片引用/私有配置变化立即失效。
  var cacheKey='Microi:'+V8.OsClient+':ProposalPdf:'+V8.CurrentUser.Id+':'+id, fingerprint='';
  try {
    fingerprint=String(V8.EncryptHelper.SHA256(JSON.stringify(['layout-template-white-images-7',templateMeta.VersionId,templateMeta.Hash,activeLayout,DateNow('yyyyMMdd'),plan,extra,products,privateFields,customer,warnings,V8.SysConfig.FileServer])));
    var cached=V8.Cache.Get(cacheKey), cachedPdf=cached?JSON.parse(String(cached)):null;
    if(cachedPdf&&cachedPdf.Fingerprint===fingerprint&&cachedPdf.Data&&cachedPdf.Data.FileByteBase64) {
      timings.CacheHit=true;timings.ReadMs=Date.now()-started;return success(cachedPdf.Data);
    }
  } catch(ignoreCacheRead) { /* Redis 不可用仍可正常导出，不能放宽上方权限检查。 */ }
  timings.ReadMs=Date.now()-started;imageStarted=Date.now();
  var states={Current:0,Rental:0,Buyout:0},cards=[],attachments=[];
  for(var pi=0;pi<points.length;pi++) {
    var point=points[pi],detail=extraById[String(point.Id)],name='点位 '+(pi+1)+'（'+(text(point.AnzhuangCS)||'未填场所')+'）';
    if(!detail||text(detail.ShebeiXH)!==text(point.ShebeiXH))return fail('设备选型已变化，请刷新后导出');
    var status=completePoint(point);for(var mode in status)if(status[mode])states[mode]++;
    if(!status.Current)warn(name+'：现状测算资料待完善');
    if(!status.Rental)warn(name+'：租赁报价或点位资料待完善');
    if(!status.Buyout)warn(name+'：买断报价、滤芯费用或点位资料待完善');
    var product=productById[String(detail.ShebeiXHID||'')],img=null;
    if(showDeviceImage&&product&&text(product.ShangpinBH)===text(point.ShebeiXH))img=imageFor(product.Tupian,privateFields['4ea63095-5405-4c7c-8959-2a332df869ac']!==false);
    if(showDeviceImage&&!img)warn(name+'：对应设备商品图未能读取，请补充图片或确认型号关联');
    cards.push(pointCard(point,pi,img));
    var attachmentFields=[['XianchangZP','现场照片','01KWGBHM4NSMHEZDDG51Z4JE2H'],['AnzhuangXGT','安装效果图','01KWGBMZ39BQ2YGXMD4FNNE5FQ']];
    for(var af=0;af<attachmentFields.length;af++) {
      if(!enabledAttachments[attachmentFields[af][0]])continue;
      var f=attachmentFields[af],entries=uploads(detail[f[0]],privateFields[f[2]]!==false);
      if(!entries.length)continue;
      if(entries.length>1)warn(name+'：'+f[1]+'仅展示首张可用图片');
      var attach=imageFor(detail[f[0]],privateFields[f[2]]!==false);
      attachments.push({Title:name+' · '+f[1],PointTitle:name,Key:f[0],Image:attach});
      if(!attach)warn(name+'：'+f[1]+'暂不可用');
    }
  }
  timings.ImageMs=Date.now()-imageStarted;
  var renderStarted=Date.now(),pages;
  if(useConfigured)pages=renderConfiguredProposal(activeLayout,plan,customer,states,cards,attachments);
  else {
  pages=[summaryPage(plan,customer,states)];
  for(var ci=0;ci<cards.length;ci++) appendPointPages(pages,cards[ci],plan.Years);
  for(var ai=0;ai<attachments.length;ai+=2){
    var ap=page('现场资料与安装效果');pages.push(ap);
    for(var aj=ai;aj<Math.min(ai+2,attachments.length);aj++){
      var ay=200+(aj-ai)*700;
      var ah=paragraph(ap.Elements,attachments[aj].Title,64,ay,1112,26,'#172033',true);
      if(ah>100)return fail('附件点位名称过长，请精简后导出');
      placeImage(ap,attachments[aj].Image,64,ay+ah+16,1112,560,'图片暂不可用');
    }
  }
  }
  if(warnings.length){
    var wp=page('资料完善提示');pages.push(wp);var wy=200;
    for(var wi=0;wi<warnings.length;wi++){
      var message=(wi+1)+'. '+warnings[wi],wh=wrapped(message,1112,25).length*37+20;
      if(wy+wh>1600){wp=page('资料完善提示（续）');pages.push(wp);wy=200;}
      wy+=paragraph(wp.Elements,message,64,wy,1112,25,'#7c4b26')+20;
    }
  }
  if(pages.length>MAX_PAGES)return fail('导出页数超过 '+MAX_PAGES+' 页，请减少附图或拆分方案');
  var pageImages=[];
  for(var pg=0;pg<pages.length;pg++)pageImages.push(renderPage(pages[pg],pg,pages.length));
  timings.RenderMs=Date.now()-renderStarted;
  var pdfStarted=Date.now(),pdf=buildPdf(pageImages);
  if(pdf.length>24*1024*1024)return fail('PDF 文件超过 24MB，请减少附图后重试');
  var fileData={
    FileName:(text(plan.FanganMC)||'需求方案').replace(/[\\/:*?"<>|]/g,'_').substring(0,80)+'_'+DateNow('yyyyMMdd')+'.pdf',
    ContentType:'application/pdf',FileByteBase64:V8.Base64.StringToBase64(pdf),Size:pdf.length,
    PageCount:pages.length,PointCount:points.length,WarningCount:warnings.length,Warnings:warnings
    ,TemplateVersionId:templateMeta.VersionId,TemplateVersion:templateMeta.Version,TemplateHash:templateMeta.Hash,Preview:!!templateMeta.Preview
  };
  timings.PdfMs=Date.now()-pdfStarted;
  if(fingerprint&&!warnings.length&&pdf.length<=2*1024*1024) {
    try { V8.Cache.Set(cacheKey,JSON.stringify({Fingerprint:fingerprint,Data:fileData}),90); }
    catch(ignoreCacheWrite) { /* 缓存失败不影响已生成的文件。 */ }
  }
  return success(fileData);
}catch(error){return fail('需求方案导出失败：'+text(error&&error.message||error));}
