// PC 进入表单和改选拜访对象共用联系人查询；请求返回时再确认表单仍然绑定同一对象。
async function loadLinkedFollowupContactOptions(type, id, savedContacts) {
  var idField = type === '项目合伙人' ? 'XiangmuHHRID' : 'ShangjiaID';
  if (!id) return;

  try {
    var result;
    if (type === '项目合伙人') {
      result = await V8.FormEngine.GetFormData({
        FormEngineKey: 'diy_waibuxzr', Id: id, _SelectFields: ['Id', 'Xingming', 'Dianhua']
      });
    } else {
      var query = {
        FormEngineKey: 'Diy_ShangjiaLXR',
        _Where: [{ Name: 'ShangjiaID', Value: id, Type: '=' }],
        _SelectFields: ['Id', 'Xingming', 'ShoujiH', 'GuanjianJCR'],
        _OrderBy: 'CreateTime', _OrderByType: 'ASC', _PageIndex: 1, _PageSize: 200
      };
      var parent = V8.ParentV8;
      var contactsField = parent && parent.Field && parent.Field.ShangjiaLXR;
      if (contactsField && contactsField.Id && parent.TableModel && parent.TableModel.Id && parent.SysMenuId &&
          String(parent.TableModel.Name || '').toLowerCase() === 'diy_tenant' &&
          String(parent.Form && parent.Form.Id || parent.TableRowId || '') === String(id)) {
        query._TableChildAuth = {
          ParentFieldId: contactsField.Id, ParentTableId: parent.TableModel.Id, ParentSysMenuId: parent.SysMenuId,
          ParentRowId: id, ParentValue: id, ParentFormMode: parent.FormMode
        };
      }
      result = await V8.FormEngine.GetTableData(query);
    }
    if (V8.Form.BaifangDXLX !== type || V8.Form[idField] !== id) return;
    if (!result || Number(result.Code) !== 1) {
      V8.Tips(result && result.Msg || '联系人加载失败，请重新打开表单。', false);
      return;
    }
    if (type === '项目合伙人') {
      var partner = result.Data;
      if (!partner || partner.Id !== id || !partner.Xingming) return;
      var ownContact = [{ Id: partner.Id, Xingming: partner.Xingming, ShoujiH: partner.Dianhua || '' }];
      V8.FieldSet('BeibaiFR', 'Data', ownContact);
      V8.FormSet('BeibaiFR', ownContact);
    } else {
      var contacts = result.Data || [];
      var availableIds = new Set(contacts.map(function (row) { return row.Id; }));
      // 保留旧快照供查看，提交时由服务端检查所选人员是否仍属于此商家。
      V8.FieldSet('BeibaiFR', 'Data', contacts.concat((savedContacts || []).filter(function (row) {
        return row.Id && !availableIds.has(row.Id);
      })));
    }
  } catch (error) {
    if (V8.Form.BaifangDXLX === type && V8.Form[idField] === id) {
      V8.Tips('联系人加载失败，请重新打开表单。', false);
    }
  }
}
