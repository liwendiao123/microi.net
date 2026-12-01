// 点位、小程序预览和后端事件共用计算口径；后端发布脚本只移除 export，不另写一套公式。
export var PROPOSAL_AFTER_COST_FIELDS = [
  'HezuoHYDCB', 'HezuoHYSCB', 'HezuoHFWCB', 'HezuoHYSZCB',
  'HezuoHYSSBSL', 'HezuoHYSZCBAll', 'ShisuanNS', 'DuonianLJCBAfter',
  'ShebeiMDCBDT', 'HezuoHYDCBMD', 'HezuoHYSCBMD', 'HezuoHFWCBMD',
  'HezuoHYSZCBMD', 'HezuoHYSSBSLMD', 'HezuoHYSZCBAllMD', 'ShisuanNSMD', 'DuonianLJCBMD',
  'genghuanLXCBZL', 'genghuanLXCBMD'
];

export var PROPOSAL_CURRENT_COST_FIELDS = [
  'DangqianYDCB', 'DangqianYSCB', 'DangqianFWCB', 'DangqianYSZCB',
  'DangqianYSZCBAll', 'DuonianLJCB'
];

// 主表复选框保存去重后的文字数组；兼容平台传入数组和历史单选字符串。
export function currentWaterMethods(value) {
  var values = value;
  if (typeof values === 'string') {
    try { values = JSON.parse(values); } catch (error) { values = [values]; }
  }
  if (!Array.isArray(values)) values = costPresent(values) ? [values] : [];
  var result = [];
  for (var i = 0; i < values.length; i++) {
    var item = values[i];
    var method = String(item && typeof item === 'object' ? item.Value || item.Label || item.Key || '' : item || '').trim();
    if (method && result.indexOf(method) < 0) result.push(method);
  }
  return result;
}

// 主表只接收点位合计，年总额不再乘汇总设备数；空值表示现状尚未补录。
export function summarizeCurrentProposalCosts(form) {
  var fields = ['DangqianYDCB', 'DangqianYSCB', 'DangqianFWCB'];
  var complete = fields.every(function (name) { return costPresent(form[name]); });
  var total = complete ? costRound(costNumber(form.DangqianYDCB) + costNumber(form.DangqianYSCB) + costNumber(form.DangqianFWCB)) : null;
  return { DangqianYSZCB: total, DangqianYSZCBAll: total,
    DuonianLJCB: total === null ? null : costRound(total * proposalCostYears(form)) };
}

// 合作金额只统计支付给我方的设备、租赁和滤芯服务费用；客户自行缴纳的水电费仅进入成本比较。
// 输入为父方案的设备购置合计、年度服务费合计和统一年数；缺价保持空值，裁剪响应不覆盖已有金额。
export function proposalCooperationAmounts(form) {
  // 将服务端动态对象转成普通属性集合；宿主缺失属性可能返回 null，不能误判为已查询的空报价。
  form = JSON.parse(JSON.stringify(form || {}));
  var values = {};
  var years = proposalCostYears(form);
  if (typeof form.HezuoHFWCB !== 'undefined') {
    values.YujihezuoJEZL = costPresent(form.HezuoHFWCB)
      ? costRound(costNumber(form.HezuoHFWCB) * years) : form.HezuoHFWCB;
  }
  if (typeof form.ShebeiMDCBDT !== 'undefined' && typeof form.HezuoHFWCBMD !== 'undefined') {
    values.YujihezuoJEMD = costPresent(form.ShebeiMDCBDT)
      ? costRound(costNumber(form.ShebeiMDCBDT) + costNumber(form.HezuoHFWCBMD) * years) : form.ShebeiMDCBDT;
  }
  // 年度服务费已按点位设备数量加权，包年换芯只在方案层乘试算年数。
  var hasYears = ['HesuanNS', 'ShisuanNS', 'ShisuanNSMD'].some(function (name) { return typeof form[name] !== 'undefined'; });
  if (typeof form.HezuoHFWCBMD !== 'undefined' && hasYears) {
    values.YujihezuoJEBNHX = costPresent(form.HezuoHFWCBMD)
      ? costRound(costNumber(form.HezuoHFWCBMD) * years) : form.HezuoHFWCBMD;
  }
  return values;
}

