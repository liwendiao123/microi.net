// 本示例只接受 Input 内业务参数；真实入口还须校验本业务的当前用户、角色与动作权限。
// 查询正文、表列和排序结构全部来自服务端常量，前端只选择有限 queryKey / sort 键。
var input = JSON.parse(JSON.stringify(V8.Param.Input || {}));
if (!input || typeof input !== 'object' || Array.isArray(input)) return { Code: 0, Msg: 'Input 必须为对象' };
var allowed = ['queryKey', 'status', 'sort'];
if (Object.keys(input).some(function (key) { return allowed.indexOf(key) < 0; })) return { Code: 0, Msg: '包含不支持的业务参数' };
if (!V8.CurrentUser || !V8.CurrentUser.Id) return { Code: 1001, Msg: '请先登录' };
if (input.queryKey !== 'my-orders') return { Code: 0, Msg: '查询类型无效' };
if (['Pending', 'Completed'].indexOf(input.status) < 0) return { Code: 0, Msg: '状态无效' };
var sorts = { 'created-desc': ' ORDER BY CreateTime DESC, Id DESC', 'amount-desc': ' ORDER BY Amount DESC, Id DESC' };
var sort = input.sort === undefined ? 'created-desc' : input.sort;
if (typeof sort !== 'string' || !Object.prototype.hasOwnProperty.call(sorts, sort)) return { Code: 0, Msg: '排序无效' };
// 当前用户归属条件不可由前端 userId / 租户 / SQL 片段覆盖。分页为此有界查询的固定上限。
var rows = V8.Db.FromSql('SELECT Id, Code, Amount, Status FROM Biz_Order WHERE IsDeleted = 0 AND UserId = @userId AND Status = @status' + sorts[sort] + ' LIMIT 20')
  .AddInParameter('@userId', V8.CurrentUser.Id)
  .AddInParameter('@status', input.status)
  .ToArray();
return { Code: 1, Data: rows };
