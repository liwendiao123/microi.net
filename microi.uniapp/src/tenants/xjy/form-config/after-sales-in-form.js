/*
 * V8 Event
 * TableKey: Diy_ShouhouDD
 * EventType: InFormV8
 * Version: v1.1.5
 * Function:
 * - 保留售后初始化、人员权限、回访汇总；收款日期独立显隐，隐藏流程上门/完成字段；收款过程与移动端共用结果字段；不通过意见只读展示。
 */

// 只显示姓名字段，ID 始终隐藏；已有任务只读，负责人变更仍走客服转交。
if (V8.LoadMode !== 'Design') {
  var supportAdding = V8.FormMode === 'Add';
  V8.FieldSet('HouxuFZRID', 'Visible', false);
  V8.FieldSet('HouxuFZRID', 'Readonly', true);
  V8.FieldSet('HouxuFZR', 'Visible', true);
  V8.FieldSet('HouxuFZR', 'Readonly', !supportAdding);
  V8.FieldSet('HouxuFZRDH', 'Readonly', true);
}

// zhy
if (V8.FormMode === 'Add') {
  //初始时间
  V8.FormSet('ZhipaiSJ',V8.Extend.GetDateTimeNow('yyyy-MM-dd hh:mm:ss'));
  //打卡人初始值
  V8.FormSet("ZhipaiR", V8.CurrentUser.Name);
  //城市
  V8.FormSet('SuoshuSSQ', ["浙江省","宁波市","鄞州区"])
  //商家验收时间
  V8.FormSet('ShangjiaYSSJ', V8.Extend.GetDateTimeNow('yyyy-MM-dd hh:mm:ss'));
  //客户验收时间
  V8.FormSet('KehuYSSJ', V8.Extend.GetDateTimeNow('yyyy-MM-dd hh:mm:ss'));
  V8.FormSet('Zhuangtai','待接单');
}


