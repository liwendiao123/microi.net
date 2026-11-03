/*
 * V8 Event
 * TableKey: Diy_Dingdan
 * EventType: InFormV8
 * Version: v1.1.6
 * Function:
 * - 进入新增订单登记受控草稿，续签初始化保留已修改资料；初始化合同附件状态及安装位置摘要，按订单状态设置字段权限，历史续约月数保持隐藏，期限由合同和服务起止日期维护。
 */

if (V8.LoadMode === 'Design') return;

// 商品可先于合同落库，因此新增入口必须先取得服务端受控草稿；前端标记不能替代后端归属校验。
if (V8.FormMode === 'Add') {
  var orderDraftFieldStates = ['GuanlianSP', 'XuanzeGLSP', 'XuanzheDDMB'].map(function (fieldName) {
    var fieldModel = V8.Field && V8.Field[fieldName];
    return {
      Name: fieldName,
      Visible: fieldModel && typeof fieldModel.Visible !== 'undefined' ? fieldModel.Visible : true,
      Readonly: fieldModel && typeof fieldModel.Readonly !== 'undefined' ? fieldModel.Readonly : false
    };
  });
  V8.FieldSet('GuanlianSP', 'Visible', false);
  orderDraftFieldStates.forEach(function (fieldState) {
    V8.FieldSet(fieldState.Name, 'Readonly', true);
  });
  if (!V8.DataAppend || typeof V8.DataAppend !== 'object') V8.DataAppend = {};
  delete V8.DataAppend.OrderDraftId;

  var orderDraftResult;
  try {
    if (V8.Form && V8.Form.Id) {
      orderDraftResult = await V8.ApiEngine.Run('xjy-order-draft', {
        Action: 'Begin',
        DingdanID: V8.Form.Id,
        KehuID: V8.Form.KehuID || ''
      });
    }
  } catch (orderDraftError) {
    orderDraftResult = { Code: 0, Msg: '网络异常，未能登记订单草稿' };
  }
  var orderDraftStatus = orderDraftResult && orderDraftResult.Data && orderDraftResult.Data.Status;
  if (!orderDraftResult || orderDraftResult.Code !== 1 || (orderDraftStatus !== 'Active' && orderDraftStatus !== 'Committed')) {
    // 选择商品和选择方案同样会写明细，不能只隐藏子表而保留其它写入口。
    orderDraftFieldStates.forEach(function (fieldState) {
      V8.FieldSet(fieldState.Name, 'Visible', false);
    });
    V8.Tips('订单草稿初始化失败：' + (orderDraftResult && orderDraftResult.Msg ? orderDraftResult.Msg : '订单编号或返回状态无效') + '，请关闭后重新新增订单。', false);
    return;
  }
  if (orderDraftStatus === 'Active') V8.DataAppend.OrderDraftId = V8.Form.Id;
  if (V8.Form.XQDingdanID) {
    var inherited = await V8.ApiEngine.Run('xjy-order-renewal', {
      Action: 'Initialize', DingdanID: V8.Form.Id, SourceOrderId: V8.Form.XQDingdanID
    });
    if (!inherited || inherited.Code !== 1 || !inherited.Data) {
      V8.Tips((inherited && inherited.Msg) || '续签明细初始化失败，请关闭后重新新增', false);
      return;
    }
    // 初始化只执行一次；重开草稿时保留用户已经修改的价格、日期与资料。
    if (!inherited.Data.AlreadyInitialized) {
      Object.keys(inherited.Data.Defaults || {}).forEach(function(name) { V8.Form[name] = inherited.Data.Defaults[name]; });
    }
    if (inherited.Data.SkippedDevices && inherited.Data.SkippedDevices.length) {
      V8.Tips('已跳过' + inherited.Data.SkippedDevices.length + '台已退机、报废或停用设备，请核对本次续签范围', false);
    }
  }

  orderDraftFieldStates.forEach(function (fieldState) {
    V8.FieldSet(fieldState.Name, 'Visible', fieldState.Visible);
    V8.FieldSet(fieldState.Name, 'Readonly', fieldState.Readonly);
  });
}

// 续签期限由起止日期维护；历史月数字段保留存储并固定隐藏。
V8.FieldSet('RenewalTermMonths', 'Visible', false);