// 空值与零元报价分开，未维护价格不能作为免费设备参加比价。
export function costPresent(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

// 兼容历史 varchar 金额，非法数字由提交校验拒绝，预览阶段不显示 NaN。
export function costNumber(value) {
  var result = Number(value);
  return isFinite(result) ? result : 0;
}

// 所有金额以分对齐，点位汇总直接累加各点位结果。
export function costRound(value) {
  return Math.round((costNumber(value) + 1e-9) * 100) / 100;
}

// HesuanNS 是方案唯一试算周期；后两个字段只兼容旧记录。
export function proposalCostYears(plan) {
  plan = plan || {};
  var value = costPresent(plan.HesuanNS) ? plan.HesuanNS
    : costPresent(plan.ShisuanNS) ? plan.ShisuanNS
    : costPresent(plan.ShisuanNSMD) ? plan.ShisuanNSMD : 5;
  return costNumber(value) > 0 ? costNumber(value) : 5;
}

// 每个点位沿用原现状公式；当前设备数与合作后设备数 ShebeiSL 相互独立。
export function calculateCurrentProposalCosts(form) {
  form = form || {};
  var people = costNumber(form.Renshu);
  var waterDeviceCount = costPresent(form.DangqianYSSBSL) ? costNumber(form.DangqianYSSBSL) : 1;
  var method = String(form.DangqianYSFS || '');
  var boiler = method.indexOf('开水机') >= 0;
  var direct = method.indexOf('直饮机') >= 0;
  var kettle = method.indexOf('电水壶') >= 0;
  var bottled = method.indexOf('桶装水') >= 0;
  var water = 0, power = 0, service = 0;
  if (boiler || direct || kettle) {
    water = people * 2.4;
    power = people * (boiler || kettle ? 90 : 30);
    // 现状单台服务费为 500；数量只使用当前饮水设备数量，不读取旧设备方案字段。
    service = boiler ? 500 : 0;
  } else if (bottled) {
    water = costNumber(form.TongzhuangSDJ) * 20 * people;
    power = people * 30;
  }
  var single = costRound(water + power + service);
  var all = costRound(single * waterDeviceCount);
  return {
    DangqianYSCB: costRound(water), DangqianYDCB: costRound(power),
    DangqianFWCB: costRound(service * waterDeviceCount), DangqianYSZCB: single,
    DangqianYSZCBAll: all, DuonianLJCB: costRound(all * proposalCostYears(form))
  };
}

// 点位水电费分摊到单台，服务费展示点位合计；计算单台成本时使用原单台服务单价。
export function calculateInstallationPointCosts(point, years) {
  point = point || {};
  years = proposalCostYears({ HesuanNS: years });
  var qty = costPresent(point.ShebeiSL) ? costNumber(point.ShebeiSL) : 1;
  var people = costNumber(point.Renshu);
  var power = costRound(qty > 0 ? people * 30 / qty : 0);
  var water = costRound(qty > 0 ? people * 2.4 / qty : 0);
  var rent = costPresent(point.ShebeiDJZL) ? costRound(costNumber(point.ShebeiDJZL)) : null;
  var buy = costPresent(point.ShebeiDJ) ? costRound(costNumber(point.ShebeiDJ)) : null;
  var filter = costRound(costNumber(point.GenghuanLXJG));
  // 两种方式共用单台年换芯价。此处只列示试算期换芯成本，避免在原服务费和饮水总成本中重复计费。
  var filterPrice = Number(point.GenghuanLXJG);
  var filterCost = costPresent(point.GenghuanLXJG) && isFinite(filterPrice) && filterPrice >= 0
    ? costRound(filter * qty * years) : null;
  var rentSingle = rent === null ? null : costRound(power + water + rent);
  var buySingle = costRound(power + water + filter);
  var rentAnnual = rentSingle === null ? null : costRound(rentSingle * qty);
  var buyAnnual = costRound(buySingle * qty);
  var values = {
    genghuanLXCBZL: filterCost, genghuanLXCBMD: filterCost,
    HezuoHYDCB: power, HezuoHYSCB: water, HezuoHFWCB: rent === null ? null : costRound(rent * qty),
    HezuoHYSZCB: rentSingle,
    HezuoHYSSBSL: qty, HezuoHYSZCBAll: rentAnnual, ShisuanNS: years,
    DuonianLJCBAfter: rentAnnual === null ? null : costRound(rentAnnual * years),
    ShebeiMDCBDT: buy, HezuoHYDCBMD: power, HezuoHYSCBMD: water,
    HezuoHFWCBMD: costRound(filter * qty),
    HezuoHYSZCBMD: buySingle,
    HezuoHYSSBSLMD: qty, HezuoHYSZCBAllMD: buyAnnual, ShisuanNSMD: years,
    // 购置款不混入年饮水成本，多年成本中另加一次。
    DuonianLJCBMD: buy === null ? null : costRound(buy * qty + buyAnnual * years)
  };
  var currentForm = JSON.parse(JSON.stringify(point));
  currentForm.HesuanNS = years;
  var current = calculateCurrentProposalCosts(currentForm);
  // 老记录不能自动套用父方案的统一饮水方式；未补录时留空，避免误显示免费。
  var methods = currentWaterMethods(point.DangqianYSFS);
  var complete = methods.length === 1 && (methods[0] !== '桶装水' || costPresent(point.TongzhuangSDJ));
  for (var key in current) values[key] = complete ? current[key] : null;
  values.HesuanNS = years;
  return values;
}

// 逐字段累加点位结果：空值不抵消其他点位的金额；整列都空时才保留待完善状态。
export function aggregateInstallationPointCosts(points, years) {
  points = points || [];
  years = proposalCostYears({ HesuanNS: years });
  var result = {}, available = {}, i, key;
  for (i = 0; i < PROPOSAL_AFTER_COST_FIELDS.length; i++) result[PROPOSAL_AFTER_COST_FIELDS[i]] = 0;
  var currentSumFields = ['DangqianYDCB', 'DangqianYSCB', 'DangqianFWCB'];
  for (i = 0; i < currentSumFields.length; i++) result[currentSumFields[i]] = 0;
  var methods = [];
  result.Renshu = 0;
  result.DangqianYSSBSL = 0;
  result.ChangsuoDWSL = 0;
  for (i = 0; i < points.length; i++) {
    var point = points[i];
    if (costNumber(point.IsDeleted) === 1) continue;
    result.ChangsuoDWSL++;
    var values = calculateInstallationPointCosts(point, years);
    result.Renshu += costNumber(point.Renshu);
    var currentQty = costPresent(point.DangqianYSSBSL) ? costNumber(point.DangqianYSSBSL)
      : currentWaterMethods(point.DangqianYSFS).length ? 1 : 0;
    result.DangqianYSSBSL += currentQty;
    var pointMethods = currentWaterMethods(point.DangqianYSFS);
    for (var m = 0; m < pointMethods.length; m++) if (methods.indexOf(pointMethods[m]) < 0) methods.push(pointMethods[m]);
    for (var c = 0; c < currentSumFields.length; c++) {
      key = currentSumFields[c];
      var currentValue = values[key];
      // 当前水电费是单台年费，按本点位当前数量加权；服务费已是本点位合计，不能重复乘数量。
      if (key !== 'DangqianFWCB' && costPresent(currentValue)) currentValue = costRound(currentValue * currentQty);
      if (costPresent(currentValue)) available[key] = true;
      result[key] = costRound(result[key] + costNumber(currentValue));
    }
    for (var j = 0; j < PROPOSAL_AFTER_COST_FIELDS.length; j++) {
      key = PROPOSAL_AFTER_COST_FIELDS[j];
      if (key === 'ShisuanNS' || key === 'ShisuanNSMD' || key === 'HezuoHYSZCB' || key === 'HezuoHYSZCBMD') continue;
      var value = values[key];
      // 服务费已是点位总额，直接相加；仅单台购置款与水电费在此乘数量。
      if (['ShebeiMDCBDT', 'HezuoHYDCB', 'HezuoHYSCB', 'HezuoHYDCBMD', 'HezuoHYSCBMD'].indexOf(key) >= 0 && value !== null) {
        value = costRound(value * values.HezuoHYSSBSL);
      }
      if (costPresent(value)) {
        result[key] = costRound(result[key] + value);
        available[key] = true;
      }
    }
  }
  if (result.ChangsuoDWSL > 0) {
    for (i = 0; i < PROPOSAL_AFTER_COST_FIELDS.length; i++) {
      key = PROPOSAL_AFTER_COST_FIELDS[i];
      if (!available[key]) result[key] = null;
    }
  }
  result.ShisuanNS = years;
  result.ShisuanNSMD = years;
  result.DangqianYSFS = JSON.stringify(methods);
  // 与合作后汇总一致：累加已维护的点位，全列未知才留空，不用旧主表值补齐。
  if (result.ChangsuoDWSL > 0) for (i = 0; i < currentSumFields.length; i++) {
    if (!available[currentSumFields[i]]) result[currentSumFields[i]] = null;
  }
  var currentTotals = summarizeCurrentProposalCosts({
    DangqianYDCB: result.DangqianYDCB, DangqianYSCB: result.DangqianYSCB,
    DangqianFWCB: result.DangqianFWCB, HesuanNS: years
  });
  for (key in currentTotals) result[key] = currentTotals[key];
  // 主表历史单台字段保留兼容，但含义改为全部点位合计，不再计算虚构的平均型号。
  result.HezuoHYSZCB = result.HezuoHYSZCBAll;
  result.HezuoHYSZCBMD = result.HezuoHYSZCBAllMD;
  // 合作金额仅写父方案，不能加入点位计算字段清单后误写入子表。
  var amounts = proposalCooperationAmounts(result);
  for (var name in amounts) result[name] = amounts[name];
  return result;
}

// 服务端与表单保存前共用输入检查；拒绝负数、非数字、非整数数量与无效周期。
export function validateProposalCostInputs(form, isPoint) {
  form = form || {};
  var fields = isPoint ? ['Renshu', 'ShebeiSL', 'ShebeiDJZL', 'ShebeiDJ', 'GenghuanLXJG', 'DangqianYSSBSL', 'TongzhuangSDJ']
    : ['HesuanNS'];
  for (var i = 0; i < fields.length; i++) {
    var name = fields[i], value = form[name];
    if (!costPresent(value)) continue;
    var number = Number(value);
    if (!isFinite(number) || number < 0) return '人数、数量、价格和试算年数必须是有效的非负数字';
    if (name === 'DangqianYSSBSL' && Math.floor(number) !== number) return '当前饮水设备数量必须是非负整数';
    if ((name === 'ShebeiSL' || name === 'HesuanNS') && (number < 1 || Math.floor(number) !== number)) {
      return '设备数量和试算年数必须是正整数';
    }
  }
  return '';
}