window.VisibleFunc = function(){
  var isShouKuan = V8.Form.Leixing == '收款';
  // 新增、编辑、详情共用入口，类型切换沿用 VisibleFunc；隐藏时保留历史日期。
  V8.FieldSet('YujiSKSJ', 'Visible', isShouKuan);
  V8.FieldSet('KaipiaoSJ', 'Visible', isShouKuan);
  V8.FieldSet('ShoukuanDZSJ', 'Visible', isShouKuan);
  // 上门/完成时间属于流程，不再冒充开票/收款日期；保留底层数据和普通服务展示。
  V8.FieldSet('ShangmenSJ', 'Visible', !isShouKuan);
  V8.FieldSet('FinishTime', 'Visible', !isShouKuan);
  var isHuiFang = V8.Form.Leixing == '回访';
  var isFormAdd = V8.FormMode == "Add";
  // 回访服务信息选填，普通跟进表单自己的必填配置保持独立。
  V8.FieldSet('GenjinSJ', 'Visible', isHuiFang && !isFormAdd);
  V8.FieldSet('XiaciGJRQ', 'Visible', isHuiFang && !isFormAdd);
  V8.FieldSet('GenjinFS', 'Visible', isHuiFang);
  V8.FieldSet('GenjinFS', 'Required', false);
  V8.FieldSet('GenjinSJ', 'Required', false);
  V8.FieldSet('Jieguo', 'Required', false);

  if(V8.Form.ShifouZQXSH){
    V8.FieldSet('ShangpinMC', 'Visible', false);
    V8.FieldSet('ShangpinBH', 'Visible', false);
  }else{
    V8.FieldSet('DingdanBH', 'Visible', true);
    V8.FieldSet('AnzhuangWZ', 'Visible', true);
    V8.FieldSet('ShangpinMC', 'Visible', true);
  }
  //2024-04-09经过了解父表中的安装位置和商品编号不需要了，直接在子表中展示就行 red
  V8.FieldSet('ShangpinBH', 'Visible', false);
  V8.FieldSet('AnzhuangWZ', 'Visible', false);

  //如果是收款任务，不显示 设备列表
  V8.FieldSet('HetongFJ', 'Visible', isShouKuan);
  V8.FieldSet('KaipiaoZL', 'Visible', isShouKuan);

  V8.FieldSet('XuanzeSHSB', 'Visible', !isShouKuan && !isHuiFang);
  V8.FieldSet('ShebiLBTable', 'Visible', !isShouKuan && !isHuiFang);

  $('.field_YuyueSJ label span').text(isShouKuan ? '联系时间' : '预约时间');
  $('.field_JieguoTP label span').text(isShouKuan ? '发票图片' : '结果图片');
  $('.field_Jieguo label span').text(isShouKuan ? '收款过程' : isHuiFang ? '服务汇总' : '结果');
  V8.FieldSet('KehuYSZT', 'Visible', !isShouKuan);//客户验收状态
  V8.FieldSet('KehuYSSJ', 'Visible', !isShouKuan);
  V8.FieldSet('KehuYSYJ', 'Visible', !isShouKuan);
  //如果是收款，隐藏评价全部信息
  V8.FieldSet('PingjiaXX', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('PingjiaBQ', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('Pingjia', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('ShebeiPJ', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('RenyuanPJ', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('PingjiaST', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('PingjiaNR', 'Visible', !isShouKuan && !isFormAdd);

  V8.FieldSet('Zhuiping', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('ZhuipingT', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('ZhuipingNR', 'Visible', !isShouKuan && !isFormAdd);
  V8.FieldSet('DingdanBH', 'Visible', isShouKuan);

}

window.VisibleFunc();

var LianxiRres = await V8.FormEngine.GetTableData({
  FormEngineKey : 'Diy_LianxiR',
  _Where : [
      { Name : 'KehuID', Value : V8.Form.KehuID, Type : '=' }
    ],
});
console.log('LianxiRres', LianxiRres);
V8.FieldSet('LianxiRres', 'Data', LianxiRres.Data);
// V8.FormSet('KehuLXR', LianxiRres.Data[0].Xingming);

  //V8.FormSet('JiedanSJ', '2022-12-15');

if(V8.FormMode=="Add" || (V8.FormMode=="Edit" && V8.IsNull(V8.Form.Zhuangtai))){
  V8.FormSet('ZhuangtaiZ', '1');
  //由于字段的数据源也是异步请求，进入表单事件是访问不到Data数据的
  //const model = V8.Field.Zhuangtai.Data.find(item => item.Key == '1');
  V8.FormSet("Zhuangtai", '待接单');

}
//-------Anderson修改 START
//V8.Extend.GetCurrentShangjia();
//if(V8.CurrentUser.ZhanghaoLX == '商家' && V8.CurrentUser.SuoshuSJ && V8.CurrentUser.ShangjiaID){
//  V8.FormSet('SuoshuSJ', V8.CurrentUser.SuoshuSJ);
//  V8.FormSet('ShangjiaID', V8.CurrentUser.ShangjiaID);
//}
//-------Anderson修改 END

V8.FieldSet('ShouhouRY', 'Readonly', V8.Form.ZhuangtaiZ >= 3);

//如果是新增任务，隐藏一些字段
if(V8.FormMode == 'Add'){
  var hideFields = ["ChuliJG", "Jieguo","JieguoTP","PingjiaBQ","PingjiaXX","Pingjia","PingjiaNR","ShipinSC","ShebeiPJ","RenyuanPJ"];
  hideFields.forEach(item => {
    V8.FieldSet(item, 'Visible', false);
  });
}

V8.FieldSet('ShouhouLX', 'Visible', V8.Form.Leixing == '其它');
V8.FieldSet('BaoxiuLX', 'Visible', V8.Form.Leixing == '维修');
//2024-04-10 red 当点击指派功能时将弹框中的状态隐藏
if(V8.DataAppend && V8.DataAppend.Type=="指派"){
  V8.FieldSet('Zhuangtai','Visible',false);
}
if(V8.Form.Leixing == '回访') {
  V8.FieldSet('GenjinFS','Visible',true);
}
// console.log(V8.Form);

V8.FormSet('TenantName', V8.CurrentUser.TenantName);

// 不通过意见属于流程结果：普通详情只读展示，退回弹窗单独开放本次输入。
if (V8.LoadMode !== 'Design') {
  var acceptanceRejectContext = V8.DataAppend && V8.DataAppend.Type === 'AcceptanceReject';
  var acceptanceRejectField = acceptanceRejectContext ? V8.DataAppend.AcceptanceOpinionField : '';
  ['ShangjiaYSYJ', 'KehuYSYJ'].forEach(function(fieldName) {
    var isRejectionInput = acceptanceRejectContext && acceptanceRejectField === fieldName;
    V8.FieldSet(fieldName, 'Visible', isRejectionInput || (V8.FormMode !== 'Add' && !!String(V8.Form[fieldName] || '').trim()));
    V8.FieldSet(fieldName, 'Readonly', !isRejectionInput);
    V8.FieldSet(fieldName, 'Required', !!isRejectionInput);
    if (isRejectionInput) {
      V8.FieldSet(fieldName, 'Label', '具体问题和返工要求');
      V8.FieldSet(fieldName, 'Placeholder', '请填写具体问题和返工要求（最多500字）');
      V8.FormSet(fieldName, '');
    }
  });
}