// 从相关订单新增时保留父订单关联；普通新增继续使用原默认类型。
var renewalEntry = V8.FormMode === 'Add' && !!V8.Form.XQDingdanID;
if (renewalEntry) {
  V8.FormSet('XinLDD', '老客户续签订单');
  V8.FieldSet('XinLDD', 'Readonly', true);
  V8.FieldSet('XQDingdanBH', 'Readonly', true);
  V8.FieldSet('KehuMC', 'Readonly', true);
}
// 未保存订单不挂载相关订单，取消新增不会产生关系记录。
V8.FieldSet('XiangguanDD', 'Visible', V8.FormMode !== 'Add');
V8.FieldSet('XiangguanDDGroup', 'Visible', V8.FormMode !== 'Add');

if(V8.FormMode == 'Add'){
  V8.FieldSet('DingdanZT', 'Visible', false);
  V8.FieldSet('DuanyueSQLine', 'Visible', false);
  V8.FieldSet('DingdanDY', 'Visible', false);
  V8.FieldSet('ShoukuanJL', 'Visible', false);
  V8.FieldSet('ShoukuanJLTable', 'Visible', false);
  V8.FieldSet('AnzhuangR', 'Visible', false);
  V8.FieldSet('AnzhuangRDH', 'Visible', false);
  if (!renewalEntry) V8.FormSet("XinLDD", "新客户订单");
  V8.FormSet("HetongZT", "未断约");//新增订单时初始赋值为未断约
    V8.FormSet("DingdanSFXQ", "未续签");
}
// zhy 是否续签订单字段当订单是复制的时候需要初始设置显示，并当订单不等于已驳回和待审批时改为只读，类型为老客户续签订单时是否续签没值的话赋值未续签
if(V8.Form.XinLDD == '老客户续签订单'){
  V8.FieldSet('XQDingdanBH', 'Visible', true);
  if(renewalEntry || (V8.Form.DingdanZT != '待审批')){
    V8.FieldSet('XQDingdanBH', 'Readonly', true);
  }else{
    V8.FieldSet('XQDingdanBH', 'Readonly', false);
    V8.FormSet("DingdanSFXQ", "未续签");
  }
}


  
//zhy合同是否上传初始值，页面中实际隐藏掉该字段的
var hetongFiles = V8.Form && V8.Form.HetongFJ;
if (typeof hetongFiles === 'string') {
  try {
    hetongFiles = JSON.parse(hetongFiles);
  } catch (e) {
    hetongFiles = [];
  }
}
var isUploaded = Array.isArray(hetongFiles) && hetongFiles.length > 0;
V8.FormSet(
  'IsDingdanHT',
  isUploaded ? '已上传' : '未上传'
);

//调用加载关联表单的函数
if(V8.Form.XuanzheDDMB && V8.Form.XuanzheDDMB.Id && V8.Form.GuanlianMBSJID){
  V8.FieldSet('DingdanMB', 'Visible', true);
  V8.Extend.LoadJoinForm(V8.Form.XuanzheDDMB.Id, 'DingdanMB', V8.Form.GuanlianMBSJID, V8.FormMode ? V8.FormMode : 'Add', V8);
}else{
  V8.FieldSet('DingdanMB', 'Visible', false);
}

if(V8.IsNull(V8.Form.DanjuZT)){
  V8.FormSet("DanjuZT", "待审批");
}

//-------Anderson修改 START
//V8.Extend.GetCurrentShangjia();
//if(V8.CurrentUser.ZhanghaoLX == '商家' && V8.CurrentUser.SuoshuSJ && V8.CurrentUser.ShangjiaID){
//  V8.FormSet('SuoshuSJ', V8.CurrentUser.SuoshuSJ);
//  V8.FormSet('ShangjiaID', V8.CurrentUser.ShangjiaID);
//}
//-------Anderson修改 END

//V8.Extend.LoadJoinForm('Diy_DingdanHT', 'DingdanHTB', V8.Form.Id, V8.FormMode, V8);
//V8.FieldSet('DingdanHTB', 'Visible', true);

//订单状态不为待审批时，一些字段不能编辑

