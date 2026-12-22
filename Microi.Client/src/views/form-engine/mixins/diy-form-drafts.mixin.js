import { ElMessageBox } from "element-plus";

export const formDraftsMixin = {
    data() {
        return {
            DraftListLoading: false,
            DraftList: [],
            ShowDraftDialog: false,
            DraftReview: null,
            CurrentDraftId: "",
            DraftLoadToken: 0
        };
    },
    computed: {
        ActiveDraftReview() {
            const review = this.DraftReview;
            return review && review.identity === this.GetDraftContextIdentity() && this.IsCurrentUserDraft(review.draft)
                ? review : null;
        },
        CanOpenDraftBox() {
            return this.IsWorkflowSubmitMode ? this.ShowWfTopSubmitBtn : !this.IsWorkflowReviewContext;
        }
    },
    methods: {
        GetDraftFieldFormRef() {
            var self = this;
            if (self.GetActiveFieldForm) return self.GetActiveFieldForm();
            var fieldForm = self.$refs && (self.$refs.diyFormWfWork || self.$refs.fieldForm || self.$refs.fieldFormPage);
            if (Array.isArray(fieldForm)) {
                fieldForm = fieldForm[0];
            }
            return fieldForm;
        },
        // 普通表单沿用原草稿。流程尚未就绪、只读或切换节点时禁止降级为普通表单。
        GetWorkflowDraftScope() {
            const type = this.OpenDiyFormWorkFlowType?.WorkType || (this.FormWF?.IsWF && this.FormWF.WorkType);
            if (!type) return "";
            const start = type === "StartWork";
            if (!start && type !== "DoWork" && type !== "SendWork") return null;
            const handler = this.GetActiveWfWorkHandler?.() || this.$refs?.refWfWorkHandler;
            if (!handler || !["Add", "Edit", "Insert"].includes(this.FormMode)
                || handler.CurrentStartType !== (start ? "StartWork" : "SendWork")
                || !handler.CurrentFlowDesignId || !handler.CurrentNodeId
                || handler.CurrentNodeModel?.Id !== handler.CurrentNodeId
                || !this.TableRowId || handler.CurrentTableRowId !== this.TableRowId
                || handler.OpenWorkType === "Recall" || handler.OpenWorkType === "Cancel") return null;
            const parts = [handler.CurrentFlowDesignId, handler.CurrentNodeId];
            if (!start) {
                if (!handler.CurrentFlowId || !handler.CurrentWorkModel?.Id) return null;
                parts.push(handler.CurrentFlowId, handler.CurrentWorkModel.Id);
            }
            // 新发起每次打开均预分配新编号，已存在的业务记录则必须精确匹配。
            if (!start || this.FormMode === "Edit") parts.push(this.TableRowId);
            return ["wf", start ? "start" : "work", ...parts].join(":");
        },
        GetWorkflowDraftFields() {
            const form = this.GetDraftFieldFormRef();
            return (form?.DiyFieldList || []).filter(field => {
                const name = field?.Name;
                return name && !name.startsWith("__") && name !== "Id"
                    && !this.DiyCommon.DefaultFieldNames?.includes(name)
                    && field.Visible != 0 && field.Hide !== true && field._baseIsShow !== false && !/password|hidden/i.test(field.Component)
                    && !field.Config?.Password && field.Config?.Text?.Type !== "password"
                    && form.GetBaseFieldIsShow(field) && !form.GetFieldReadOnly(field);
            });
        },
        GetDraftContextIdentity() {
            return JSON.stringify([this.DiyCommon?.GetApiBase?.(), this.DiyCommon?.GetOsClient?.(),
                this.GetCurrentUser?.Id, this.TableId || this.CurrentDiyTableModel?.Id || "",
                this.TableName || this.CurrentDiyTableModel?.Name || "", this.TableRowId,
                this.SysMenuId || "", this.GetWorkflowDraftScope(), this.FormRelatedGeneration || 0, this._sysMenuCloseGeneration || 0]);
        },
        IsCurrentUserDraft(draft) {
            var tableId = this.TableId || this.CurrentDiyTableModel?.Id;
            var userId = this.GetCurrentUser?.Id;
            const scope = this.GetWorkflowDraftScope();
            if (scope === null || (scope ? draft?.Remark !== scope : draft?.Remark?.startsWith("wf:"))) return false;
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
            const scope = self.GetWorkflowDraftScope();
            if (scope === null) {
                self.DiyCommon.Tips("当前流程节点尚未就绪或只允许查看。", false);
                return null;
            }
            if (scope) {
                if (!fieldForm?.GetDraftData) return null;
                const snapshot = {};
                for (const { Name } of self.GetWorkflowDraftFields()) {
                    if (Object.hasOwn(data, Name)) snapshot[Name] = data[Name];
                }
                const handler = self.GetActiveWfWorkHandler?.() || self.$refs.refWfWorkHandler;
                snapshot.__approvalIdea = handler.CurrentApprovalIdea || "";
                return snapshot;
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
            const identity = self.GetDraftContextIdentity();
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
            if (self._isDestroyed || identity !== self.GetDraftContextIdentity()) return;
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
            if (!snapshot || self.GetWorkflowDraftScope() === null) return;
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
                Remark: self.GetWorkflowDraftScope()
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
            const scope = self.GetWorkflowDraftScope();
            if (scope === null || self.DiyCommon.IsNull(tableId) || self.DiyCommon.IsNull(userId)) {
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
            if (scope) where.push(["Remark", "=", scope]);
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
            const fields = this.GetWorkflowDraftScope()
                ? [...this.GetWorkflowDraftFields(), { Name: "__approvalIdea", Label: "意见/评论" }]
                : this.GetDraftFieldFormRef()?.DiyFieldList || this.DiyFieldList || [];
            const rows = [];
            for (const field of fields) {
                const name = field?.Name;
                if (!name || name === "Id" || (name.startsWith("__") && name !== "__approvalIdea") || field.Visible == 0 || field.Hide === true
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
            if (self.GetWorkflowDraftScope()) {
                const form = self.GetDraftFieldFormRef();
                const handler = self.GetActiveWfWorkHandler?.() || self.$refs.refWfWorkHandler;
                if (!form?.ApplyVersionData || !handler || typeof data !== "object" || Array.isArray(data)) return;
                const values = {};
                for (const { Name } of self.GetWorkflowDraftFields()) {
                    if (Object.hasOwn(data, Name)) values[Name] = data[Name];
                }
                form.ApplyVersionData(values);
                if (typeof data.__approvalIdea === "string") handler.CurrentApprovalIdea = data.__approvalIdea;
                self.CurrentDraftId = draft.Id;
                self.ShowDraftDialog = false;
                self.CloseFormNeedConfirm = true;
                self.DiyCommon.Tips("已加载草稿：" + (draft.DraftName || ""));
                return;
            }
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
            if (!draft?.Id || !self.IsCurrentUserDraft(draft)) return;
            const identity = self.GetDraftContextIdentity();
            self.DiyCommon.OsConfirm("确定删除草稿【" + (draft.DraftName || "") + "】？", async function () {
                if (self._isDestroyed || identity !== self.GetDraftContextIdentity()) return;
                var result = await self.DiyCommon.FormEngine.DelFormData("mci_drafts", { Id: draft.Id });
                if (identity === self.GetDraftContextIdentity() && self.DiyCommon.Result(result)) {
                    if (self.CurrentDraftId == draft.Id) {
                        self.CurrentDraftId = "";
                    }
                    self.DiyCommon.Tips(self.$t("Msg.DraftDeleted"));
                    self.LoadDraftList(false);
                }
            });
        },
        async DeleteCurrentDraftAfterSave(expectedIdentity) {
            if (expectedIdentity && expectedIdentity !== this.GetDraftContextIdentity()) return;
            var self = this;
            if (self.DiyCommon.IsNull(self.CurrentDraftId)) {
                return;
            }
            var draftId = self.CurrentDraftId;
            self.CurrentDraftId = "";
            try {
                const result = await self.DiyCommon.FormEngine.DelFormData("mci_drafts", { Id: draftId });
                if (result?.Code != 1) throw new Error("DraftDeleteFailed");
                if (!expectedIdentity) self.LoadDraftList(false);
            } catch (error) {
                if (!expectedIdentity || expectedIdentity === self.GetDraftContextIdentity()) self.CurrentDraftId = draftId;
                self.DiyCommon.Tips("提交已成功，草稿清理失败，请在草稿箱中手动删除。", false);
            }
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
    }
};
