
import { formTrace } from "@/utils/form-engine-trace.js";
import { getFormRecordDisplayTitle } from "../field-display-value.js";
import { normalizeFormOpenMode } from '../form-open-mode.js';
import { resolveFormDialogHeight } from '../form-dialog-size.js';

// 角色可能来自预热 JSON 或表单缓存。非法值不能变成“不限角色”的空数组。
function logRoleIds(value) {
    if (value == null) return [];
    if (typeof value === "string") {
        if (!value.trim()) return [];
        try { value = JSON.parse(value); } catch { return null; }
    }
    if (!Array.isArray(value)) return null;
    const ids = value.map(role => typeof role === "string" ? role : role?.Id)
        .filter(id => typeof id === "string" && id.trim())
        .map(id => id.trim().toLowerCase());
    return value.length && !ids.length ? null : ids;
}

export default {
    methods: {
        async PrepareDialogSizeMetadata(initToken, metadata) {
            const self = this;
            const needsHeight = !['Drawer', 'Page', 'Embedded'].includes(self.DialogType);
            if (metadata) {
                self.CurrentDiyTableModel = metadata.table.Data;
                self.DiyFieldList = metadata.fields.Data;
                if (needsHeight) self.ResolvedDialogHeight = resolveFormDialogHeight({
                    height: self.Height, table: self.CurrentDiyTableModel, fields: self.DiyFieldList
                });
                return true;
            }
            if (!needsHeight) return true;
            const currentIdentity = () => JSON.stringify([self.DiyCommon?.GetApiBase?.(), self.DiyCommon?.GetOsClient?.(), self.DiyCommon?.GetCurrentUser?.()?.Id, self.TableId, self.TableName, self.SysMenuId, self.TableChildAuth]);
            const identity = currentIdentity();
            const context = { _SysMenuId: self.SysMenuId, _TableChildAuth: self.TableChildAuth };
            // 首帧出现之前读取权威表与全部字段。不能先渲染小空壳，再等当前Tab撑开。
            const [tableResult, fieldResult] = await Promise.all([
                self.DiyCommon.PostAsync(self.DiyApi.GetDiyTableModel, { ...context, FormEngineKey: 'Diy_Table', ...(self.TableId ? { Id: self.TableId } : { Name: self.TableName }) }),
                self.DiyCommon.PostAsync(self.DiyApi.GetDiyField, { ...context, TableId: self.TableId, TableName: self.TableName })
            ]);
            if (self._isDestroyed || initToken !== self._formFullInitRequestToken || identity !== currentIdentity()) return false;
            if (tableResult?.Code !== 1 || fieldResult?.Code !== 1 || !Array.isArray(fieldResult.Data)) throw new Error(tableResult?.Msg || fieldResult?.Msg || '表单布局读取失败');
            self.CurrentDiyTableModel = tableResult.Data || {};
            self.DiyFieldList = fieldResult.Data;
            self.ResolvedDialogHeight = resolveFormDialogHeight({ height: self.Height, table: self.CurrentDiyTableModel, fields: self.DiyFieldList });
            return true;
        },
        GetFormRelatedIdentity() {
            return JSON.stringify([this.DiyCommon?.GetApiBase?.(), this.DiyCommon?.GetOsClient?.(), this.TableId, this.TableName, this.TableRowId,
                this.SysMenuId || this.SysMenuModel?.Id, this.TableChildAuth || null,
                this.FormRelatedGeneration || 0, this._sysMenuCloseGeneration || 0]);
        },
        // ========== 打开详情（核心方法，以diy-table.vue为准） ==========
        OpenDetail(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam) {
            var self = this;
            self.ResetWorkflowFieldPermissions(isOpenWorkFlowForm === true && ["StartWork", "DoWork"].includes(wfParam?.WorkType));
            if (isOpenWorkFlowForm === true) self.ApplyPreloadedWorkflowStartPermissions(wfParam);
            self.ResetFormRelatedData?.();
            formMode = normalizeFormOpenMode(formMode, tableRowModel?.Id);
            formTrace("diy-form-full:open-detail", {
                tableId: self.TableId,
                tableName: self.TableName,
                formMode: formMode,
                rowId: tableRowModel && tableRowModel.Id
            });

            self.BtnLoading = true;
            self.FormMode = formMode;
            self.ShowUpdateBtn = true;
            self.ShowDeleteBtn = true;
            self.ShowSaveBtn = true;
            self.CurrentDraftId = "";
            self.FormRelatedCounts = { DataLog: 0, DataComment: 0, DataVersion: 0 };

            self.TableRowId = self.DiyCommon.IsNull(tableRowModel) ? "" : tableRowModel.Id;
            self._sysMenuOpeningRowId = undefined;
            if (self.FormMode == "Add" || self.FormMode == "Insert") {
                // 2026-04-17 Fix：如果父组件（diy-table）已经调用 NewGuid 并传入了 Id，则复用，避免重复请求
                if (!self.DiyCommon.IsNull(self.TableRowId)) {
                    self.$nextTick(function () {
                        self.OpenDetailHandler(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam);
                    });
                } else {
                    self.DiyCommon.Post("/api/FormEngine/NewGuid", {}, function (result) {
                        if (self.DiyCommon.Result(result)) {
                            self.TableRowId = result.Data;
                            self.$nextTick(function () {
                                self.OpenDetailHandler(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam);
                            });
                        } else {
                            self.BtnLoading = false;
                        }
                    });
                }
            } else {
                self.$nextTick(async function () {
                    await self.OpenDetailHandler(tableRowModel, formMode, isDefaultOpen, isOpenWorkFlowForm, wfParam);
                });

                // 日志、评论、版本由 FormRightPanel 在对应 Tab 首次可见时按需加载。
                // 这里不再无条件三连请求，避免每次打开表单都等待隐藏侧栏数据。
            }
        },
        // ========== 加载数据日志（可重复调用：保存后、切换 Tab 时） ==========
        LoadDataLog(force) {
            var self = this;
            const logRoles = logRoleIds(self.CurrentDiyTableModel?.DataLogRole);
            const userRoleIds = logRoles?.length ? logRoleIds(self.GetCurrentUser?.RoleIds) : null;
            self.isCheckDataLog = logRoles !== null && (!logRoles.length || logRoles.some(id => userRoleIds?.includes(id)));

            if (!self.CurrentDiyTableModel || !self.CurrentDiyTableModel.EnableDataLog || !self.isCheckDataLog) {
                self.DataLogListLoading = false;
                return;
            }
            if (self.FormMode === "Add" || self.FormMode === "Insert" || self.DiyCommon.IsNull(self.TableRowId)) {
                self.DataLogList = [];
                self.DataLogListLoading = false;
                return;
            }

            // token 机制：防止旧请求覆盖新结果
            var token = ++self._DataLogLoadToken;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            var current = () => !self._isDestroyed && token === self._DataLogLoadToken
                && identity === (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]));
            self.DataLogListLoading = true;
            self.GetFormRelatedData(
                "DataLog",
                async function (result) {
                    // 旧请求被新请求覆盖，丢弃
                    if (!current()) return;
                    try {
                        if (result && result.Code == 1 && Array.isArray(result.Data)) {
                            const rows = result.Data.map(row => {
                                // 多个等待者可能共用同一响应。各自保留原始头像引用，只有授权后的地址才能绑定到图片。
                                const item = { ...row, Avatar: "", HistoryContentMode: result.DataAppend?.HistoryContentMode };
                                if (item.HistoryContentMode === "MetadataOnly" || item.HistoryContentMode === "OnDemand") {
                                    item.Content = [];
                                } else if (typeof item.Content === "string" && item.Content) {
                                    try { item.Content = JSON.parse(item.Content); } catch (e) { item.Content = []; }
                                }
                                if (!Array.isArray(item.Content)) item.Content = [];
                                if (item.HistoryContentMode !== "MetadataOnly" && row.Avatar) item._LogAvatarSource = row.Avatar;
                                return item;
                            });
                            if (!current()) return;
                            self.DataLogList = rows;
                            self.FormRelatedCounts.DataLog = Number(result.DataCount ?? result.Data.length) || 0;
                            // 旧接口随列表直接返回正文，没有后续可见行请求。
                            for (const item of self.DataLogList) {
                                if (item._LogAvatarSource && item.HistoryContentMode !== "OnDemand") void self.LoadDataLogAvatar(item);
                            }
                        } else {
                            self.DataLogList = [];
                            self.FormRelatedCounts.DataLog = 0;
                        }
                    } finally {
                        if (current()) self.DataLogListLoading = false;
                    }
                }
            );
        },
        async LoadDataLogAvatar(item) {
            const rawAvatar = item._LogAvatarSource;
            if (!rawAvatar || item.HistoryContentMode === "MetadataOnly") return;
            delete item._LogAvatarSource;
            const token = this._DataLogLoadToken;
            const identity = this.GetFormRelatedIdentity();
            const userId = item.AccountUserId || item.UserId;
            if (!userId) return;
            try {
                const url = await this.DiyCommon.GetUserAvatarUrl(rawAvatar, userId);
                if (!this._isDestroyed && token === this._DataLogLoadToken && identity === this.GetFormRelatedIdentity())
                    item.Avatar = url || "";
            } catch {
                // 私有文件可能已被替换或撤权，保留姓名首字，不影响正文及单条重试。
            }
        },
        GetFormRelatedData(relatedType, callback, extra = {}) {
            var self = this;
            // 新增时预分配的 Id 不代表主记录已落库；统一拦住旁路刷新和历史正文读取，
            // 避免把“尚未保存”误报为权限失败，同时结束等待中的回调。
            if (self.FormMode === "Add" || self.FormMode === "Insert" || self.DiyCommon.IsNull(self.TableRowId)) {
                callback?.({ Code: 0, _SkippedFormRelatedData: true });
                return;
            }
            var identity = self.GetFormRelatedIdentity();
            var parentFormEngineKey = (self.CurrentDiyTableModel && (self.CurrentDiyTableModel.Id || self.CurrentDiyTableModel.Name))
                || self.TableId
                || self.TableName;
            var param = {
                ...extra,
                RelatedType: relatedType,
                ParentFormEngineKey: parentFormEngineKey,
                ParentTableRowId: self.TableRowId,
                _SysMenuId: self.SysMenuId || (self.SysMenuModel && self.SysMenuModel.Id) || "",
                _TableChildAuth: self.TableChildAuth || undefined
            };
            // 只合并同一完整授权上下文中的在途读取，不缓存失败或历史正文，完成后仍可主动重读。
            var key = JSON.stringify([identity, param]);
            var pending = self._formRelatedRequests || (self._formRelatedRequests = new Map());
            var request = pending.get(key);
            if (request) {
                request.callbacks.push(callback);
                return;
            }
            request = { callbacks: [callback] };
            pending.set(key, request);
            var finish = function (result) {
                if (pending.get(key) !== request) return;
                pending.delete(key);
                // 异步详情 Promise 也必须结束；仅交付无正文的失效信号，各调用方再核归属。
                var response = !self._isDestroyed && identity === self.GetFormRelatedIdentity()
                    ? result : { Code: 0, _StaleFormRelatedData: true };
                request.callbacks.forEach(function (handler) {
                    // 每个等待者都必须结束；某个组件回调异常不能卡住同一读取的其它等待者。
                    try { handler(response); } catch (error) { console.error("关联数据回调处理失败", error); }
                });
            };
            try {
                self.DiyCommon.Post("/api/FormEngine/GetFormRelatedData", param, finish, function () {
                    finish({ Code: 0, Msg: "关联数据读取失败，请稍后重试。" });
                });
            } catch (error) {
                finish({ Code: 0, Msg: "关联数据读取失败，请稍后重试。" });
            }
        },
        LoadFormRelatedCounts() {
            var self = this;
            if (self.DiyCommon.IsNull(self.TableRowId)
                || self.FormMode == "Add"
                || self.FormMode == "Insert"
                || (self.CurrentDiyTableModel && !["EnableDataLog", "EnableDataComment", "EnableDataVersion"]
                    .some(name => [true, 1, "1", "true"].includes(self.CurrentDiyTableModel[name])))) {
                self.FormRelatedCounts = { DataLog: 0, DataComment: 0, DataVersion: 0 };
                return;
            }
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            self.GetFormRelatedData("Counts", function (result) {
                if (self._isDestroyed || identity !== (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]))) return;
                if (!result || result.Code != 1 || !result.Data) return;
                self.FormRelatedCounts = {
                    DataLog: Number(result.Data.DataLog) || 0,
                    // null 表示能力不可用，不能误报为“没有评论”。旧后端仍兼容数值计数。
                    DataComment: result.Data.DataComment === null ? null : Number(result.Data.DataComment) || 0,
                    DataVersion: Number(result.Data.DataVersion) || 0,
                    DataCommentUnavailableReason: result.DataAppend?.DataCommentUnavailableReason || "",
                    DataCommentUnavailableMessage: result.DataAppend?.DataCommentUnavailableMessage || "",
                    HistoryContentMode: result.DataAppend?.HistoryContentMode || ""
                };
            });
        },
        // ========== 加载数据评论（可重复调用） ==========
        LoadDataComment() {
            var self = this;
            if (!self.CurrentDiyTableModel || !self.CurrentDiyTableModel.EnableDataComment) {
                self.DataCommentListLoading = false;
                return;
            }
            self.GetCommentList();
        },
        LoadDataVersion() {
            var self = this;
            if (!self.CurrentDiyTableModel || !self.CurrentDiyTableModel.EnableDataVersion) {
                self.DataVersionList = [];
                self.DataVersionListLoading = false;
                return;
            }
            if (self.FormMode === "Add" || self.FormMode === "Insert" || self.DiyCommon.IsNull(self.TableRowId)) {
                self.DataVersionList = [];
                self.DataVersionListLoading = false;
                return;
            }

            var token = ++self._DataVersionLoadToken;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            var current = () => !self._isDestroyed && token === self._DataVersionLoadToken
                && identity === (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]));
            self.DataVersionListLoading = true;
            self.GetFormRelatedData(
                "DataVersion",
                function (result) {
                    if (!current()) return;
                    try {
                        if (result && result.Code == 1 && Array.isArray(result.Data)) {
                            result.Data.forEach(function (item) {
                                item.HistoryContentMode = result.DataAppend?.HistoryContentMode;
                                item.HistoryContentKind = result.DataAppend?.HistoryContentKind;
                                item.__RelatedRecordIdentity = identity;
                                if (item.HistoryContentMode === "MetadataOnly") delete item.Data;
                            });
                            self.DataVersionList = result.Data;
                            self.FormRelatedCounts.DataVersion = Number(result.DataCount ?? result.Data.length) || 0;
                        } else {
                            self.DataVersionList = [];
                            self.FormRelatedCounts.DataVersion = 0;
                        }
                    } finally {
                        if (current()) self.DataVersionListLoading = false;
                    }
                }
            );
        },
        _beginFieldFormOpen() {
            var self = this;
            self._clearFieldFormInitTimer();
            self.ClosingFieldForm = false;
            self._fieldFormOpenToken = (self._fieldFormOpenToken || 0) + 1;
            formTrace("diy-form-full:begin-open", {
                tableId: self.TableId,
                tableName: self.TableName,
                token: self._fieldFormOpenToken
            });
            return self._fieldFormOpenToken;
        },
        _cancelFieldFormOpen() {
            var self = this;
            self._clearFieldFormInitTimer();
            self._fieldFormOpenToken = (self._fieldFormOpenToken || 0) + 1;
            // 关闭后在途菜单/关联读取只能结束等待者，不得写回已关闭或重新打开的表单。
            self._sysMenuCloseGeneration = (self._sysMenuCloseGeneration || 0) + 1;
            self._sysMenuOpeningRowId = undefined;
            self._pendingDrawerContext = null;
            if (self.ListFormOpen) self._getFieldFormRef?.()?.CancelPendingFormLoad?.();
            self.ListFormOpen = null;
            self.BtnLoading = false;
        },
        _clearFieldFormInitTimer() {
            var self = this;
            if (self._fieldFormInitTimer) {
                try { clearTimeout(self._fieldFormInitTimer); } catch (e) {}
                self._fieldFormInitTimer = null;
            }
        },
        _getFieldFormRef() {
            var self = this;
            var fieldForm = self.$refs && (self.$refs.fieldForm || self.$refs.fieldFormPage);
            if (Array.isArray(fieldForm)) {
                fieldForm = fieldForm[0];
            }
            return fieldForm;
        },
        _initFieldFormWhenReady(options) {
            var self = this;
            options = options || {};
            var token = options.token || self._fieldFormOpenToken;
            var formMode = options.formMode;
            var isOpenWorkFlowForm = options.isOpenWorkFlowForm;
            var wfParam = options.wfParam;
            var dialogId = options.dialogId;
            var source = options.source || 'Form';

            self._clearFieldFormInitTimer();
            self.CloseFormNeedConfirm = false;
            formTrace("diy-form-full:init-when-ready-start", {
                tableId: self.TableId,
                tableName: self.TableName,
                token: token,
                formMode: formMode,
                source: source
            });

            var retryCount = 0;
            var maxRetries = 60;
            var retryInterval = 50;

            var tryInitFieldForm = function() {
                if (self._isDestroyed || token !== self._fieldFormOpenToken) {
                    self._fieldFormInitTimer = null;
                    return;
                }
                if ((dialogId === 'ShowFieldForm' && !self.ShowFieldForm) || (dialogId === 'ShowFieldFormDrawer' && !self.ShowFieldFormDrawer)) {
                    self._fieldFormInitTimer = null;
                    self.BtnLoading = false;
                    return;
                }

                var fieldForm = self._getFieldFormRef();
                if (fieldForm && typeof fieldForm.Init === 'function') {
                    self._clearFieldFormInitTimer();
                    formTrace("diy-form-full:field-form-init", {
                        tableId: self.TableId,
                        tableName: self.TableName,
                        token: token,
                        retryCount: retryCount,
                        source: source
                    });
                    fieldForm.Init(true, async function (callbackValue) {
                        if (self._isDestroyed || token !== self._fieldFormOpenToken) {
                            return;
                        }
                        if (callbackValue && callbackValue.CurrentRowModel) {
                            self.CurrentRowModel = callbackValue.CurrentRowModel;
                            var V8 = callbackValue.V8;
                            await self.HandlerBtnsAsync(self.SysMenuModel.FormBtns, self.CurrentRowModel, V8);
                        }
                        self.BtnLoading = false;
                    });
                    if (isOpenWorkFlowForm == true) {
                        if (self.DiyCommon.IsNull(wfParam)) { wfParam = { WorkType: "ViewWork" }; }
                        wfParam.FormMode = formMode;
                        self.InitWorkFlow(wfParam);
                    }
                    return;
                }

                retryCount++;
                if (retryCount < maxRetries) {
                    self._fieldFormInitTimer = setTimeout(tryInitFieldForm, retryInterval);
                } else {
                    self._fieldFormInitTimer = null;
                    self.BtnLoading = false;
                    console.error('[DiyFormFull] ' + source + ' fieldForm ref 在 ' + (maxRetries * retryInterval) + 'ms 后仍不存在');
                }
            };

            self.$nextTick(tryInitFieldForm);
        },
        // ========== 抽屉打开动画完成后初始化表单 ==========
        onDrawerOpened() {
            var self = this;
            if (!self._pendingDrawerContext) return;
            var formMode = self._pendingDrawerContext?.formMode;
            var isOpenWorkFlowForm = self._pendingDrawerContext?.isOpenWorkFlowForm;
            var wfParam = self._pendingDrawerContext?.wfParam;
            var token = self._pendingDrawerContext?.token || self._fieldFormOpenToken;

            self._initFieldFormWhenReady({
                token: token,
                formMode: formMode,
                isOpenWorkFlowForm: isOpenWorkFlowForm,
                wfParam: wfParam,
                dialogId: 'ShowFieldFormDrawer',
                source: 'Drawer'
            });

            self._pendingDrawerContext = null;
        },
        ReleaseClosedFormData() {
            // 外壳随菜单保活。内容销毁后也要解除对详情、字段和整页记录列表的引用。
            this.CurrentRowModel = {};
            this.CurrentDiyTableModel = {};
            this.DiyFieldList = [];
            this.DiyTableRowList = [];
            this.RecordNavigatorContext = {};
            this.SysMenuModel = {};
            this.ParentV8_Data = null;
            this.DataAppend = {};
            this.FormWF = {};
            this.FieldFormDefaultValues = {};
            this.DraftList = [];
            this.DraftListLoading = false;
            this.ShowDraftDialog = false;
            this.CurrentDraftId = "";
            this._sysMenuModelIdentity = null;
            this.ResetFormRelatedData?.();
        },
        ReleaseClosedFieldFormOverlay() {
            // v-if 卸载可以跳过 Element Plus 的 closed 事件。可见状态关闭后统一清理，并核对新一轮 Init。
            if (this.HasFieldFormOverlay || this._fieldFormOverlayInitToken !== this._formFullInitRequestToken) return;
            this._cancelFieldFormOpen();
            this.ResetWorkflowFieldPermissions();
            this.WebosFormMaximized = false;
            this.WebosFormMinimized = false;
            this.showMobileFabMenu = false;
            this.ReleaseClosedFormData();
            this.CloseFormNeedConfirm = false;
            this.OpenDiyFormWorkFlow = false;
            this.OpenDiyFormWorkFlowType = {};
            this.StartWorkSubmited = false;
            this._cleanupDialogPopstate();
            this._cleanupDrawerPopstate();
        },
        // ========== 清理移动端Drawer返回键拦截 ==========
        // Fix 2026-04-28：仅在全局堆栈为空时才卸载全局 popstate 处理器与重置保护计数，
        // 否则会误伤其它仍处于打开状态的 drawer/diy-form-full 实例（嵌套或并存场景）。
        _cleanupDrawerPopstate() {
            var self = this;
            try {
                // 先把本实例残留在全局堆栈中的项移除（防御性清理；正常 close 流程已处理）
                try {
                    if (window.__microi_drawer_stack && window.__microi_drawer_stack.length) {
                        for (var i = window.__microi_drawer_stack.length - 1; i >= 0; i--) {
                            var it = window.__microi_drawer_stack[i];
                            if (it && it.owner === self) {
                                window.__microi_drawer_stack.splice(i, 1);
                            }
                        }
                    }
                } catch (e) {}
                // 仅当全局堆栈已清空时，才卸载全局处理器与重置全局保护标志
                try {
                    if (!window.__microi_drawer_stack || window.__microi_drawer_stack.length === 0) {
                        if (window.__microi_drawer_popstate_handler) {
                            try { window.removeEventListener('popstate', window.__microi_drawer_popstate_handler); } catch (e) {}
                            window.__microi_drawer_popstate_handler = null;
                        }
                        try { window.__microi_drawer_stack = []; } catch (e) {}
                        // 仅在 dialog 堆栈也为空时才重置共享的保护/忽略标志，避免影响仍打开的 dialog
                        if (!window.__microi_dialog_stack || window.__microi_dialog_stack.length === 0) {
                            try { window.__microi_protected_count = 0; } catch (e) {}
                            try { window.__microi_ignore_pop = false; } catch (e) {}
                        }
                    }
                } catch (e) {}
                // 清理本组件内的记录（仅本实例，安全）
                if (self._drawerStack) { self._drawerStack = []; }
                if (self._drawerHandlers) { self._drawerHandlers = {}; }
                if (self._currentDrawerInstanceIds) { self._currentDrawerInstanceIds = []; }
            } catch (e) {}
        },
        // ========== 清理移动端Dialog返回键拦截 ==========
        // Fix 2026-04-28：同上，避免误清空仍存活的兄弟/嵌套 dialog 实例的全局堆栈。
        _cleanupDialogPopstate() {
            var self = this;
            try {
                try {
                    if (window.__microi_dialog_stack && window.__microi_dialog_stack.length) {
                        for (var j = window.__microi_dialog_stack.length - 1; j >= 0; j--) {
                            var dit = window.__microi_dialog_stack[j];
                            if (dit && dit.owner === self) {
                                window.__microi_dialog_stack.splice(j, 1);
                            }
                        }
                    }
                } catch (e) {}
                try {
                    if (!window.__microi_dialog_stack || window.__microi_dialog_stack.length === 0) {
                        if (window.__microi_dialog_popstate_handler) {
                            try { window.removeEventListener('popstate', window.__microi_dialog_popstate_handler); } catch (e) {}
                            window.__microi_dialog_popstate_handler = null;
                        }
                        try { window.__microi_dialog_stack = []; } catch (e) {}
                        if (!window.__microi_drawer_stack || window.__microi_drawer_stack.length === 0) {
                            try { window.__microi_protected_count = 0; } catch (e) {}
                            try { window.__microi_ignore_pop = false; } catch (e) {}
                        }
                    }
                } catch (e) {}
                if (self._dialogStack) { self._dialogStack = []; }
                if (self._dialogHandlers) { self._dialogHandlers = {}; }
                if (self._currentDialogInstanceIds) { self._currentDialogInstanceIds = []; }
            } catch (e) {}
        },
        // ========== 获取表单宽度 ==========
        GetOpenFormWidth() {
            var self = this;
            if (self.diyStore.IsPhoneView) {//self.DiyCommon.GetPageBodyClientWH().Width < 768
                return "100%";
            }
            if (self.Width) {
                return self.Width;
            }

            var result = self.DiyCommon.IsNull(self.CurrentDiyTableModel.FormOpenWidth) ? "80%" : self.CurrentDiyTableModel.FormOpenWidth;
            return result;
        },
        IsWebosWindowDialog() {
            var runtime = this.$webosWindow;
            return runtime?.active === true
                && ["macos", "windows"].includes(String(runtime?.platform || "").toLowerCase());
        },
        IsWebosWindowMaximized() {
            return this.IsWebosWindowDialog() && this.WebosFormMaximized === true;
        },
        WebosMinimizeFormWindow() {
            if (!this.IsWebosWindowDialog()) return;
            this.WebosFormMinimized = true;
        },
        WebosToggleMaximizeFormWindow() {
            if (!this.IsWebosWindowDialog()) return;
            this.WebosFormMinimized = false;
            this.WebosFormMaximized = !this.WebosFormMaximized;
        },
        WebosRestoreFormWindow() {
            if (!this.IsWebosWindowDialog()) return;
            this.WebosFormMinimized = false;
            this.$nextTick(() => {
                const dialogs = document.querySelectorAll('.diy-form-modern-dialog');
                dialogs[dialogs.length - 1]?.focus?.();
            });
        },
        GetOpenFormStyle() {
            var self = this;
            if (self.diyStore.IsPhoneView) {
                return {};
            }
            var height = self.ResolvedDialogHeight || resolveFormDialogHeight({ height: self.Height, table: self.CurrentDiyTableModel, fields: self.DiyFieldList });
            // 百分比相对视口，不让overlay内容反过来决定百分比父高；大高度仍限制在可见窗口。
            if (height.endsWith('%')) height = height.slice(0, -1) + 'vh';
            return { height: height, maxHeight: 'calc(100dvh - 32px)' };
        },
        // ========== zhy生成实例ID ==========
        _generateInstanceId(prefix) {
            var self = this;
            var t = Date.now().toString(36);
            var r = Math.random().toString(36).slice(2, 8);
            return (prefix ? prefix + '_' : '') + t + '_' + r;
        },
        GetOpenTitleIcon() {
            var self = this;
            if (self.UseViewSchemaDetail) {
                return "far fa-eye";
            }
            return self.CurrentRowModel?.Id || self.GetListFormPreviewTitle?.() ? "far fa-edit" : "fas fa-plus";
        },
        GetOpenRecordTitleFields() {
            var self = this;
            var candidates = [
                self.SysMenuModel && self.SysMenuModel.SelectFields,
                self.FieldFormSelectFields,
                self.ShowDiyFieldList
            ];
            for (var index = 0; index < candidates.length; index++) {
                if (Array.isArray(candidates[index]) && candidates[index].length > 0) {
                    return candidates[index];
                }
            }
            return Array.isArray(self.DiyFieldList) ? self.DiyFieldList : [];
        },
        GetOpenRecordTitleValue() {
            return getFormRecordDisplayTitle(
                this.CurrentRowModel || {},
                this.GetOpenRecordTitleFields(),
                this.DiyFieldList || []
            ) || this.GetWorkspaceRecordLabel?.(this.CurrentRowModel || {}) || "";
        },
        GetOpenTitleSuffix() {
            var self = this;
            var hasRecord = !self.DiyCommon.IsNull(self.CurrentRowModel)
                && !self.DiyCommon.IsNull(self.CurrentRowModel.Id);
            var recordTitle = hasRecord ? self.GetOpenRecordTitleValue() : self.GetListFormPreviewTitle?.();
            var tableTitle = self.DiyCommon.IsNull(self.CurrentDiyTableModel)
                || self.DiyCommon.IsNull(self.CurrentDiyTableModel.Description)
                ? ""
                : String(self.CurrentDiyTableModel.Description);
            return String(recordTitle || tableTitle);
        },
        GetOpenTitle() {
            var self = this;
            var effectiveMode = self.UseViewSchemaDetail
                ? "View"
                : (["Add", "Insert"].includes(self.FormMode) ? "Add" : self.FormMode);
            var modeTitle = self.$t("Msg." + normalizeFormOpenMode(effectiveMode, self.TableRowId));
            var suffix = self.GetOpenTitleSuffix();
            return modeTitle + (suffix ? " - " + suffix : "");
        },
        // ========== 判断右侧面板是否显示 ==========
        ShowFormRight() {
            var self = this;
            if (self.OpenDiyFormWorkFlow) {
                return true;
            }
            if (self.CurrentDiyTableModel.EnableDataLog && self.isCheckDataLog) {
                return true;
            }
            if (self.CurrentDiyTableModel.EnableDataComment) {
                return true;
            }
            if (self.CurrentDiyTableModel.EnableDataVersion) {
                return true;
            }
            return false;
        },
        // ========== 关闭表单 ,zhy加了isPopstate，根据 isPopstate 决定是否回退历史，移动端不回退==========
        async CloseFieldForm(dialogId, actionType, tableRowId, isForceClose, isPopstate) {
            var self = this;
            if (self.FormMode == "View" || self.CloseFormNeedConfirm == false || isForceClose) {
                await self.CloseFieldFormHandler(dialogId, actionType, tableRowId, isPopstate);
            } else {
                self.DiyCommon.OsConfirm(self.$t("Msg.ConfirmClose") + "？", async function () {
                    await self.CloseFieldFormHandler(dialogId, actionType, tableRowId, isPopstate);
                });
            }
        },
        TrackDetailClose(tableRowId) {
            var self = this;
            try {
                var rowId = tableRowId || self.TableRowId || self.CurrentRowModel?.Id || "";
                if (self.DiyCommon.IsNull(rowId)) return;
                var table = self.CurrentDiyTableModel?.Name || self.DiyTableModel?.Name || self.TableName || "";
                var key = table + "|" + rowId;
                self._auditClosedRows = self._auditClosedRows || {};
                if (self._auditClosedRows[key]) return;
                self._auditClosedRows[key] = true;
                setTimeout(function () { try { delete self._auditClosedRows[key]; } catch (e) {} }, 2000);
                self.DiyCommon.UserBehaviorSignal({ Action: "DetailClose", Table: table, RowId: rowId }, true);
            } catch (e) {}
        },
        async CloseFieldFormHandler(dialogId, actionType, tableRowId, isPopstate) {
            var self = this;
            const hadPendingRecord = !!self.ListFormOpen;
            self.ClosingFieldForm = true;
            self.TrackDetailClose(tableRowId);
            self._cancelFieldFormOpen();
            const closeToken = self._fieldFormOpenToken;
            const initToken = self._formFullInitRequestToken;
            const isCurrentClose = () => closeToken === self._fieldFormOpenToken && initToken === self._formFullInitRequestToken;
            // 退出 V8 可能异步等待；关闭完成前保留当前限制，只作废旧节点回调。
            self.WorkflowInitToken = (self.WorkflowInitToken || 0) + 1;
            // 移动端关闭Drawer时：如果是通过代码关闭（非popstate触发），需要回退pushState推入的历史记录
                        // if (dialogId === 'ShowFieldFormDrawer' && self._drawerPopstateHandler) {
                        //     // 先移除监听，避免history.back()触发的popstate再次执行关闭
                        //     window.removeEventListener('popstate', self._drawerPopstateHandler);
                        //     self._drawerPopstateHandler = null;
                        //     window.history.back();
                        // }
                        // // 移动端关闭Dialog时：同上
                        // if (dialogId === 'ShowFieldForm' && self._dialogPopstateHandler) {
                        //     window.removeEventListener('popstate', self._dialogPopstateHandler);
                        //     self._dialogPopstateHandler = null;
                        //     window.history.back();
                        // }

            // zhy如果是通过代码关闭（非 popstate 触发），需要移除对应实例的监听并回退历史
            try {
                // Drawer 模式：从全局堆栈中移除对应的项；若移除后堆栈为空，则卸载全局处理器并消费历史（programmatic close 最后一个）
                if (dialogId === 'ShowFieldFormDrawer' && self.diyStore.IsPhoneView) {
                    var myId = null;
                    try {
                        if (self._currentDrawerInstanceIds && self._currentDrawerInstanceIds.length) {
                            myId = self._currentDrawerInstanceIds.pop();
                        }
                    } catch (e) {}
                    //移除顶部抽屉
                    try {
                        if (window.__microi_drawer_stack && window.__microi_drawer_stack.length) {
                            for (var i = window.__microi_drawer_stack.length - 1; i >= 0; i--) {
                                var it = window.__microi_drawer_stack[i];
                                if (!it) { continue; }
                                if (it.owner === self || (myId && it.id === myId)) {
                                    window.__microi_drawer_stack.splice(i, 1);
                                    break;
                                }
                            }
                        }
                        if (!window.__microi_drawer_stack || window.__microi_drawer_stack.length === 0) {
                            try { if (window.__microi_drawer_popstate_handler) { window.removeEventListener('popstate', window.__microi_drawer_popstate_handler); window.__microi_drawer_popstate_handler = null; } } catch (e) {}
                            try { window.__microi_drawer_stack = []; } catch (e) {}
                            // 仅在非 popstate（即程序化）场景下，回退历史以消费先前 pushState
                            try {
                                if (!isPopstate && window.history && window.history.length) {
                                    // 程序化回退：消费一个保护计数并设忽略标志，防止由 history.back 触发的 popstate 再次关闭
                                    try { window.__microi_protected_count = Math.max(0, (window.__microi_protected_count || 0) - 1); } catch (e) {}
                                    try { window.__microi_ignore_pop = true; } catch (e) {}
                                    try { window.history.back(); } catch (e) {}
                                }
                            } catch (e) {}
                        }
                    } catch (e) {}
                }

                // Dialog 模式：同理处理全局 dialog 堆栈
                if (dialogId === 'ShowFieldForm' && self.diyStore.IsPhoneView) {
                    var myDialogId = null;
                    try {
                        if (self._currentDialogInstanceIds && self._currentDialogInstanceIds.length) {
                            myDialogId = self._currentDialogInstanceIds.pop();
                        }
                    } catch (e) {}
                    try {
                        if (window.__microi_dialog_stack && window.__microi_dialog_stack.length) {
                            for (var j = window.__microi_dialog_stack.length - 1; j >= 0; j--) {
                                var dit = window.__microi_dialog_stack[j];
                                if (!dit) { continue; }
                                if (dit.owner === self || (myDialogId && dit.id === myDialogId)) {
                                    window.__microi_dialog_stack.splice(j, 1);
                                    break;
                                }
                            }
                        }
                        if (!window.__microi_dialog_stack || window.__microi_dialog_stack.length === 0) {
                            try { if (window.__microi_dialog_popstate_handler) { window.removeEventListener('popstate', window.__microi_dialog_popstate_handler); window.__microi_dialog_popstate_handler = null; } } catch (e) {}
                            try { window.__microi_dialog_stack = []; } catch (e) {}
                            try {
                                if (!isPopstate && window.history && window.history.length) {
                                    try { window.__microi_protected_count = Math.max(0, (window.__microi_protected_count || 0) - 1); } catch (e) {}
                                    try { window.__microi_ignore_pop = true; } catch (e) {}
                                    try { window.history.back(); } catch (e) {}
                                }
                            } catch (e) {}
                        }
                    } catch (e) {}
                }
            } catch (e) {}
            if (!hadPendingRecord && self.$refs.fieldForm) {
                await self.$refs.fieldForm.FormOutAction(actionType, "Close", tableRowId, null);
            }

            if (!isCurrentClose()) return;
            if (self.$refs.fieldForm) {
                self.$refs.fieldForm.SetDiyTableRowModelFinish(false);
            }
            self.$nextTick(function () {
                if (!isCurrentClose()) return;
                if (self.$refs.fieldForm) {
                    self.$refs.fieldForm.Clear();
                }
                if (!self.DiyCommon.IsNull(dialogId)) {
                    self[dialogId] = false;
                }
                self.$nextTick(function () {
                    if (!isCurrentClose()) return;
                    self.CurrentRowModel = {};
                    self.CloseFormNeedConfirm = false;
                });
            });
        },
        // ========== 页面模式专用方法 ==========

        /**
         * Page模式下重新初始化表单（销毁旧的 DiyForm 并重建）
         * 通过清空 TableRowId 使 v-if 条件为 false，销毁整个 DiyForm 组件树（包括子表），
         * 然后在下一个 tick 重新设置参数，触发 DiyForm 重新创建和初始化。
         */
        reinitPageForm() {
            var self = this;
            self._formFullInitRequestToken = (self._formFullInitRequestToken || 0) + 1;
            var initRequestToken = self._formFullInitRequestToken;
            // 清空 TableRowId，通过 v-if="TableId && TableRowId" 销毁 DiyForm 组件树
            self.TableRowId = '';
            self.CurrentDraftId = "";
            self.CallbackSetFormDataFinish = false;
            self.CallbackSetDiyTableModelFinish = false;

            self.$nextTick(async function () {
                // 重新从路由参数读取
                self.TableId = self.$route.params.TableId;
                self.FormMode = self.$route.query.FormMode;
                self.SysMenuId = self.$route.query.SysMenuId || self.$route.query.Id || (self.$route.meta ? (self.$route.meta.Id || self.$route.meta.SysMenuId) : "");
                self.FieldFormDefaultValues = self.ParseRouteDefaultValues(self.$route);
                self._sysMenuOpeningRowId = self.$route.params.TableRowId || "";
                var menuIdentity = self.GetSysMenuModelIdentity();
                await self.EnsureSysMenuModel();
                if (self._isDestroyed || initRequestToken !== self._formFullInitRequestToken
                    || menuIdentity !== self.GetSysMenuModelIdentity()) return;

                var newTableRowId = self.$route.params.TableRowId;
                if (newTableRowId) {
                    self.TableRowId = newTableRowId;
                    self._sysMenuOpeningRowId = undefined;
                } else if (self.FormMode === 'Add' || self.FormMode === 'Insert') {
                    self.DiyCommon.PostAsync("/api/FormEngine/NewGuid").then(guidResult => {
                        if (guidResult.Code == 1) {
                            self.TableRowId = guidResult.Data;
                        }
                    });
                }
            });
        },
        Go_1() {
            var self = this;
            // 标记需要重新初始化，以便 keep-alive 重新激活时能正确重置表单状态
            self._needsReinit = true;
            if (!self.diyStore.IsPhoneView) {
                self.tagsViewStore.delView(self.$route);
            }
            self.$router.go(-1);
        },
        GotoEdit() {
            var self = this;
            if (self.ListFormOpen || self.ListFormPagePending) return;
            self.FormMode = 'Edit';
            self.$nextTick(function () {
                // FormMode变化后DiyForm会自动响应
            });
        },
        // ========== 页面模式专用：获取标题（带标签页标题更新） ==========
        GetOpenTitlePage() {
            var self = this;
            var effectiveFormMode = self.UseViewSchemaDetail ? "View" : self.FormMode;
            var result = effectiveFormMode ? self.GetOpenTitle() : "";
            if (effectiveFormMode) {
                if ((self.CallbackSetFormDataFinish && self.CallbackSetDiyTableModelFinish) || (effectiveFormMode == "Add" && self.CallbackSetDiyTableModelFinish)) {
                    var item = self.tagsViewStore.visitedViews.filter((item) => item.fullPath == self.$route.fullPath);
                    if (item.length > 0) {
                        item[0].title = result;
                    }
                }
            }
            return result;
        }
    }
};