if(V8.Form.DingdanZTZ != 1 && V8.FormMode == 'Edit'){
  var needReadonlyField = ['KehuMC', 'XuanzheDDMB', 'XuanzeGLSP'];
  needReadonlyField.forEach(item => {
    V8.FieldSet(item, 'Readonly', true);
  });
}
if(!V8.Form.XiadanRQ){
  V8.FormSet('XiadanRQ', V8.Extend.GetDateTimeNow('yyyy-MM-dd'));
  
}
if(V8.FormMode == 'Add'){
  /*
  if(V8.Form.KehuID){
    var yonghuId = V8.Form.KehuID;
    var yonghuList = await V8.FormEngine.GetFormData({
      FormEngineKey : 'Diy_Kehu',//必传。可以是TableName的值，也可以是TableId的值,
      Id : yonghuId,//Id与_Where两者必传其一
    });
    //V8.FormSet('KehuMC',  yonghuList.Data.KehuMC);
    V8.FormSet("LianxiR",yonghuList.Data.LianxiR);
    V8.FormSet("LianxiDH",yonghuList.Data.LianxiDH);
    V8.FormSet("YewuY",{ Name : yonghuList.Data.FuzeR });
    V8.FormSet("YewuYDH",yonghuList.Data.FuzeRDH);
    if(yonghuList.Data.Chengshi){
      V8.FormSet('Chengshi', JSON.parse(yonghuList.Data.Chengshi));
    }else{
      V8.FormSet('Chengshi',[]);
    }
    V8.FormSet("XiangxiDZ",yonghuList.Data.XiangxiDZ);
    V8.FormSet("ZhuanshuKF",yonghuList.Data.ZhuanshuKF);
    V8.FormSet("ZhuanshuKFDH",yonghuList.Data.ZhuanshuKFDH);
    V8.FormSet("ShouhouRY",yonghuList.Data.ShouhouRY);
    V8.FormSet("ShouhouRYDH",yonghuList.Data.ShouhouRYDH);
    V8.FormSet("BaoxiuXYSJ",yonghuList.Data.BaoxiuXYSJ);
    V8.FormSet("BaoyangZQ",yonghuList.Data.BaoyangZQ);
    V8.FormSet("HuifangZQ",yonghuList.Data.HuifangZQ);
    V8.FormSet("ShuizhiJCZQ",yonghuList.Data.ShuizhiJCZQ);
    V8.FormSet("DanganCXZQ",yonghuList.Data.DanganCXZQ);
    V8.FormSet("ShoukuanZQ",yonghuList.Data.ShoukuanZQ);
    V8.FormSet("FuwuKSSJ",yonghuList.Data.FuwuKSSJ);
    V8.FormSet("FuwuJSSJ",yonghuList.Data.FuwuJSSJ);
  }
  */
  /*if(yonghuList.Data && yonghuList.Data.KehuMC){
    
    V8.FieldSet('KehuMC', 'Data' , yonghuList.Data);
    V8.FormSet("KehuMC",yonghuList.Data);
    V8.FormSet("LianxiR",yonghuList.Data.LianxiR);
    V8.FormSet("LianxiDH",yonghuList.Data.LianxiDH);
    V8.FormSet("YewuY",yonghuList.Data.FuzeR);
    V8.FormSet("YewuYDH",yonghuList.Data.FuzeRDH);
    V8.FormSet("XiangxiDZ",yonghuList.Data.XiangxiDZ);
    V8.FormSet("ZhuanshuKF",yonghuList.Data.ZhuanshuKF);
    V8.FormSet("ZhuanshuKFDH",yonghuList.Data.ZhuanshuKFDH);
    V8.FormSet("ShouhouRY",yonghuList.Data.ShouhouRY);
    V8.FormSet("ShouhouRYDH",yonghuList.Data.ShouhouRYDH);
    V8.FormSet("BaoxiuXYSJ",yonghuList.Data.BaoxiuXYSJ);
    V8.FormSet("HuifangZQ",yonghuList.Data.HuifangZQ);
    V8.FormSet("ShuizhiJCZQ",yonghuList.Data.ShuizhiJCZQ);
    V8.FormSet("ShoukuanZQ",yonghuList.Data.ShoukuanZQ);
    V8.FormSet("FuwuKSSJ",yonghuList.Data.FuwuKSSJ);
    V8.FormSet("FuwuJSSJ",yonghuList.Data.FuwuJSSJ);
   
  };
 */
}
//console.log('yonghuList',yonghuList);
//console.log('form',V8.Form);


// 给选择商品按钮添加颜色
$(".field_XuanzeGLSP"+" button").css({
  "color": "white",
  "background": "#409eff"
});

