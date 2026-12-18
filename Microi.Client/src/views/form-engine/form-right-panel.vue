<template>
    <div class="form-right-panel" :class="{ 'is-mobile-drawer': isMobileDrawer }"
        :aria-busy="recordPending ? 'true' : undefined" :inert="recordPending">
        <button v-if="innerActiveTab && innerActiveTab !== 'WorkFlow'" class="panel-refresh" type="button"
            :disabled="recordPending || activeLoading" :aria-label="$t ? $t('Msg.Refresh') : '刷新'"
            :title="$t ? $t('Msg.Refresh') : '刷新'" @click="RefreshCurrentTab">
            <el-icon :class="{ 'is-loading': activeLoading }"><Refresh /></el-icon>
        </button>
        <el-tabs v-model="innerActiveTab" class="form-right-tabs mci-tabs mci-tabs--right-panel"
            :stretch="availableTabs.length > 1" @update:model-value="OnTabChange">
            <el-tab-pane v-if="openDiyFormWorkFlow" name="WorkFlow">
                <template #label>
                    <span class="tab-label">
                        <el-icon><Connection /></el-icon>
                        <span>{{ $t ? $t('Msg.WorkflowInfo') || '流程信息' : '流程信息' }}</span>
                    </span>
                </template>
                <div class="panel-card">
                    <WFHistory v-if="openDiyFormWorkFlowType.WorkType == 'ViewWork'" ref="refWFHistory"></WFHistory>
                    <WFWorkHandler
                        v-if="openDiyFormWorkFlowType.WorkType == 'StartWork' || openDiyFormWorkFlowType.WorkType == 'DoWork'"
                        ref="refWfWorkHandler"
                        :form-data="formData"
                        :HideInlineSubmit="hideInlineSubmit"
                        @CallbackStartWork="OnCallbackStartWork"
                        @CallbackSendWork="OnCallbackSendWork"
                        @CallbackGetFormData="OnCallbackGetFormData"
                        @CallbackFieldSet="OnCallbackFieldSet"
                    ></WFWorkHandler>
                </div>
            </el-tab-pane>

            <el-tab-pane v-if="enableDataLog" name="DataLog">
                <template #label>
                    <span class="tab-label">
                        <el-icon><Document /></el-icon>
                        <span>{{ GetRelatedTitle('DataLog') }}</span>
                        <span class="mci-tab-badge">{{ GetRelatedCount('DataLog') }}</span>
                    </span>
                </template>
                <div class="panel-card related-panel" :aria-label="GetRelatedTitle('DataLog')">
                    <div class="datalog-timeline" v-mci-loading:list="dataLogListLoading">
                        <ol v-if="dataLogList && dataLogList.length > 0" class="log-entries">
                            <li v-for="item in dataLogList" :key="item.Id">
                                <div class="log-card" :data-log-id="item.Id">
                                    <div class="log-title log-heading">
                                        <button v-if="item.HistoryContentMode !== 'MetadataOnly'" type="button" class="log-operator"
                                            :disabled="!item.OperatorProfile" :aria-expanded="operatorLog === item"
                                            @mouseenter="ShowOperator(item, $event)" @mouseleave="LeaveOperator"
                                            @focus="ShowOperator(item, $event)" @blur="HideOperator"
                                            @click="ShowOperator(item, $event)" @keydown.esc.stop="HideOperator">
                                            <el-avatar :size="28" :src="OperatorAvatar(item)" class="log-portrait" aria-hidden="true">
                                                <span v-if="OperatorName(item)">{{ Array.from(OperatorName(item))[0] }}</span>
                                                <el-icon v-else><User /></el-icon>
                                            </el-avatar>
                                            <span class="log-operator-name" :title="item.OperatorProfile ? undefined : OperatorName(item)">
                                                {{ OperatorName(item) || LogLabel('unknown', '未记录操作人') }}
                                            </span>
                                        </button>
                                        <span v-else class="log-portrait" aria-hidden="true"><el-icon><Document /></el-icon></span>
                                        <span class="log-action">{{ GetVersionActionText(item.Type) }}</span>
                                        <time>{{ item.CreateTime }}</time>
                                    </div>
                                    <div v-if="item.HistoryContentMode === 'MetadataOnly'" class="history-availability-note">仅显示操作记录，历史字段原文未开放。</div>
                                    <template v-if="item.HistoryContentMode === 'OnDemand'">
                                        <button v-if="item.ContentError" type="button" class="log-retry" :disabled="loadingLogs >= 2" @click="$emit('read-data-log', item)">读取失败，重试</button>
                                        <div v-else class="log-placeholder" aria-label="正在读取变更" aria-busy="true"></div>
                                    </template>
                                    <div v-if="item.HistoryContentMode === 'Authorized' && (!item.Content || item.Content.length === 0)" class="history-availability-note">此记录没有当前权限可读的字段变更。</div>
                                    <div
                                        v-for="log in item.Content"
                                        :key="'datalog_content_' + log.Name"
                                        class="log-row"
                                        :class="{ 'is-large': IsLargeLogValue(log) }"
                                    >
                                        <template v-if="IsLargeLogValue(log)">
                                            <div class="log-large-main">
                                                <span class="log-field">{{ log.Label }}</span>
                                                <div class="log-large-summary">
                                                    <span class="log-old">{{ GetLogSummary(log.OVal) }}</span>
                                                    <el-icon><ArrowRight /></el-icon>
                                                    <span class="log-new">{{ GetLogSummary(log.NVal) }}</span>
                                                </div>
                                            </div>
                                            <button type="button" class="log-diff-link" @click="OpenLogDiff(log, item)">
                                                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round">
                                                    <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3"/>
                                                </svg>
                                                {{ $t ? $t('Msg.ViewDiff') : '查看差异' }}
                                            </button>
                                        </template>
                                        <template v-else>
                                            <span class="log-field" :title="log.Label || log.Name">{{ log.Label || log.Name }}</span>
                                            <span class="log-arrow">
                                                <span class="log-old" :title="GetDisplayValue(log.OVal)">{{ GetDisplayValue(log.OVal) }}</span>
                                                <el-icon><ArrowRight /></el-icon>
                                                <span class="log-new" :title="GetDisplayValue(log.NVal)">{{ GetDisplayValue(log.NVal) }}</span>
                                            </span>
                                        </template>
                                    </div>
                                </div>
                            </li>
                        </ol>
                        <div v-else-if="!dataLogListLoading" class="panel-empty">
                            <template v-if="!recordPending">
                                <el-icon><Document /></el-icon>
                                <span>{{ $t ? $t('Msg.NoData') : '暂无数据' }}</span>
                            </template>
                        </div>
                    </div>
                </div>
            </el-tab-pane>

            <el-tab-pane v-if="enableDataComment" name="DataComment">
                <template #label>
                    <span class="tab-label">
                        <el-icon><ChatDotRound /></el-icon>
                        <span>{{ GetRelatedTitle('DataComment') }}</span>
                        <span class="mci-tab-badge">{{ GetRelatedCount('DataComment') }}</span>
                    </span>
                </template>
                <div class="panel-card related-panel" :aria-label="GetRelatedTitle('DataComment')">
                    <el-alert v-if="CommentUnavailableMessage" :title="CommentUnavailableMessage" type="info" :closable="false" show-icon />
                    <div v-if="!CommentUnavailableMessage" class="comment-input-wrapper">
                        <div v-if="replyComment" class="comment-reply-target">
                            <div class="comment-reply-head">
                                <span>{{ $t ? $t('Msg.Replying') : '正在回复' }}</span>
                                <strong>{{ GetCommentAuthor(replyComment) }}</strong>
                                <el-button size="small" text type="primary" @click="$emit('cancel-reply-comment')">{{ $t ? $t('Msg.Cancel') : '取消' }}</el-button>
                            </div>
                            <div class="comment-reply-preview">
                                {{ IsCommentQuoteExpanded(replyComment) ? GetCommentPlainText(replyComment.Content) : GetCommentBrief(replyComment.Content, 96) }}
                            </div>
                            <el-button
                                v-if="IsLongCommentText(replyComment.Content, 96)"
                                class="comment-quote-toggle"
                                size="small"
                                text
                                type="primary"
                                @click="ToggleCommentQuote(replyComment)"
                            >
                                {{ IsCommentQuoteExpanded(replyComment) ? ($t ? $t('Msg.CollapseOriginal') : '收起原文') : ($t ? $t('Msg.ExpandOriginal') : '展开原文') }}
                            </el-button>
                        </div>
                        <el-input
                            type="textarea"
                            :autosize="{ minRows: 2, maxRows: 6 }"
                            :placeholder="replyComment ? ($t ? $t('Msg.EnterReplyContent') : '请输入回复内容') : ($t ? $t('Msg.EnterCommentContent') : '请输入评论内容')"
                            :model-value="commentContent"
                            @update:model-value="$emit('update:commentContent', $event)"
                        ></el-input>
                        <div class="comment-actions">
                            <el-button
                                type="primary"
                                size="small"
                                :loading="btnLoading"
                                :disabled="!commentContent || btnLoading"
                                @click="$emit('submit-comment')"
                            >
                                <el-icon v-if="!btnLoading"><Promotion /></el-icon>
                                {{ $t ? $t('Msg.Submit') : '提交' }}
                            </el-button>
                        </div>
                    </div>

                    <div v-if="!CommentUnavailableMessage" class="datalog-timeline" v-mci-loading:list="dataCommentListLoading">
                        <el-timeline v-if="dataCommentList && dataCommentList.length > 0">
                            <el-timeline-item
                                v-for="item in dataCommentList"
                                :key="item.Id"
                                type="primary"
                                size="large"
                            >
                                <template #dot>
                                    <el-avatar :size="24" :src="item.Avatar"><el-icon><User /></el-icon></el-avatar>
                                </template>
                                <div class="log-card">
                                    <div class="log-title">
                                        <span>{{ GetCommentAuthor(item) }}</span>
                                        <time>{{ item.CreateTime }}</time>
                                    </div>
                                    <div v-if="HasCommentQuote(item)" class="comment-quote">
                                        <div class="comment-quote-title">{{ $t ? $t('Msg.Reply') : '回复' }} {{ item.ReplyToUserName || ($t ? $t('Msg.PreviousComment') : '上一条评论') }}</div>
                                        <div class="comment-quote-content">
                                            {{ IsCommentQuoteExpanded(item) ? GetCommentPlainText(item.ReplyToContent) : GetCommentBrief(item.ReplyToContent, 90) }}
                                        </div>
                                        <el-button
                                            v-if="IsLongCommentText(item.ReplyToContent, 90)"
                                            class="comment-quote-toggle"
                                            size="small"
                                            text
                                            type="primary"
                                            @click="ToggleCommentQuote(item)"
                                        >
                                            {{ IsCommentQuoteExpanded(item) ? ($t ? $t('Msg.CollapseOriginal') : '收起原文') : ($t ? $t('Msg.ExpandOriginal') : '展开原文') }}
                                        </el-button>
                                    </div>
                                    <div class="log-comment-content" v-safe-html="item.Content"></div>
                                    <div class="comment-item-actions">
                                        <el-button size="small" text type="primary" @click="$emit('reply-comment', item)">
                                            <el-icon><ChatDotRound /></el-icon>
                                            {{ $t ? $t('Msg.Reply') : '回复' }}
                                        </el-button>
                                    </div>
                                </div>
                            </el-timeline-item>
                        </el-timeline>
                        <div v-else-if="!dataCommentListLoading" class="panel-empty">
                            <el-icon><ChatDotRound /></el-icon>
                            <span>{{ $t ? $t('Msg.NoData') : '暂无评论' }}</span>
                        </div>
                    </div>
                </div>
            </el-tab-pane>

            <el-tab-pane v-if="enableDataVersion" name="DataVersion">
                <template #label>
                    <span class="tab-label">
                        <el-icon><Clock /></el-icon>
                        <span>{{ GetRelatedTitle('DataVersion') }}</span>
                        <span class="mci-tab-badge">{{ GetRelatedCount('DataVersion') }}</span>
                    </span>
                </template>
                <div class="panel-card related-panel" :aria-label="GetRelatedTitle('DataVersion')">
                    <div class="version-list" v-mci-loading:list="dataVersionListLoading">
                        <div v-if="dataVersionList && dataVersionList.length > 0">
                            <div v-if="dataVersionList.some(item => item.HistoryContentMode === 'MetadataOnly')" class="history-availability-note">仅显示当前权限可读的版本信息。</div>
                            <div v-for="item in dataVersionList" :key="item.Id" class="version-card">
                                <div class="version-card-main">
                                    <div class="version-title">
                                        <strong>{{ item.Version || '1.0.0' }}</strong>
                                        <span>{{ GetVersionActionText(item.Action) }}</span>
                                        <span class="version-author">{{ item.UserName || item.CreateUser }}</span>
                                    </div>
                                    <time>{{ item.CreateTime }}</time>
                                </div>
                                <div class="version-actions" v-if="CanReadVersionContent(item)">
                                    <button v-for="action in versionActions" :key="action.event" type="button"
                                        :title="action.label" :aria-label="action.label + ' ' + (item.Version || '1.0.0')"
                                        @click="$emit(action.event, item)">
                                        <el-icon>
                                            <View v-if="action.icon === 'View'" />
                                            <Document v-else-if="action.icon === 'Document'" />
                                            <RefreshLeft v-else />
                                        </el-icon>
                                    </button>
                                </div>
                            </div>
                        </div>
                        <div v-else-if="!dataVersionListLoading" class="panel-empty">
                            <el-icon><Clock /></el-icon>
                            <span>{{ $t ? $t('Msg.NoVersion') : '暂无版本' }}</span>
                        </div>
                    </div>
                </div>
            </el-tab-pane>
        </el-tabs>
        <!-- 全页共用一张名片，悬停时才挂载，避免 200 条日志创建 200 个浮层。 -->
        <el-popover v-if="operatorAnchor && operatorLog?.OperatorProfile" :key="operatorLog.Id"
            :virtual-ref="operatorAnchor" virtual-triggering :visible="true" teleported
            placement="bottom-start" :width="'min(252px, calc(100vw - 24px))'" :offset="6"
            popper-class="form-log-operator-popover">
            <div class="log-operator-card" @mouseenter="CancelOperatorHide" @mouseleave="LeaveOperator">
                <div class="log-profile-title">
                    <el-avatar :size="34" :src="OperatorAvatar(operatorLog)" class="log-portrait" aria-hidden="true">
                        {{ Array.from(OperatorName(operatorLog))[0] }}
                    </el-avatar>
                    <div>
                        <strong>{{ operatorLog.OperatorProfile.Name || OperatorName(operatorLog) }}</strong>
                        <small>{{ LogLabel('current', '当前人员资料') }}</small>
                    </div>
                </div>
                <dl>
                    <dt>{{ $t ? $t('Msg.Account') : '帐号' }}</dt>
                    <dd>{{ operatorLog.OperatorProfile.Account || '—' }}</dd>
                    <dt>{{ $t ? $t('Msg.Dept') : '部门' }}</dt>
                    <dd>{{ operatorLog.OperatorProfile.DeptName || '—' }}</dd>
                    <dt>{{ $t ? $t('Msg.Role') : '角色' }}</dt>
                    <dd>{{ operatorRoles }}</dd>
                </dl>
            </div>
        </el-popover>
        <el-dialog
            v-model="showLogDiffDialog"
            class="log-diff-dialog"
            :title="GetLogDiffTitle()"
            width="min(1180px, 92vw)"
            top="4vh"
            append-to-body
            destroy-on-close
            :close-on-click-modal="false"
        >
            <div class="log-diff-grid">
                <div class="log-diff-pane">
                    <div class="log-diff-pane-title is-old">{{ LogLabel('before', '修改前') }}</div>
                    <pre>{{ GetLogDiffValue('OVal') }}</pre>
                </div>
                <div class="log-diff-pane">
                    <div class="log-diff-pane-title is-new">{{ LogLabel('after', '修改后') }}</div>
                    <pre>{{ GetLogDiffValue('NVal') }}</pre>
                </div>
            </div>
        </el-dialog>
    </div>
