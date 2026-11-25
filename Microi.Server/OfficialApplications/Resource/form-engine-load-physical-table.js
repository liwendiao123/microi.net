V8.OpenAppDialog({
    AppKey: 'microi-platform-service',
    RoutePath: '/physical-table-import',
    Title: '加载物理表至表单引擎',
    TitleIcon: 'fas fa-database',
    Width: 'min(1280px, calc(100vw - 40px))',
    OpenType: 'Dialog',
    Data: {},
    OnSuccess: function () { V8.RefreshTable({ _PageIndex: -1 }); },
    OnCancel: function () { V8.RefreshTable({ _PageIndex: -1 }); },
    OnError: function (error) { V8.Tips(error.message || '物理表加载页面打开失败', false); }
});
