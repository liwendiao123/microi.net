
import { ElMessageBox } from "element-plus";

export default {
    methods: {
        // ========== 保存表单（以diy-table.vue为准） ==========
        async SaveDiyTableCommon(param, savedType) {
            var self = this;
            if (self.BtnLoading == true || self.ListFormOpen) {
                return;
            }
            var isClose = false;
            if (typeof param == "boolean") {
                isClose = param;
            } else if (!self.DiyCommon.IsNull(param)) {
                if (!self.DiyCommon.IsNull(param.CloseForm)) {
                    isClose = param.CloseForm;
                }
                if (!self.DiyCommon.IsNull(param.SavedType)) {
                    savedType = param.SavedType;
                }
            }

            self.BtnLoading = true;

            var formParam = {
                FormMode: self.FormMode,
                TableRowId: self.TableRowId,
                SavedType: savedType,
                SaveLoading: self.BtnLoading,
                Callback: param && param.Callback ? param.Callback : undefined
            };

            self.$refs.fieldForm.FormSubmit(formParam, async function (isSccuess, formData, outFormV8Result) {
                if (isSccuess === true) {
                    var formModeAfter = formParam.FormMode;
                    if (formParam.SavedType == "Update" || formParam.SavedType == "Edit") {
                        formModeAfter = "Edit";
                    } else if (formParam.SavedType == "Insert" || formParam.SavedType == "Add") {
                        formModeAfter = "Add";
                    } else if (formParam.SavedType == "View") {
                        formModeAfter = "View";
                    }

                    self.FormMode = formModeAfter;
                    self.TableRowId = formParam.TableRowId;
                    self.BtnLoading = formParam.SaveLoading;
                    await self.DeleteCurrentDraftAfterSave();

                    if (isClose === true && (!outFormV8Result || outFormV8Result.Result !== false)) {
                        self.ShowFieldForm = false;
                        self.ShowFieldFormDrawer = false;
                    } else {
                        //刷新子表
                        self.$refs.fieldForm.RefreshAllChildTable();
                        self.RefreshFormRelatedDataAfterSave();
                    }

                    self.$emit("CallbackGetDiyTableRow", formParam);

                    self.$nextTick(function () {
                        if (formParam.Callback) {
                            formParam.Callback();
                        }
                    });
                } else {
                    self.BtnLoading = false;
                }
            });
        },
        RefreshFormRelatedDataAfterSave() {
            // 保存并新增已切到下一条临时 Id，继续暂停；保留当前已保存记录时再刷新。
            if (this.FormMode === "Add" || this.FormMode === "Insert" || this.DiyCommon.IsNull(this.TableRowId)) return;
            var identity = this.GetFormRelatedIdentity();
            this.$nextTick(() => {
                // 关闭、重开或切记录后的旧保存回调不能读取另一张表单。
                if (this._isDestroyed || identity !== this.GetFormRelatedIdentity()) return;
                this.LoadFormRelatedCounts();
                this.LoadDataLog();
                this.LoadDataComment();
                this.LoadDataVersion();
            });
        },
        // ========== 删除行 ==========
        DelDiyTableRow(rowModel, dialogId) {
            var self = this;
            if (self.ListFormOpen || self.ListFormPagePending) return;
            var title = "";

            var fieldModel = self.ShowDiyFieldList && self.ShowDiyFieldList[0];
            if (fieldModel && !self.DiyCommon.IsNull(fieldModel.Config) && !self.DiyCommon.IsNull(fieldModel.Config.SelectLabel)) {
                try {
                    title = JSON.parse(rowModel[fieldModel.Name])[fieldModel.Config.SelectLabel];
                } catch (error) {
                    title = rowModel[fieldModel.Name];
                }
            } else {
                if (fieldModel) {
                    title = rowModel[fieldModel.Name];
                }
            }
            self.DiyCommon.OsConfirm(self.$t("Msg.ConfirmDelTo") + "【" + title + "】？", async function () {
                if (rowModel._IsInTableAdd === true) {
                    var tIndex = 0;
                    self.DiyTableRowList.forEach((element) => {
                        if (element.Id == rowModel.Id) {
                            self.DiyTableRowList.splice(tIndex, 1);
                        }
                        tIndex++;
                    });
                    return;
                }

                var v8Result = await self.FormSubmitAction("Delete", rowModel.Id, rowModel);
                if (v8Result === false || (v8Result && (v8Result.Code === 0 || (v8Result.Code && v8Result.Code != 1)))) {
                    if (v8Result && v8Result.Msg) {
                        self.DiyCommon.Tips(v8Result.Msg, false);
                    }
                    return;
                }
                var param = {
                    TableId: self.TableId,
                    _TableRowId: rowModel.Id,
                    _TableChildAuth: self.TableChildAuth
                };

                var url = self.DiyApi.DelDiyTableRow;
                if (!self.DiyCommon.IsNull(self.CurrentDiyTableModel.ApiReplace) && !self.DiyCommon.IsNull(self.CurrentDiyTableModel.ApiReplace.Delete)) {
                    url = self.DiyCommon.RepalceUrlKey(self.CurrentDiyTableModel.ApiReplace.Delete);
                }
                var activityPlan = self.CreateRecordActivityPlan?.({ action: 'Delete', rowId: rowModel.Id, formData: rowModel });
                var pendingDeletes = self._RecordActivityDeletes || (self._RecordActivityDeletes = new Set());
                var deleteKey = JSON.stringify([self.TableId, rowModel.Id]);
                if (pendingDeletes.has(deleteKey)) return;
                pendingDeletes.add(deleteKey);
                if (activityPlan && self.HasRecordActivityEvents(activityPlan, 'BeforeClient')) {
                    var activityBefore = await self.RunRecordActivityBefore(activityPlan);
                    if (Number(activityBefore.Code) !== 1) {
                        pendingDeletes.delete(deleteKey);
                        if (activityPlan.current() && activityBefore.Msg) self.DiyCommon.Tips(activityBefore.Msg, false);
                        return;
                    }
                    try { self.ApplyRecordActivityDrafts(activityPlan, param); }
                    catch (error) { pendingDeletes.delete(deleteKey); self.DiyCommon.Tips(error.message, false); return; }
                }
                if (activityPlan && !activityPlan.current()) { pendingDeletes.delete(deleteKey); return; }
                self.DiyCommon.Post(url, param, async function (result) {
                    try {
                    if (activityPlan && !activityPlan.current()) return;
                    if (self.DiyCommon.Result(result)) {
                        if (activityPlan) await self.RunRecordActivityAfter(activityPlan, result);
                        if (activityPlan && !activityPlan.current()) return;
                        await self.FormOutAction("Delete", "Delete", rowModel.Id, null, rowModel);
                        self.DiyCommon.Tips(self.$t("Msg.Success"));

                        if (dialogId) {
                            self.$nextTick(function () {
                                if (!self.DiyCommon.IsNull(dialogId)) {
                                    self[dialogId] = false;
                                }
                            });
                        }

                        self.GetDiyTableRow();
                        self.$emit("CallbackGetDiyTableRow", {});
                    }
                    } finally { pendingDeletes.delete(deleteKey); }
                }, function () { pendingDeletes.delete(deleteKey); });
            });
        },
        // ========== 回调函数 ==========
        CallbackFormSubmit(param) {
            var self = this;
            self.SaveDiyTableCommon(param);
        },
        CallbackGetDiyField(diyFieldList) {
            var self = this;
            self.DiyFieldList = diyFieldList || [];
            self.ListFormOpen = null;
        },
        CallbackSetDiyTableModel(model) {
            var self = this;
            self.CurrentDiyTableModel = model;
        },
        CallbackRefreshTable(param) {
            var self = this;
            // DiyForm 内的 V8.RefreshTable 需要继续转发给持有实际列表的父组件。
            self.$emit("CallbackGetDiyTableRow", param || {});
        },
        CallbackParentFormSubmit(param) {
            var self = this;
            self.$emit("CallbackParentFormSubmit", param);
        },
        CallbackReloadForm(row, type) {
            var self = this;
            self.OpenDetail(row, type);
        },
        CallbackHideFormBtn(btn) {
            var self = this;
            self["Show" + btn + "Btn"] = false;
        },
        CallbackFormValueChange(field, value) {
            var self = this;
            if (self.FormMode !== "View") {
                self.CloseFormNeedConfirm = true;
            }
        },
        CallbackFormClose() {
            var self = this;
            if (self.ShowFieldForm == true) {
                self.CloseFieldForm("ShowFieldForm", "Close", self.TableRowId, true);
            } else if (self.ShowFieldFormDrawer == true) {
                self.CloseFieldForm("ShowFieldFormDrawer", "Close", self.TableRowId, true);
            }
        },
        ShowTableChildHideField(fieldName, fields) {
            var self = this;
            self.$emit("CallbackShowTableChildHideField", fieldName, fields);
        },
        SearchAppendFunc(val) {
            var self = this;
            // 此组件中不支持搜索追加
        },
        SetV8SearchModel(val) {
            var self = this;
            // 此组件中不支持搜索设置
        },
        GetDiyTableRow(param) {
            var self = this;
            self.$emit("CallbackGetDiyTableRow", param || {});
        },
        // ========== 提交评论（diy-table.vue有此功能）==========
        async SubmitComment() {
            var self = this;
            if (self.BtnLoading) return;
            if (self.FormRelatedCounts?.DataCommentUnavailableReason) {
                self.DiyCommon.Tips(self.FormRelatedCounts.DataCommentUnavailableMessage || "当前评论功能暂不可用。", false);
                return;
            }
            if (self.DiyCommon.IsNull(self.CommentContent)) {
                self.DiyCommon.Tips(self.$t("Msg.EnterCommentContent"), false);
                return;
            }
            var identity = JSON.stringify([self.TableId, self.TableRowId, self.CommentContent, self.ReplyComment?.Id || ""]);
            // 网络失败保留同一提交标识，由数据库主键去重；用户改内容后才产生新标识。
            if (self._CommentSubmission?.identity !== identity) {
                self._CommentSubmission = { identity, id: self.DiyCommon.NewGuid() };
            }
            var submitData = {
                ParentFormEngineKey: self.CurrentDiyTableModel?.Id || self.TableId || self.TableName,
                ParentTableRowId: self.TableRowId,
                _SysMenuId: self.SysMenuId || self.SysMenuModel?.Id || "",
                Content: self.CommentContent,
                RequestId: self._CommentSubmission.id
            };
            if (self.ReplyComment && self.ReplyComment.Id) {
                submitData.ParentCommentId = self.ReplyComment.Id;
            }
            self.BtnLoading = true;
            var recordIdentity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            var activityPlan = self.CreateRecordActivityPlan?.({ action: 'Comment', rowId: self.TableRowId,
                comment: { Content: submitData.Content, ParentCommentId: submitData.ParentCommentId || '' }, requestId: submitData.RequestId });
            if (activityPlan && self.HasRecordActivityEvents(activityPlan, 'BeforeClient')) {
                var activityBefore = await self.RunRecordActivityBefore(activityPlan);
                if (Number(activityBefore.Code) !== 1) {
                    if (activityPlan.current()) {
                        self.BtnLoading = false;
                        if (activityBefore.Msg) self.DiyCommon.Tips(activityBefore.Msg, false);
                    }
                    return;
                }
                try { self.ApplyRecordActivityDrafts(activityPlan, submitData); }
                catch (error) { self.BtnLoading = false; self.DiyCommon.Tips(error.message, false); return; }
            }
            if (activityPlan && !activityPlan.current()) return;
            self.DiyCommon.Post(
                "/api/FormEngine/AddFormComment",
                submitData,
                async function (result) {
                    if (self._isDestroyed || recordIdentity !== (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]))) return;
                    if (activityPlan && !activityPlan.current()) return;
                    if (result.Code == 1) {
                        self._CommentSubmission = null;
                        self.CommentContent = "";
                        self.ReplyComment = null;
                        self.GetCommentList();
                        if (activityPlan) await self.RunRecordActivityAfter(activityPlan, result);
                    } else self.DiyCommon.Tips(result.Msg || "评论提交失败，请稍后重试。", false);
                    if (!activityPlan || activityPlan.current()) self.BtnLoading = false;
                },
                function () {
                    if (!activityPlan || activityPlan.current()) self.BtnLoading = false;
                }
            );
        },
        GetCommentAuthor(comment) {
            if (!comment) return "用户";
            return comment.Title || comment.UserName || comment.CreateUserName || comment.CreateUser || comment.UserId || "用户";
        },
        GetCommentPlainText(content) {
            if (content === null || content === undefined) return "";
            var text = typeof content === "string" ? content : String(content);
            return text
                .replace(/<script[\s\S]*?<\/script>/gi, " ")
                .replace(/<style[\s\S]*?<\/style>/gi, " ")
                .replace(/<[^>]*>/g, " ")
                .replace(/&nbsp;/g, " ")
                .replace(/&lt;/g, "<")
                .replace(/&gt;/g, ">")
                .replace(/&amp;/g, "&")
                .replace(/&quot;/g, "\"")
                .replace(/&#39;/g, "'")
                .replace(/\s+/g, " ")
                .trim();
        },
        StartReplyComment(comment) {
            var self = this;
            self.ReplyComment = comment || null;
            self.FormRightType = "DataComment";
        },
        CancelReplyComment() {
            this.ReplyComment = null;
        },
        GetDraftFieldFormRef() {
            var self = this;
            var fieldForm = self.$refs && (self.$refs.fieldForm || self.$refs.fieldFormPage);
            if (Array.isArray(fieldForm)) {
                fieldForm = fieldForm[0];
            }
            return fieldForm;
        },
        GetDraftContextIdentity() {
            return JSON.stringify([this.DiyCommon?.GetApiBase?.(), this.DiyCommon?.GetOsClient?.(),
                this.GetCurrentUser?.Id, this.TableId || this.CurrentDiyTableModel?.Id || "",
                this.TableName || this.CurrentDiyTableModel?.Name || "", this.TableRowId,
                this.SysMenuId || "", this.FormRelatedGeneration || 0, this._sysMenuCloseGeneration || 0]);
        },
        IsCurrentUserDraft(draft) {
            var tableId = this.TableId || this.CurrentDiyTableModel?.Id;
            var userId = this.GetCurrentUser?.Id;
            return !!draft && !!tableId && !!userId && draft.SourceTableId === tableId
                && draft.UserId === userId && draft.Status === "Draft";
        },
        GetCurrentDraftSnapshot() {
            var self = this;
            var fieldForm = self.GetDraftFieldFormRef();
            var data = null;
            if (fieldForm && typeof fieldForm.GetDraftData === "function") {
                data = fieldForm.GetDraftData();
            } else if (self.CurrentRowModel) {
                data = JSON.parse(JSON.stringify(self.CurrentRowModel));
            }
            if (!data) {
                self.DiyCommon.Tips("当前表单尚未加载完成，请稍后再试。", false);
                return null;
            }
            if (self.TableRowId && !data.Id) {
                data.Id = self.TableRowId;
            }
            return data;
        },
        GetDraftDefaultName() {
            var self = this;
            var tableText = (self.CurrentDiyTableModel && (self.CurrentDiyTableModel.Description || self.CurrentDiyTableModel.Name))
                || self.TableName
                || "表单";
            var now = new Date();
            var pad = function (num) {
                return num < 10 ? "0" + num : "" + num;
            };
            return tableText + "草稿 " + now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) + " " + pad(now.getHours()) + ":" + pad(now.getMinutes());
        },
        async SaveToDraftBox() {
            var self = this;
            if (self.ListFormOpen || self.ListFormPagePending) return;
            if (self.FormMode == "View") {
                self.DiyCommon.Tips("查看模式不能保存草稿。", false);
                return;
            }
            var snapshot = self.GetCurrentDraftSnapshot();
            if (!snapshot) return;
            var promptResult = null;
            try {
                promptResult = await ElMessageBox.prompt("请输入草稿名称", "保存至草稿箱", {
                    confirmButtonText: "保存",
                    cancelButtonText: "取消",
                    inputValue: self.GetDraftDefaultName(),
                    inputPlaceholder: "请输入草稿名称",
                    closeOnClickModal: false,
                    type: "info"
                });
            } catch (error) {
                // 用户取消保存时不需要提示。
                return;
            }
            var draftName = promptResult && promptResult.value ? promptResult.value : self.GetDraftDefaultName();
            await self.AddDraftData(draftName, snapshot);
        },
        async AddDraftData(draftName, snapshot) {
            var self = this;
            if (!self.GetCurrentUser?.Id) {
                self.DiyCommon.Tips("当前登录身份尚未就绪，请稍后重试。", false);
                return;
            }
            if (!snapshot) {
                snapshot = self.GetCurrentDraftSnapshot();
            }
            if (!snapshot) return;
            var tableId = self.TableId || (self.CurrentDiyTableModel && self.CurrentDiyTableModel.Id) || "";
            var tableName = self.TableName || (self.CurrentDiyTableModel && self.CurrentDiyTableModel.Name) || "";
            var identity = self.GetDraftContextIdentity();
            var result = await self.DiyCommon.FormEngine.AddFormData("mci_drafts", {
                DraftName: draftName || self.GetDraftDefaultName(),
                SourceTableId: tableId,
                SourceTableName: tableName,
                TableRowId: self.TableRowId || snapshot.Id || "",
                SysMenuId: self.SysMenuId || "",
                FormMode: self.FormMode || "",
                Status: "Draft",
                Data: JSON.stringify(snapshot),
                Remark: ""
            });
            if (identity === self.GetDraftContextIdentity() && !self._isDestroyed && self.DiyCommon.Result(result)) {
                if (result.Data && result.Data.Id) {
                    self.CurrentDraftId = result.Data.Id;
                }
                self.DiyCommon.Tips("草稿已保存。");
                self.LoadDraftList(false);
            }
        },
        LoadDraftList(openDialog) {
            var self = this;
            self.DraftReview = null;
            var tableId = self.TableId || (self.CurrentDiyTableModel && self.CurrentDiyTableModel.Id) || "";
            var userId = self.GetCurrentUser && self.GetCurrentUser.Id;
            // Public instance state with a finite first generation also works
            // when an older caller did not initialize a draft request counter.
            self.DraftLoadToken = (Number.isSafeInteger(self.DraftLoadToken) ? self.DraftLoadToken : 0) + 1;
            var token = self.DraftLoadToken;
            self.DraftList = [];
            if (openDialog === true) {
                self.ShowDraftDialog = true;
            }
            if (self.DiyCommon.IsNull(tableId) || self.DiyCommon.IsNull(userId)) {
                self.DraftListLoading = false;
                return;
            }
            var identity = self.GetDraftContextIdentity();
            self.DraftListLoading = true;
            var where = [
                ["SourceTableId", "=", tableId],
                ["Status", "=", "Draft"],
                // UserId is FormEngine's server-owned creator audit field.
                ["UserId", "=", userId]
            ];
            var settled = false;
            var receive = function (result) {
                if (settled) return;
                settled = true;
                if (token !== self.DraftLoadToken) return;
                try {
                    if (self._isDestroyed || identity !== self.GetDraftContextIdentity()) return;
                    self.DraftList = result && result.Code == 1 && Array.isArray(result.Data)
                        ? result.Data.filter(draft => self.IsCurrentUserDraft(draft)) : [];
                    if (result && result.Code != 1) self.DiyCommon.Result(result);
                } finally {
                    self.DraftListLoading = false;
                }
            };
            try {
                var request = self.DiyCommon.FormEngine.GetTableData(
                    {
                        FormEngineKey: "mci_drafts",
                        _Where: where,
                        _OrderBy: "CreateTime",
                        _OrderByType: "DESC"
                    },
                    receive
                );
                if (request && typeof request.catch === "function") request.catch(() => receive({ Code: 0, Msg: "草稿读取失败，请重试。" }));
            } catch {
                receive({ Code: 0, Msg: "草稿读取失败，请重试。" });
            }
        },
        OpenDraftDialog() {
            var self = this;
            self.LoadDraftList(true);
        },
        ParseDraftData(draft) {
            var self = this;
            if (!draft || self.DiyCommon.IsNull(draft.Data)) {
                return null;
            }
            try {
                return typeof draft.Data === "string" ? JSON.parse(draft.Data) : JSON.parse(JSON.stringify(draft.Data));
            } catch (error) {
                self.DiyCommon.Tips("草稿数据解析失败：" + error.message, false);
                return null;
            }
        },
        GetDraftReviewRows(draft, compareId = "") {
            // 查看只读取当前有权展示的字段。不能在预览时挂载另一张可执行 V8 事件的表单。
            if (!this.IsCurrentUserDraft(draft)) return null;
            const data = this.ParseDraftData(draft);
            if (!data || typeof data !== "object" || Array.isArray(data)) return null;
            let current = {};
            if (compareId === "current") {
                current = this.GetCurrentDraftSnapshot();
            } else if (compareId) {
                const other = this.DraftList.find(item => item.Id === compareId && item.Id !== draft.Id);
                if (!this.IsCurrentUserDraft(other)) return null;
                current = this.ParseDraftData(other);
            }
            if (!current || typeof current !== "object" || Array.isArray(current)) return null;
            const fields = this.GetDraftFieldFormRef()?.DiyFieldList || this.DiyFieldList || [];
            const rows = [];
            for (const field of fields) {
                const name = field?.Name;
                if (!name || name === "Id" || name.startsWith("__") || field.Visible == 0 || field.Hide === true
                    || /password|hidden/i.test(field.Component) || field.Config?.Password || field.Config?.Text?.Type === "password") continue;
                const hasDraft = Object.hasOwn(data, name);
                const hasCurrent = Object.hasOwn(current, name);
                if (!hasDraft && !hasCurrent) continue;
                if (compareId && hasDraft === hasCurrent
                    && this.StableDataVersionStringify(current[name]) === this.StableDataVersionStringify(data[name])) continue;
                rows.push({
                    Name: name,
                    Label: field.Label || name,
                    CurrentDisplay: hasCurrent ? this.FormatDataVersionValue(current[name]) : "—",
                    VersionDisplay: hasDraft ? this.FormatDataVersionValue(data[name]) : "—"
                });
            }
            return rows;
        },
        OpenDraftReview(draft, compareId = "") {
            const rows = this.GetDraftReviewRows(draft, compareId);
            if (!rows) {
                this.DraftReview = null;
                this.DiyCommon.Tips(this.$t("Msg.DraftUnavailable"), false);
                return;
            }
            this.DraftReview = { draft, compareId, rows, identity: this.GetDraftContextIdentity() };
        },
        LoadDraftToForm(draft) {
            var self = this;
            if (!self.IsCurrentUserDraft(draft)) {
                self.DiyCommon.Tips("该草稿不属于当前用户或当前表单，请重新打开草稿箱。", false);
                return;
            }
            var data = self.ParseDraftData(draft);
            if (!data) return;
            self.CurrentDraftId = draft.Id || "";
            self.TableRowId = draft.TableRowId || data.Id || self.TableRowId;
            data.Id = self.TableRowId || data.Id;
            var draftMode = draft.FormMode || self.FormMode || "Edit";
            self.FormMode = draftMode == "View" ? "Edit" : draftMode;
            self.ShowDraftDialog = false;
            self.$nextTick(function () {
                var fieldForm = self.GetDraftFieldFormRef();
                if (!fieldForm || typeof fieldForm.ApplyVersionData !== "function") {
                    self.DiyCommon.Tips("当前表单尚未加载完成，请稍后再试。", false);
                    return;
                }
                fieldForm.ApplyVersionData(data);
                self.CloseFormNeedConfirm = true;
                self.DiyCommon.Tips("已加载草稿：" + (draft.DraftName || ""));
            });
        },
        DeleteDraft(draft) {
            var self = this;
            if (!draft || !draft.Id) return;
            self.DiyCommon.OsConfirm("确定删除草稿【" + (draft.DraftName || "") + "】？", async function () {
                var result = await self.DiyCommon.FormEngine.DelFormData("mci_drafts", { Id: draft.Id });
                if (self.DiyCommon.Result(result)) {
                    if (self.CurrentDraftId == draft.Id) {
                        self.CurrentDraftId = "";
                    }
                    self.DiyCommon.Tips(self.$t("Msg.DraftDeleted"));
                    self.LoadDraftList(false);
                }
            });
        },
        async DeleteCurrentDraftAfterSave() {
            var self = this;
            if (self.DiyCommon.IsNull(self.CurrentDraftId)) {
                return;
            }
            var draftId = self.CurrentDraftId;
            self.CurrentDraftId = "";
            try {
                await self.DiyCommon.FormEngine.DelFormData("mci_drafts", { Id: draftId });
                self.LoadDraftList(false);
            } catch (error) {
                self.CurrentDraftId = draftId;
            }
        },
        GetCommentList() {
            var self = this;
            if (self.FormMode === "Add" || self.FormMode === "Insert" || self.DiyCommon.IsNull(self.TableRowId)) {
                self.DataCommentList = [];
                self.DataCommentListLoading = false;
                return;
            }
            var token = ++self._DataCommentLoadToken;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            var current = () => !self._isDestroyed && token === self._DataCommentLoadToken
                && identity === (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]));
            self.DataCommentListLoading = true;
            self.GetFormRelatedData(
                "DataComment",
                async function (result) {
                    if (!current()) return;
                    try {
                        if (result && result.Code == 1 && Array.isArray(result.Data)) {
                            await Promise.all(result.Data.map(async (item) => {
                                var rawAvatar = item.Avatar;
                                item.Avatar = rawAvatar && item.UserId
                                    ? (await self.DiyCommon.GetUserAvatarUrl(rawAvatar, item.UserId))
                                        || self.DiyCommon.GetServerPath("./static/img/icon/personal.png")
                                    : self.DiyCommon.GetServerPath("./static/img/icon/personal.png");
                                if (item.ParentCommentId && !item.ReplyToContent) {
                                    var parentComment = result.Data.find(function (parent) {
                                        return parent && parent.Id == item.ParentCommentId;
                                    });
                                    if (parentComment) {
                                        item.ReplyToContent = self.GetCommentPlainText(parentComment.Content);
                                        item.ReplyToUserName = item.ReplyToUserName || self.GetCommentAuthor(parentComment);
                                    }
                                }
                                if (item.ReplyToContent) {
                                    item.ReplyToContent = self.GetCommentPlainText(item.ReplyToContent);
                                }
                            }));
                            if (!current()) return;
                            self.DataCommentList = result.Data;
                            self.FormRelatedCounts.DataComment = Number(result.DataCount ?? result.Data.length) || 0;
                            self.FormRelatedCounts.DataCommentUnavailableReason = "";
                            self.FormRelatedCounts.DataCommentUnavailableMessage = "";
                        } else {
                            self.DataCommentList = [];
                            self.FormRelatedCounts.DataComment = null;
                            self.FormRelatedCounts.DataCommentUnavailableReason = result?.DataAppend?.DataCommentUnavailableReason || "CommentReadUnavailable";
                            self.FormRelatedCounts.DataCommentUnavailableMessage = result?.DataAppend?.DataCommentUnavailableMessage || result?.Msg || "评论读取失败，请稍后重试。";
                        }
                    } finally {
                        if (current()) self.DataCommentListLoading = false;
                    }
                }
            );
        },
        async EnsureDataLogContent(item) {
            if (!item || item.HistoryContentMode !== "OnDemand") return null;
            var identity = this.GetFormRelatedIdentity?.() ?? JSON.stringify([this.TableId, this.TableRowId, this.SysMenuId]);
            var result = await new Promise(resolve => this.GetFormRelatedData("DataLog", resolve, { LogId: item.Id }));
            if (this._isDestroyed || identity !== (this.GetFormRelatedIdentity?.() ?? JSON.stringify([this.TableId, this.TableRowId, this.SysMenuId]))) return null;
            if (result?.Code !== 1 || result.DataAppend?.HistoryContentMode !== "Authorized"
                || result.Data?.length !== 1 || String(result.Data[0]?.Id) !== String(item.Id)) return null;
            return result.Data[0];
        },
        async LoadDataLogContent(item) {
            if (!item?.Id || item.ContentLoading || item.HistoryContentMode !== "OnDemand") return;
            // 与可见行正文并行，私有文件服务合并同一操作人的签名请求。
            if (item._LogAvatarSource) void this.LoadDataLogAvatar(item);
            item.ContentLoading = true;
            item.ContentError = false;
            try {
                const detail = await this.EnsureDataLogContent(item);
                const changes = typeof detail?.Content === "string" ? JSON.parse(detail.Content) : detail?.Content;
                if (!Array.isArray(changes)) {
                    item.ContentError = true;
                    return;
                }
                item.Content = changes.filter(change => change && typeof change === "object");
                item.HistoryContentMode = "Authorized";
            } catch {
                // 可见记录自动读取时，失败只显示行内重试，避免滚动触发连续提示。
                item.ContentError = true;
            } finally { item.ContentLoading = false; }
        },
        ParseDataVersionData(versionItem) {
            var self = this;
            // 元信息响应不授予历史正文操作；即使旧页面残留了 Data 也不能用于加载。
            if (versionItem?.HistoryContentMode === "MetadataOnly") return null;
            if (!versionItem || self.DiyCommon.IsNull(versionItem.Data)) {
                return null;
            }
            try {
                if (typeof versionItem.Data === "string") {
                    return JSON.parse(versionItem.Data);
                }
                return JSON.parse(JSON.stringify(versionItem.Data));
            } catch (error) {
                self.DiyCommon.Tips("数据版本内容解析失败：" + error.message, false);
                return null;
            }
        },
        async EnsureDataVersionContent(versionItem) {
            if (!versionItem || versionItem.HistoryContentMode === "MetadataOnly") return null;
            if (versionItem.__RelatedRecordIdentity && versionItem.__RelatedRecordIdentity !== this.GetFormRelatedIdentity?.()) return null;
            if (versionItem.HistoryContentMode !== "OnDemand") return versionItem;
            var rowId = this.TableRowId;
            var tableId = this.TableId;
            var identity = this.GetFormRelatedIdentity?.();
            // 每次用户点击都重新鉴权读取一条；不把历史正文装入列表或长期缓存。
            var result = await new Promise(resolve => this.GetFormRelatedData("DataVersion", resolve, { VersionId: versionItem.Id }));
            if (this._isDestroyed || rowId !== this.TableRowId || tableId !== this.TableId || identity !== this.GetFormRelatedIdentity?.()) return null;
            if (result?.Code !== 1 || result.DataAppend?.HistoryContentMode !== "Authorized" || result.Data?.length !== 1) {
                this.DiyCommon.Tips(result?.Msg || "版本内容读取失败，请稍后重试。", false);
                return null;
            }
            return { ...result.Data[0], HistoryContentMode: "Authorized", HistoryContentKind: result.DataAppend.HistoryContentKind, __RelatedRecordIdentity: identity };
        },
        GetDataVersionPreviewFormRef() {
            var self = this;
            var fieldForm = self.$refs && self.$refs.fieldFormDataVersionPreview;
            if (Array.isArray(fieldForm)) {
                fieldForm = fieldForm[0];
            }
            return fieldForm;
        },
        ApplyDataVersionPreviewData() {
            var self = this;
            var fieldForm = self.GetDataVersionPreviewFormRef();
            if (!fieldForm || typeof fieldForm.ApplyVersionData !== "function" || !self.PreviewDataVersionData) {
                return;
            }
            fieldForm.ApplyVersionData(self.PreviewDataVersionData);
        },
        CallbackGetDiyFieldPreview() {
            var self = this;
            self.$nextTick(function () {
                self.ApplyDataVersionPreviewData();
            });
        },
        async PreviewDataVersion(versionItem) {
            var self = this;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            if (versionItem?.__RelatedRecordIdentity && versionItem.__RelatedRecordIdentity !== identity) return;
            if (versionItem?.HistoryContentMode === "OnDemand") versionItem = await self.EnsureDataVersionContent(versionItem);
            if (self._isDestroyed || identity !== (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]))) return;
            var data = self.ParseDataVersionData(versionItem);
            if (!data) return;
            data.Id = self.TableRowId || data.Id;
            self.PreviewDataVersionItem = versionItem;
            self.PreviewDataVersionData = data;
            self.PreviewDataVersionKey++;
            self.ShowDataVersionPreviewDialog = true;
            self.$nextTick(function () {
                self.ApplyDataVersionPreviewData();
            });
        },
        GetCurrentDataVersionFormData() {
            var self = this;
            var fieldForm = self._getFieldFormRef ? self._getFieldFormRef() : null;
            var current = fieldForm?.FormDiyTableModel || self.WfFormData || {};
            var fields = fieldForm?.DiyFieldList || self.DiyFieldList || [];
            var data = {};
            // 运行时 _V8.Form 会指回自身；只复制真实表单字段，避免预览差异时序列化整棵 V8 上下文。
            ["Id", ...fields.map(field => field.Name)].forEach(function (name) {
                if (Object.prototype.hasOwnProperty.call(current, name)) data[name] = current[name];
            });
            return JSON.parse(JSON.stringify(data));
        },
        StableDataVersionStringify(value) {
            var self = this;
            if (value === null || value === undefined) {
                return "";
            }
            if (typeof value !== "object") {
                return String(value);
            }
            if (Array.isArray(value)) {
                return "[" + value.map(function (item) {
                    return self.StableDataVersionStringify(item);
                }).join(",") + "]";
            }
            return "{" + Object.keys(value).sort().map(function (key) {
                return key + ":" + self.StableDataVersionStringify(value[key]);
            }).join(",") + "}";
        },
        FormatDataVersionValue(value) {
            if (value === null || value === undefined || value === "") {
                return "";
            }
            if (typeof value === "object") {
                try {
                    return JSON.stringify(value, null, 2);
                } catch (error) {
                    return String(value);
                }
            }
            return String(value);
        },
        BuildDataVersionDiffRows(currentData, versionData) {
            var self = this;
            var fieldMap = {};
            var fieldNames = [];
            (self.DiyFieldList || []).forEach(function (field) {
                if (!field || !field.Name) return;
                fieldMap[field.Name] = field;
                fieldNames.push(field.Name);
            });

            Object.keys(versionData || {}).forEach(function (key) {
                if (key.indexOf("__") === 0) return;
                if (fieldNames.indexOf(key) === -1 && key !== "Id") {
                    fieldNames.push(key);
                }
            });
            Object.keys(currentData || {}).forEach(function (key) {
                if (key.indexOf("__") === 0 || key.endsWith("_TmpEngineResult") || key.endsWith("_RealPath")) return;
                if (fieldNames.indexOf(key) === -1 && key !== "Id") {
                    fieldNames.push(key);
                }
            });

            return fieldNames.map(function (fieldName) {
                // 代码版本是局部快照，未包含的名称、路由等配置保持当前值，不应显示为被删除。
                if (!Object.prototype.hasOwnProperty.call(versionData || {}, fieldName)) return null;
                var currentValue = currentData ? currentData[fieldName] : undefined;
                var versionValue = versionData ? versionData[fieldName] : undefined;
                var same = self.StableDataVersionStringify(currentValue) === self.StableDataVersionStringify(versionValue);
                if (same) return null;
                var field = fieldMap[fieldName] || {};
                return {
                    Name: fieldName,
                    Label: field.Label || fieldName,
                    Component: field.Component || "",
                    CurrentDisplay: self.FormatDataVersionValue(currentValue),
                    VersionDisplay: self.FormatDataVersionValue(versionValue)
                };
            }).filter(Boolean);
        },
        async DiffDataVersion(versionItem) {
            var self = this;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            if (versionItem?.__RelatedRecordIdentity && versionItem.__RelatedRecordIdentity !== identity) return;
            if (versionItem?.HistoryContentMode === "OnDemand") versionItem = await self.EnsureDataVersionContent(versionItem);
            if (self._isDestroyed || identity !== (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]))) return;
            var versionData = self.ParseDataVersionData(versionItem);
            if (!versionData) return;
            var currentData = self.GetCurrentDataVersionFormData();
            self.DataVersionDiffItem = versionItem;
            self.DataVersionDiffRows = self.BuildDataVersionDiffRows(currentData, versionData);
            self.ShowDataVersionDiffDialog = true;
        },
        async LoadDataVersionToForm(versionItem) {
            var self = this;
            var identity = self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]);
            if (versionItem?.__RelatedRecordIdentity && versionItem.__RelatedRecordIdentity !== identity) return false;
            if (versionItem?.HistoryContentMode === "OnDemand") versionItem = await self.EnsureDataVersionContent(versionItem);
            if (self._isDestroyed || identity !== (self.GetFormRelatedIdentity?.() ?? JSON.stringify([self.TableId, self.TableRowId, self.SysMenuId]))) return false;
            var data = self.ParseDataVersionData(versionItem);
            if (!data) return false;
            data.Id = self.TableRowId || data.Id;
            var fieldForm = self._getFieldFormRef ? self._getFieldFormRef() : self.$refs.fieldForm;
            if (Array.isArray(fieldForm)) {
                fieldForm = fieldForm[0];
            }
            if (!fieldForm || typeof fieldForm.ApplyVersionData !== "function") {
                self.DiyCommon.Tips("当前表单尚未加载完成，请稍后再试。", false);
                return false;
            }
            fieldForm.ApplyVersionData(data);
            self.FormMode = "Edit";
            self.CloseFormNeedConfirm = true;
            self.DiyCommon.Tips("已加载数据版本 " + (versionItem.Version || ""));
            return true;
        },
        async SaveDataVersionAsCurrent(versionItem) {
            var self = this;
            if (!await self.LoadDataVersionToForm(versionItem)) {
                return;
            }
            self.$nextTick(function () {
                self.SaveDiyTableCommon({
                    SavedType: "Edit",
                    Callback: function () {
                        self.LoadDataVersion && self.LoadDataVersion();
                    }
                });
            });
        },
        SaveDiyTableCommonPage(isBack) {
            var self = this;
            if (self.ListFormOpen || self.ListFormPagePending) return;
            try {
                self.SaveDiyTableCommonLoding = true;

                var param = {};
                var url = self.DiyApi.AddDiyTableRow;
                if (!self.DiyCommon.IsNull(self.TableRowId)) {
                    url = self.DiyApi.UptDiyTableRow;
                    param._TableRowId = self.TableRowId;
                }
                param.FormMode = self.FormMode;
                param.SavedType = "Edit";
                self.$refs.fieldFormPage.FormSubmit(param, async function (success, formData, outFormV8Result) {
                    if (success == true) {
                        await self.DeleteCurrentDraftAfterSave();
                        if (self.IsEmbeddedMode) {
                            self.$emit("CallbackGetDiyTableRow", formData || self.CurrentRowModel || {});
                        }
                        if (isBack === true && (!outFormV8Result || outFormV8Result.Result !== false)) {
                            self.Go_1();
                        } else {
                            self.FormMode = "Edit";
                            self.TableRowId = param.TableRowId || formData?.Id || self.TableRowId;
                            self.RefreshFormRelatedDataAfterSave();
                        }
                    }
                    self.SaveDiyTableCommonLoding = false;
                });
            } catch (error) {
                self.SaveDiyTableCommonLoding = false;
                throw error;
            }
        },
        CallbackFormSubmitPage(param) {
            var self = this;
            self.SaveDiyTableCommonPage(param);
        },
        CallbackGetDiyFieldPage(diyFieldList) {
            this.CallbackGetDiyField(diyFieldList);
        },
        CallbackReloadFormPage(row, type) {
            var self = this;
            // 防止死循环：如果正在重载中，直接返回
            if (self._isReloadingForm) {
                console.warn('[diy-form-full] CallbackReloadFormPage: 正在重载中，跳过本次调用以防止死循环');
                return;
            }

            self._isReloadingForm = true;
            if (self.$refs.fieldFormPage) {
                self.$refs.fieldFormPage.Init();
            }

            // 延迟重置标志，确保 Init 完成
            self.$nextTick(() => {
                setTimeout(() => {
                    self._isReloadingForm = false;
                }, 500);
            });
        },
    }
};