</template>

<script>
export default {
    name: "form-right-panel",
    props: {
        modelValue: { type: String, default: "WorkFlow" },
        openDiyFormWorkFlow: { type: Boolean, default: false },
        openDiyFormWorkFlowType: { type: Object, default: () => ({}) },
        enableDataLog: { type: Boolean, default: false },
        enableDataComment: { type: Boolean, default: false },
        enableDataVersion: { type: Boolean, default: false },
        recordPending: { type: Boolean, default: false },
        dataLogTitle: { type: String, default: "" },
        dataCommentTitle: { type: String, default: "" },
        dataVersionTitle: { type: String, default: "" },
        dataLogList: { type: Array, default: () => [] },
        dataLogListLoading: { type: Boolean, default: false },
        dataCommentList: { type: Array, default: () => [] },
        dataCommentListLoading: { type: Boolean, default: false },
        dataVersionList: { type: Array, default: () => [] },
        dataVersionListLoading: { type: Boolean, default: false },
        relatedCounts: { type: Object, default: () => ({ DataLog: 0, DataComment: 0, DataVersion: 0 }) },
        diyFieldList: { type: Array, default: () => [] },
        commentContent: { type: String, default: "" },
        replyComment: { type: Object, default: null },
        btnLoading: { type: Boolean, default: false },
        isMobileDrawer: { type: Boolean, default: false },
        formData: { type: Object, default: () => ({}) },
        formMode: { type: String, default: "" },
        hideInlineSubmit: { type: Boolean, default: false }
    },
    emits: [
        "update:modelValue",
        "update:commentContent",
        "submit-comment",
        "callback-start-work",
        "callback-send-work",
        "callback-get-form-data",
        "callback-field-set",
        "refresh-data-log",
        "read-data-log",
        "refresh-data-comment",
        "refresh-data-version",
        "preview-data-version",
        "diff-data-version",
        "load-data-version",
        "reply-comment",
        "cancel-reply-comment"
    ],
    data() {
        return {
            innerActiveTab: this.modelValue || "WorkFlow",
            showLogDiffDialog: false,
            operatorLog: null,
            operatorAnchor: null,
            currentLogDiff: null,
            expandedCommentQuotes: {},
            visibleLogIds: []
        };
    },
    computed: {
        operatorRoles() {
            const roles = this.operatorLog?.OperatorProfile?.RoleNames;
            return (Array.isArray(roles) && roles.join(" · ")) || "—";
        },
        activeLoading() {
            return { DataLog: this.dataLogListLoading, DataComment: this.dataCommentListLoading, DataVersion: this.dataVersionListLoading }[this.innerActiveTab];
        },
        versionActions() {
            return [
                { icon: "View", label: this.$t ? this.$t("Msg.Preview") : "预览", event: "preview-data-version" },
                { icon: "Document", label: this.$t ? this.$t("Msg.ViewDiff") : "查看差异", event: "diff-data-version" },
                { icon: "RefreshLeft", label: this.$t ? this.$t("Msg.Load") : "加载", event: "load-data-version" }
            ];
        },
        loadingLogs() {
            return this.dataLogList.filter(item => item.ContentLoading).length;
        },
        CommentUnavailableMessage() {
            return this.relatedCounts?.DataCommentUnavailableMessage || "";
        },
        availableTabs() {
            var tabs = [];
            if (this.openDiyFormWorkFlow) tabs.push("WorkFlow");
            if (this.enableDataLog) tabs.push("DataLog");
            if (this.enableDataComment) tabs.push("DataComment");
            if (this.enableDataVersion) tabs.push("DataVersion");
            return tabs;
        },
        diyFieldMap() {
            var result = {};
            (this.diyFieldList || []).forEach(function (field) {
                if (field && field.Name) {
                    result[field.Name] = field;
                }
            });
            return result;
        }
    },
    watch: {
        innerActiveTab: { handler: "ObserveLogs", flush: "post" },
        dataLogList: { handler: "ObserveLogs", flush: "post" },
        dataLogListLoading: { handler: "ObserveLogs", flush: "post" },
        loadingLogs: { handler: "ReadVisibleLogs", flush: "post" },
        modelValue(tabName) {
            this.SetActiveTab(tabName, true);
        },
        openDiyFormWorkFlow() {
            this.EnsureActiveTab();
        },
        enableDataLog() {
            this.EnsureActiveTab();
        },
        enableDataComment() {
            this.EnsureActiveTab();
        },
        enableDataVersion() {
            this.EnsureActiveTab();
        },
        recordPending(pending) {
            if (!pending) this.EnsureActiveTab();
            this.$nextTick(this.ObserveLogs);
        }
    },
    mounted() {
        this.EnsureActiveTab();
        this.ObserveLogs();
    },
    beforeUnmount() {
        this.HideOperator();
        this._logObserver?.disconnect();
        this._logObserver = null;
    },
    deactivated() {
        this.HideOperator();
    },
    methods: {
        LogLabel(key, fallback) {
            const path = "Msg.FormPresentation.log." + key;
            const value = this.$t?.(path);
            return value && value !== path ? value : fallback;
        },
        OperatorName(item) {
            // 不把当前登录人、原始 Id 或可编辑的日志标题当作操作人。
            return [item.UserName, item.OperatorProfile?.Name, item.OperatorProfile?.Account]
                .find(value => typeof value === "string" && value.trim())?.trim() || "";
        },
        OperatorAvatar(item) {
            return typeof item.Avatar === "string" && !item.Avatar.includes("icon/personal.png") ? item.Avatar : "";
        },
        ShowOperator(item, event) {
            if (!item.OperatorProfile || this.recordPending || this.dataLogListLoading) return;
            this.CancelOperatorHide();
            this.operatorLog = item;
            this.operatorAnchor = event.currentTarget;
        },
        CancelOperatorHide() {
            if (this._operatorHideTimer) clearTimeout(this._operatorHideTimer);
            this._operatorHideTimer = null;
        },
        LeaveOperator() {
            this.CancelOperatorHide();
            this._operatorHideTimer = setTimeout(() => this.HideOperator(), 140);
        },
        HideOperator() {
            this.CancelOperatorHide();
            this.operatorLog = null;
            this.operatorAnchor = null;
        },
        ObserveLogs() {
            this.HideOperator();
            // 弹窗挂在 body 上，切换单据或页签后也要及时释放上一条记录的原文。
            if (this.currentLogDiff && (this.recordPending || this.innerActiveTab !== "DataLog"
                || !this.dataLogList?.includes(this.currentLogDiff.item))) {
                this.showLogDiffDialog = false;
                this.currentLogDiff = null;
            }
            this._logObserver?.disconnect();
            this._logObserver = null;
            this.visibleLogIds = [];
            if (this.recordPending || this.innerActiveTab !== "DataLog" || this.dataLogListLoading || !this.$el?.querySelectorAll) return;
            const cards = this.$el.querySelectorAll("[data-log-id]");
            if (!cards.length) return;
            // 观察真实滚动口，折叠面板和后台页签不下载历史正文。
            if (typeof IntersectionObserver === "undefined") {
                // 旧 WebView 也按滚动位置分批读取。销毁时一并解绑捕获阶段的滚动监听。
                const update = () => {
                    this.visibleLogIds = Array.from(cards).filter(card => {
                        const rect = card.getBoundingClientRect();
                        return rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
                    }).map(card => card.dataset.logId);
                    this.ReadVisibleLogs();
                };
                window.addEventListener("scroll", update, true);
                window.addEventListener("resize", update);
                this._logObserver = { disconnect() {
                    window.removeEventListener("scroll", update, true);
                    window.removeEventListener("resize", update);
                } };
                update();
                return;
            }
            const observer = new IntersectionObserver(entries => {
                if (this._logObserver !== observer) return;
                const visible = new Set(this.visibleLogIds);
                for (const entry of entries) {
                    const id = entry.target.dataset.logId;
                    if (entry.isIntersecting) visible.add(id);
                    else visible.delete(id);
                }
                this.visibleLogIds = Array.from(visible);
                this.ReadVisibleLogs();
            });
            this._logObserver = observer;
            cards.forEach(card => observer.observe(card));
        },
        ReadVisibleLogs() {
            if (this.recordPending || this.innerActiveTab !== "DataLog" || this.dataLogListLoading) return;
            const visible = new Set(this.visibleLogIds);
            let slots = 2 - this.dataLogList.filter(item => item.ContentLoading).length;
            for (const item of this.dataLogList) {
                if (slots <= 0) break;
                if (!item.Id || !visible.has(String(item.Id)) || item.HistoryContentMode !== "OnDemand" || item.ContentLoading || item.ContentError) continue;
                this.$emit("read-data-log", item);
                slots--;
            }
        },
        RefreshCurrentTab() {
            if (this.innerActiveTab === "DataLog") this.OnRefreshDataLog();
            if (this.innerActiveTab === "DataComment") this.OnRefreshDataComment();
            if (this.innerActiveTab === "DataVersion") this.OnRefreshDataVersion();
        },
        GetRelatedTitle(type) {
            const custom = this[{ DataLog: "dataLogTitle", DataComment: "dataCommentTitle", DataVersion: "dataVersionTitle" }[type]];
            if (typeof custom === "string" && custom.trim()) return custom.trim();
            const fallback = { DataLog: "日志", DataComment: "评论", DataVersion: "版本" }[type];
            const key = "Msg." + type;
            const translated = this.$t ? this.$t(key) : "";
            return translated && translated !== key ? translated : fallback;
        },
        GetRelatedCount(type) {
            if (this.recordPending) return "—";
            if (this.relatedCounts?.[type] === null) return "—";
            var value = Number(this.relatedCounts && this.relatedCounts[type]);
            return Number.isFinite(value) && value > 0 ? value : 0;
        },
        CanReadVersionContent(item) {
            return !!item && item.HistoryContentMode !== "MetadataOnly" && (item.HistoryContentMode === "OnDemand" || !!item.Data);
        },
        GetFirstAvailableTab() {
            return this.availableTabs.length > 0 ? this.availableTabs[0] : "";
        },
        GetAvailableTab(tabName) {
            if (tabName && this.availableTabs.indexOf(tabName) > -1) return tabName;
            return this.GetFirstAvailableTab();
        },
        EnsureActiveTab() {
            this.SetActiveTab(this.innerActiveTab || this.modelValue, true);
        },
        SetActiveTab(tabName, shouldEmit) {
            var nextTab = this.GetAvailableTab(tabName);
            if (this.innerActiveTab !== nextTab) {
                this.innerActiveTab = nextTab;
            }
            if (shouldEmit !== false && this.modelValue !== nextTab) {
                this.$emit("update:modelValue", nextTab);
            }
            this.RefreshActiveTabData(nextTab);
        },
        RefreshActiveTabData(tabName) {
            if (this.recordPending) return;
            if (tabName === "DataLog" && !this.dataLogListLoading && (!this.dataLogList || this.dataLogList.length === 0)) {
                this.$emit("refresh-data-log");
            } else if (tabName === "DataComment" && !this.dataCommentListLoading && (!this.dataCommentList || this.dataCommentList.length === 0)) {
                this.$emit("refresh-data-comment");
            } else if (tabName === "DataVersion" && !this.dataVersionListLoading && (!this.dataVersionList || this.dataVersionList.length === 0)) {
                this.$emit("refresh-data-version");
            }
        },
        GetVersionActionText(action) {
            var map = {
                Add: "新增",
                Update: "修改",
                Delete: "删除",
                Restore: "恢复",
                Rollback: "回滚"
            };
            return map[action] ? this.LogLabel(action, map[action]) : action || "版本";
        },
        GetEmptyText() {
            return this.$t ? (this.$t("Msg.EmptyValue") || "空") : "空";
        },
        NormalizeLogValue(value) {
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
        StripHtml(value) {
            var text = this.NormalizeLogValue(value);
            if (!text) return "";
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
        GetDisplayValue(value) {
            return this.StripHtml(value) || this.GetEmptyText();
        },
        GetLogField(log) {
            if (!log || !log.Name) return {};
            return this.diyFieldMap[log.Name] || {};
        },
        IsLargeLogValue(log) {
            var field = this.GetLogField(log);
            var component = (log && log.Component) || field.Component || "";
            var largeComponents = ["RichText", "CodeEditor", "Textarea", "FileUpload", "ImgUpload", "TableChild", "Map", "JsonEditor"];
            var oldValue = this.NormalizeLogValue(log && log.OVal);
            var newValue = this.NormalizeLogValue(log && log.NVal);
            return largeComponents.indexOf(component) > -1
                || oldValue.length > 120
                || newValue.length > 120
                || oldValue.indexOf("\n") > -1
                || newValue.indexOf("\n") > -1
                || /<[^>]+>/.test(oldValue)
                || /<[^>]+>/.test(newValue);
        },
        GetLogSummary(value) {
            var text = this.GetDisplayValue(value);
            return text.length > 54 ? text.substr(0, 54) + "..." : text;
        },
        OpenLogDiff(log, item) {
            this.HideOperator();
            this.currentLogDiff = {
                log: log || {},
                item: item || {}
            };
            this.showLogDiffDialog = true;
        },
        GetLogDiffTitle() {
            var log = this.currentLogDiff && this.currentLogDiff.log;
            return this.LogLabel("changes", "修改差异") + (log && log.Label ? " - " + log.Label : "");
        },
        GetLogDiffValue(key) {
            var log = this.currentLogDiff && this.currentLogDiff.log;
            return this.NormalizeLogValue(log && log[key]) || this.GetEmptyText();
        },
        GetCommentAuthor(comment) {
            if (!comment) return "用户";
            return comment.Title || comment.UserName || comment.CreateUserName || comment.CreateUser || comment.UserId || "用户";
        },
        GetCommentPlainText(content) {
            return this.StripHtml(content);
        },
        GetCommentBrief(content, maxLength) {
            var text = this.GetCommentPlainText(content);
            if (!text) return "原文为空";
            var max = maxLength || 90;
            return text.length > max ? text.substr(0, max) + "..." : text;
        },
        IsLongCommentText(content, maxLength) {
            return this.GetCommentPlainText(content).length > (maxLength || 90);
        },
        HasCommentQuote(item) {
            return !!(item && (item.ParentCommentId || item.ReplyToContent || item.ReplyToUserName));
        },
        GetCommentQuoteKey(item) {
            return (item && item.Id) || "__reply_target";
        },
        IsCommentQuoteExpanded(item) {
            return !!this.expandedCommentQuotes[this.GetCommentQuoteKey(item)];
        },
        ToggleCommentQuote(item) {
            var key = this.GetCommentQuoteKey(item);
            var next = Object.assign({}, this.expandedCommentQuotes);
            next[key] = !next[key];
            this.expandedCommentQuotes = next;
        },
        OnTabChange(tabName) {
            this.SetActiveTab(tabName, true);
        },
        OnRefreshDataLog() {
            this.$emit("refresh-data-log");
        },
        OnRefreshDataComment() {
            this.$emit("refresh-data-comment");
        },
        OnRefreshDataVersion() {
            this.$emit("refresh-data-version");
        },
        OnCallbackStartWork(payload, callback) {
            this.$emit("callback-start-work", payload, callback);
        },
        OnCallbackSendWork(payload, callback) {
            this.$emit("callback-send-work", payload, callback);
        },
        OnCallbackGetFormData(payload) {
            this.$emit("callback-get-form-data", payload);
        },
        OnCallbackFieldSet(fieldName, attrName, value) {
            this.$emit("callback-field-set", fieldName, attrName, value);
        }
    }
};
</script>

<style lang="scss" scoped>
.form-right-panel {
    position: relative;
    min-width: 0;
    container-type: inline-size;

    .panel-refresh, .version-actions button, .log-retry {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 0;
        border-radius: var(--mci-shape-button, 5px);
        background: transparent;
        box-shadow: none;
        color: var(--el-text-color-regular);
        padding: 0;
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
        &:hover, &:active, &:focus-visible {
            color: var(--mci-text-link, var(--el-color-primary));
            background: var(--el-fill-color-light);
        }
        &:focus-visible { outline: 2px solid var(--el-color-primary); }
        &:disabled { cursor: wait; color: var(--el-text-color-secondary); }
    }
    .panel-refresh {
        position: absolute;
        right: 0;
        top: 2px;
        width: 30px;
        height: 30px;
        z-index: 2;
    }
    .panel-refresh + .form-right-tabs :deep(> .el-tabs__header) { margin-right: 34px; }
    .log-retry { font-size: 12px; min-height: 28px; }
    .log-placeholder {
        width: 72%;
        height: 12px;
        margin: 6px 0;
        border-radius: var(--mci-shape-input, 4px);
        background: var(--el-fill-color);
    }
    time {
        font-size: 12px;
        line-height: 18px;
        font-weight: 400;
        color: var(--el-text-color-regular);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .history-availability-note {
        margin-top: 6px;
        color: var(--el-text-color-regular);
        font-size: 12px;
        line-height: 1.6;
        overflow-wrap: anywhere;
    }

    :deep(.form-right-tabs > .el-tabs__header) {
        margin: 0 0 calc(5px * var(--mci-ui-scale, 1));

        .el-tabs__item {
            padding-inline: var(--mci-space-1, 4px);

            .tab-label {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                .el-icon {
                    font-size: 1em;
                }
                .mci-tab-badge {
                    min-width: 0;
                    height: auto;
                    margin: 0;
                    padding: 0;
                    border: 0;
                    background: transparent;
                    color: var(--el-text-color-secondary);
                    font-size: .86em;
                    font-weight: 500;
                    line-height: inherit;
                    font-variant-numeric: tabular-nums;
                }
            }

            &.is-active .mci-tab-badge { color: inherit; }
        }
    }

    .panel-card {
        background: var(--mci-bg-card, var(--el-bg-color));
        border: 1px solid var(--mci-border-color, var(--el-border-color-lighter));
        border-radius: min(5px, var(--mci-shape-panel, 5px));
        padding: var(--mci-space-2, 8px);
    }

    .related-panel {
        padding: 4px 6px;
        min-width: 0;
        border: 0;
        background: transparent;
    }

    .panel-empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: var(--mci-space-3, 12px) 0;
        gap: 6px;
        color: var(--el-text-color-placeholder, #a8abb2);
        font-size: 13px;
        .el-icon {
            font-size: calc(18px * var(--mci-ui-scale, 1));
            opacity: 0.6;
        }
    }

    .comment-input-wrapper {
        margin-bottom: 6px;
        .comment-reply-target {
            position: relative;
            margin-bottom: 10px;
            padding: 10px 12px;
            border: 1px solid var(--el-color-primary-light-7, #a0cfff);
            border-radius: 8px;
            background: var(--el-color-primary-light-9, #ecf5ff);

            .comment-reply-head {
                display: flex;
                align-items: center;
                gap: 6px;
                color: var(--el-text-color-secondary, #909399);
                font-size: 12px;

                strong {
                    color: var(--el-text-color-primary, #303133);
                    font-weight: 600;
                }

                :deep(.el-button) {
                    margin-left: auto;
                    padding: 0 2px;
                }
            }

            .comment-reply-preview {
                margin-top: 6px;
                color: var(--el-text-color-regular, #606266);
                font-size: 12px;
                line-height: 1.6;
                word-break: break-word;
            }
        }
        :deep(.el-textarea__inner) {
            border-radius: 8px;
            font-size: 13px;
        }
        .comment-actions {
            margin-top: 5px;
            text-align: right;
            :deep(.el-button) { box-shadow: none; min-height: 28px; border-radius: var(--mci-shape-button, 5px); }
        }
    }

    .datalog-timeline {
        :deep(.el-timeline) { padding: 4px 0 0 6px; margin: 0; }
        :deep(.el-timeline-item) { padding-bottom: 12px; }
        :deep(.el-timeline-item__wrapper) { padding-left: 27px; top: 0; }
        :deep(.el-timeline-item__dot) { left: -6px; top: 0; }
        :deep(.el-timeline-item__tail) { border-color: var(--el-border-color-lighter); }
    }
    .log-entries {
        padding: 4px 0 0;
        margin: 0;
        list-style: none;
        > li {
            position: relative;
            padding: 0 0 14px 36px;
            &:not(:last-child)::before {
                content: "";
                position: absolute;
                inset: 32px auto 4px 13px;
                width: 1px;
                background: var(--el-border-color-lighter);
            }
        }
    }
    .log-operator, .log-diff-link {
        display: inline-flex;
        align-items: center;
        min-width: 0;
        padding: 0;
        border: 0;
        border-radius: var(--mci-shape-button, 5px);
        background: transparent;
        box-shadow: none;
        font: inherit;
        cursor: pointer;
        &:hover, &:focus-visible { color: var(--mci-text-link, var(--el-color-primary)); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    }
    .log-operator {
        gap: 8px;
        color: var(--el-text-color-primary);
        &:disabled { cursor: default; opacity: 1; color: inherit; }
        &[aria-expanded="true"] { color: var(--mci-text-link, var(--el-color-primary)); }
    }
    .log-operator-name {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-align: left;
    }
    .log-action { font-size: 12px; color: var(--el-text-color-regular); font-weight: 400; }
    .log-diff-link {
        gap: 4px;
        min-height: 24px;
        padding: 0 3px;
        color: var(--el-text-color-regular);
        line-height: 1.4;
        font-size: 12px;
        font-weight: 400;
        flex: none;
        &:hover, &:focus-visible { background: var(--el-fill-color-light); }
    }
    .log-card {
        min-width: 0;
        .log-title {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 2px 6px;
            line-height: 22px;
            font-weight: 600;
            font-size: 13px;
            color: var(--el-text-color-primary);
            margin-bottom: 2px;
            overflow-wrap: anywhere;
            &.log-heading {
                margin-left: -36px;
                justify-content: flex-start;
                align-items: center;
                flex-wrap: nowrap;
                .log-action { flex: none; }
                time { margin-left: auto; }
            }
        }
        .log-row {
            display: flex;
            align-items: center;
            flex-wrap: nowrap;
            gap: 6px;
            font-size: 12px;
            line-height: 1.6;
            padding: 2px 0;
            min-width: 0;

            .log-field {
                color: var(--el-color-primary, #409eff);
                font-weight: 500;
                flex-shrink: 0;
                max-width: 108px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .log-arrow {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                min-width: 0;
                flex: 1;
                color: var(--el-text-color-regular, #606266);
                .log-old {
                    color: var(--el-text-color-regular);
                    text-decoration: line-through;
                }
                .log-new {
                    color: var(--el-text-color-primary);
                    font-weight: 500;
                }
                .log-old,
                .log-new {
                    min-width: 0;
                    max-width: 45%;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .el-icon {
                    flex: 0 0 auto;
                    color: var(--el-text-color-secondary, #909399);
                }
            }

            &.is-large {
                align-items: flex-start;
                justify-content: space-between;
                gap: 8px;
                padding: 7px 0;
                border-top: 1px dashed var(--el-border-color-lighter, #ebeef5);

                &:first-of-type {
                    border-top: none;
                }

                .log-large-main {
                    min-width: 0;
                    flex: 1;
                    .log-field {
                        display: block;
                        line-height: 24px;
                        max-width: 100%;
                        font-weight: 500;
                        color: var(--el-text-color-primary);
                    }
                }

                .log-large-summary {
                    display: flex;
                    align-items: center;
                    gap: 4px;
                    min-width: 0;
                    margin-top: 2px;
                    color: var(--el-text-color-secondary, #909399);

                    .log-old,
                    .log-new {
                        min-width: 0;
                        max-width: 42%;
                        overflow: hidden;
                        text-overflow: ellipsis;
                        white-space: nowrap;
                    }

                    .log-old {
                        color: var(--el-text-color-secondary);
                        text-decoration: line-through;
                    }

                    .log-new {
                        color: var(--el-text-color-primary);
                        font-weight: 500;
                    }

                    .el-icon {
                        flex: 0 0 auto;
                    }
                }

            }
        }

        .log-comment-content {
            font-size: 13px;
            line-height: 1.6;
            color: var(--el-text-color-regular, #606266);
            word-break: break-word;
        }

        .comment-quote {
            margin-bottom: 8px;
            padding: 8px 10px;
            border-left: 3px solid var(--el-color-primary-light-5, #79bbff);
            border-radius: 6px;
            background: var(--el-fill-color-blank, #fff);

            .comment-quote-title {
                margin-bottom: 4px;
                color: var(--el-text-color-secondary, #909399);
                font-size: 12px;
                font-weight: 600;
            }

            .comment-quote-content {
                color: var(--el-text-color-regular, #606266);
                font-size: 12px;
                line-height: 1.55;
                word-break: break-word;
            }
        }

        .comment-quote-toggle {
            margin-top: 3px;
            padding: 0;
            height: 20px;
        }

        .comment-item-actions {
            display: flex;
            justify-content: flex-end;
            margin-top: 0;

            :deep(.el-button) {
                background: transparent;
                box-shadow: none;
                padding: 2px 4px;
            }
        }
    }

    .version-list {
        min-height: 90px;
    }

    .version-card {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 9px 0;
        border-bottom: 1px solid var(--el-border-color-lighter);
        &:last-child { border-bottom: 0; }
        .version-card-main { flex: 1; min-width: 0; }
        .version-title {
            display: flex;
            align-items: baseline;
            gap: 7px;
            font-size: 12px;
            line-height: 20px;
            white-space: nowrap;
            color: var(--el-text-color-regular);
            strong {
                color: var(--el-text-color-primary);
                font-size: 14px;
                font-variant-numeric: tabular-nums;
                overflow: hidden;
                text-overflow: ellipsis;
            }
        }
        .version-author { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
        .version-actions {
            display: flex;
            flex: none;
            button { width: 30px; height: 32px; }
        }
    }
    @container (max-width: 339px) {
        :deep(.form-right-tabs .tab-label .el-icon) { display: none; }
        .version-card time { font-size: 11px; white-space: normal; }
    }
    @container (max-width: 300px) {
        .log-card .log-title.log-heading {
            flex-wrap: wrap;
            .log-operator { max-width: calc(100% - 68px); }
            time { width: 100%; margin-left: 36px; }
        }
    }
    @media (pointer: coarse) {
        .log-operator, .log-diff-link { min-height: 44px; }
        .version-card .version-actions button { width: 44px; height: 44px; }
        .panel-refresh { top: 0; width: 44px; height: 44px; }
        .panel-refresh + .form-right-tabs :deep(> .el-tabs__header) { margin-right: 46px; min-height: 44px; }
    }
}

.log-portrait {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--el-color-primary-light-9);
    color: var(--mci-text-link, var(--el-color-primary));
    font-size: 13px;
    font-weight: 600;
}
.log-operator-card {
    color: var(--el-text-color-primary);
    font-size: 13px;
    text-align: left;
    line-height: 1.5;
    overflow-wrap: anywhere;
    .log-profile-title { display: flex; align-items: center; gap: 10px; }
    strong { font-size: 14px; font-weight: 600; }
    small { display: block; font-size: 12px; color: var(--el-text-color-regular); }
    dl {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 7px 14px;
        border-top: 1px solid var(--el-border-color-lighter);
        margin: 10px 0 0;
        padding: 10px 0 0;
        max-height: 42vh;
        overflow: auto;
    }
    dt { color: var(--el-text-color-regular); }
    dd { margin: 0; }
}

.form-right-panel.is-mobile-drawer {
    padding: 0;
    .panel-card {
        border: none;
        background: transparent;
        padding: 0;
    }
}

:global(.el-dialog.log-diff-dialog) {
    max-width: calc(100vw - 48px);
    margin-left: auto !important;
    margin-right: auto !important;
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 18px 52px rgba(15, 23, 42, 0.2);
}

:global(.el-dialog.log-diff-dialog .el-dialog__header) {
    margin: 0;
    padding: 13px 16px;
    border-bottom: 1px solid var(--el-border-color-lighter, #ebeef5);
}

:global(.el-dialog.log-diff-dialog .el-dialog__title) {
    font-size: 14px;
    font-weight: 600;
}

:global(.el-dialog.log-diff-dialog .el-dialog__body) {
    padding: 12px;
    max-height: 78vh;
    overflow: hidden;
    background: var(--el-fill-color-extra-light, #fafafa);
}

:global(.log-diff-dialog .log-diff-grid) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    height: min(680px, 72vh);
    min-height: 360px;
}

:global(.log-diff-dialog .log-diff-pane) {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    border: 1px solid var(--el-border-color-lighter, #ebeef5);
    border-radius: 8px;
    overflow: hidden;
    background: var(--el-bg-color, #fff);
}

:global(.log-diff-dialog .log-diff-pane-title) {
    flex: 0 0 auto;
    padding: 9px 12px;
    border-bottom: 1px solid var(--el-border-color-lighter, #ebeef5);
    background: var(--el-fill-color-blank, #fff);
    font-size: 13px;
    font-weight: 600;
}

:global(.log-diff-dialog .log-diff-pane-title.is-old) {
    color: var(--el-text-color-secondary, #909399);
}

:global(.log-diff-dialog .log-diff-pane-title.is-new) {
    color: var(--el-color-danger, #f56c6c);
}

:global(.log-diff-dialog pre) {
    flex: 1;
    min-height: 0;
    margin: 0;
    overflow: auto;
    padding: 12px;
    color: var(--el-text-color-primary, #303133);
    font-family: Consolas, Monaco, "Courier New", monospace;
    font-size: 12px;
    line-height: 1.65;
    white-space: pre;
    tab-size: 4;
}

@media (max-width: 760px) {
    :global(.el-dialog.log-diff-dialog) {
        width: 92vw !important;
        max-width: 92vw;
    }

    :global(.log-diff-dialog .log-diff-grid) {
        grid-template-columns: 1fr;
        height: 76vh;
        min-height: 0;
    }
}
</style>