// if(!V8.Form.ShebeiAZWZ)
{
  //获取所有订单商品
  V8.FormEngine.GetTableData({
    FormEngineKey : 'Diy_DingdanSP',
    _Where : [{ Name : 'DingdanID', Value : V8.Form.Id, Type : '=' }],
  }, function(result){
    // debugger;
    if(result.Code == 1 && result.Data.length > 0){
      var dingdanSPIds = result.Data.map(item => item.Id);
      if(dingdanSPIds.length > 0){
        V8.FormEngine.GetTableData({
          FormEngineKey : 'diy_shebeiwz',
          _Where : [
              { Name : 'DingdanSPID', Value : JSON.stringify(dingdanSPIds), Type : 'In' }
            ],
          _OrderBy : 'Paixu',
          _OrderType : 'ASC'
        }, function(res){
            if (res.Code == 1) {
              var array = res.Data
              var resultArr = [];
              array.forEach(item => {
                var findResult = resultArr.find(d => d.ShangpinID == item.ShangpinID && d.AnzhuangWZ == item.AnzhuangWZ);
                if(findResult){
                  findResult.Count++;
                }else{
                  resultArr.push({
                    Count : 1,
                    ShangpinXH : item.ShangpinXH,
                    AnzhuangWZ: item.AnzhuangWZ
                  });
                }
              })
              var str = resultArr.map(item => item.ShangpinXH + '/'+ item.AnzhuangWZ + ' * ' + item.Count).join('\n')
              V8.FormSet("ShebeiAZWZ", str)

              /*
              var array = res.Data
              var str = array.map(item => item.ShangpinXH+'/'+item.AnzhuangWZ+'*'+ item.Shuliang).join('\n')
              V8.FormSet("ShebeiAZWZ", str)
              */
            }
        });
      } 
    } else {
      //虽然改成了AllDingdanHZFS字段，但DingdanHZFS该字段依然依然保留着，后期可能还要
          V8.FormSet("DingdanHZFS", '')
          V8.FormSet("AllDingdanHZFS", '')

      }
  });
}


// 客户详情及关联订单入口仅传客户 ID 时，优先读取父表当前值，兼容 Add/Insert 新增模式。
// Select 的空对象也属于未选择；只在初始化时补齐，已有订单及用户明确指定值不覆盖。
if(V8.LoadMode !== 'Design' && (V8.FormMode === 'Add' || V8.FormMode === 'Insert')){
  function inspectorText(value,key){
    if(value && typeof value === 'object')value=value[key||'Name'];
    return value == null ? '' : String(value).trim();
  }
  function hasOrderInspector(){
    return !!(inspectorText(V8.Form.ZhuanxiangYSRID)||inspectorText(V8.Form.ZhuanxiangYSR,'Id')||inspectorText(V8.Form.ZhuanxiangYSR,'Name'));
  }
  var inspectorCustomerId=inspectorText(V8.Form.KehuID);
  if(inspectorCustomerId && !hasOrderInspector()){
    var inspectorSource=null,inspectorParents=[V8.ParentForm],inspectorParentV8=V8.ParentV8;
    // 嵌套列表保留的父表上下文可能位于 ParentV8；只接受同一客户，防止串客户。
    for(var inspectorDepth=0;inspectorParentV8 && inspectorDepth<3;inspectorDepth++){
      inspectorParents.push(inspectorParentV8.Form,inspectorParentV8.ParentForm);
      inspectorParentV8=inspectorParentV8.ParentV8;
    }
    for(var inspectorIndex=0;inspectorIndex<inspectorParents.length;inspectorIndex++){
      var inspectorParent=inspectorParents[inspectorIndex];
      if(inspectorParent && inspectorText(inspectorParent.Id)===inspectorCustomerId &&
         (Object.prototype.hasOwnProperty.call(inspectorParent,'ZhuanxiangYSR')||Object.prototype.hasOwnProperty.call(inspectorParent,'ZhuanxiangYSRID'))){
        inspectorSource=inspectorParent;break;
      }
    }
    // 独立新增没有客户父表上下文时，沿用正常授权读取已保存的客户资料。
    if(!inspectorSource){
      var specialCustomer=await V8.FormEngine.GetFormData({FormEngineKey:'Diy_Kehu',Id:inspectorCustomerId,_SelectFields:['Id','ZhuanxiangYSR','ZhuanxiangYSRID','ZhuanxiangYSRDH']});
      if(specialCustomer && Number(specialCustomer.Code)===1)inspectorSource=specialCustomer.Data;
    }
    // 异步读取期间用户可能已手选人员，不覆盖用户的新选择。
    if(inspectorSource && inspectorText(V8.Form.KehuID)===inspectorCustomerId && !hasOrderInspector()){
      var inspectorId=inspectorText(inspectorSource.ZhuanxiangYSRID)||inspectorText(inspectorSource.ZhuanxiangYSR,'Id');
      var inspectorName=inspectorText(inspectorSource.ZhuanxiangYSR,'Name');
      var inspectorPhone=inspectorId||inspectorName?inspectorText(inspectorSource.ZhuanxiangYSRDH):'';
      V8.FormSet('ZhuanxiangYSR',inspectorId?{Id:inspectorId,Name:inspectorName,Phone:inspectorPhone}:inspectorName);
      V8.FormSet('ZhuanxiangYSRID',inspectorId);
      V8.FormSet('ZhuanxiangYSRDH',inspectorPhone);
    }
  }
}
