<template>
    <!--自动编号-->
    <el-input :model-value="AutoNumberDisplayValue" :disabled="true" :title="AutoNumberPreviewMessage" :placeholder="LoadMode === 'Design' ? field.Config.AutoNumberFixed + DiyCommon.Add0(1, field.Config.AutoNumberLength) : '保存时自动生成'" @focus="SelectField(field)">
        <template #suffix>
            <span v-if="AutoNumberPreviewValue" class="mci-auto-number-estimate">预计</span>
            <span v-else-if="AutoNumberPreviewLoading" class="mci-auto-number-estimate">计算中</span>
            <el-icon v-else-if="AutoNumberConfigurationError || AutoNumberPreviewError" class="mci-auto-number-warning"><WarningFilled /></el-icon>
            <i v-if="!DiyCommon.IsNull(field.Config.TextIcon) && field.Config.TextIconPosition == 'right'" :class="field.Config.TextIcon" />
        </template>
        <template #prefix><i v-if="!DiyCommon.IsNull(field.Config.TextIcon) && field.Config.TextIconPosition == 'left'" :class="field.Config.TextIcon" /></template>

        <template v-if="!DiyCommon.IsNull(field.Config.TextApend) && field.Config.TextApendPosition == 'left'" #prepend>{{ field.Config.TextApend }}</template>
        <template v-if="!DiyCommon.IsNull(field.Config.TextApend) && field.Config.TextApendPosition == 'right'" #append>{{ field.Config.TextApend }}</template>
    </el-input>

    <!-- 配置弹窗 - 设计模式下可用 -->
    <el-dialog
        v-if="configDialogVisible"
        v-model="configDialogVisible"
        title="自动编号配置"
        width="550px"
        draggable
        align-center
        :close-on-click-modal="false"
        destroy-on-close
        append-to-body
    >
        <el-form label-width="120px" label-position="left" size="small">
            <el-form-item label="固定前缀">
                <el-input v-model="configForm.AutoNumberFixed" placeholder="如：ORD、INV" />
                <div class="form-item-tip">编号的固定前缀部分</div>
            </el-form-item>
            <el-alert v-if="AutoNumberConfigError" :title="AutoNumberConfigError" type="warning" :closable="false" show-icon class="mci-autonumber-config-warning" />
            
            <el-form-item label="默认位数">
                <el-input-number v-model="configForm.AutoNumberLength" :min="1" :max="20" />
                <div class="form-item-tip">数字部分的位数，不足时补0</div>
            </el-form-item>
            
            <el-form-item label="关联列">
                <el-select v-model="configForm.AutoNumberFields" multiple clearable filterable placeholder="选择关联字段" style="width: 100%">
                    <el-option v-for="item in AutoNumberFieldOptions" :key="item.Id" :label="GetAutoNumberFieldLabel(item)" :value="item.Id" />
                </el-select>
                <div class="form-item-tip">按关联字段分组生成独立编号序列</div>
            </el-form-item>
            
            <el-form-item label="数据规则">
                <el-radio-group v-model="configForm.DataRule" class="mci-autonumber-rule-options">
                    <el-radio value="">全部数据</el-radio>
                    <el-radio value="NoDeleted">排除已删除数据</el-radio>
                </el-radio-group>
                <div class="form-item-tip">计算编号时的数据筛选规则</div>
            </el-form-item>
            
            <el-form-item label="生成规则">
                <el-radio-group v-model="configForm.CreateRule" class="mci-autonumber-rule-options">
                    <el-radio value="">匹配记录数 + 1</el-radio>
                    <el-radio value="MaxValueAdd1">最大编号 + 1</el-radio>
                </el-radio-group>
                <div class="form-item-tip">新编号的生成方式</div>
            </el-form-item>
        </el-form>
        <template #footer>
            <el-button @click="configDialogVisible = false">取消</el-button>
            <el-button type="primary" :disabled="Boolean(AutoNumberConfigError)" @click="saveConfig">确定</el-button>
        </template>
    </el-dialog>
</template>

<script>
import _ from "underscore";
import { WarningFilled } from "@element-plus/icons-vue";
import { buildAutoNumberPreviewRequest, getAutoNumberConfigurationError, readAutoNumberPreviewValue } from "../auto-number-preview.js";
export default {
    name: "diy-radio",
    inheritAttrs: false,
    emits: ['ModelChange', 'CallbackRunV8Code', 'CallbackSelectField', 'CallbackFormValueChange', 'CallbackInTableEditSave', 'update:modelValue'],
    data() {
        return {
            ModelValue: 0,
            LastModelValue: 0,
            AutoNumberPreviewValue: "",
            AutoNumberPreviewError: "",
            AutoNumberPreviewLoading: false,
            AutoNumberPreviewGeneration: 0,
            AutoNumberPreviewTimer: null,
            AutoNumberPreviewDisposed: false,
            // 配置弹窗相关
            configDialogVisible: false,
            configForm: {
                AutoNumberFixed: '',
                AutoNumberLength: 4,
                AutoNumberFields: [],
                DataRule: '',
                CreateRule: ''
            }
        };
    },
    model: {
        prop: "ModelProps",
        event: "ModelChange"
    },
    props: {
        LoadMode: { type: String, default: "" },
        SysMenuId: { type: String, default: "" },
        ParentFormLoadFinish: { type: Boolean, default: true },
        TableChildAuth: { type: Object, default: null },
        modelValue: {},
        ModelProps: {},
        field: {
            type: Object,
            default() {
                return {};
            }
        },
        DiyTableModel: {
            type: Object,
            default() {
                return {};
            }
        },
        ApiReplace: {
            type: Object,
            default() {
                return {};
            }
        },
        FormDiyTableModel: {
            type: Object,
            default() {
                return {};
            }
        },
        //表单模式Add、Edit、View
        FormMode: {
            type: String,
            default: "" //View
        },
        // ['FieldName1','FieldName2']
        ReadonlyFields: {
            type: Array,
            default: () => []
        },
        FieldReadonly: {
            type: Boolean,
            default: null
        },
        TableInEdit: {
            type: Boolean,
            default: false
        },
        TableId: {
            type: String,
            default: "" //View
        },
        DiyFieldList: {
            type: Array,
            default: () => []
        },
        SysMenuModel: {
            type: Object,
            default() {
                return {};
            }
        }
    },

    watch: {
        AutoNumberPreviewSignature: {
            immediate: true,
            handler() { this.ScheduleAutoNumberPreview(); }
        },
        //radio组件目前有点问题，FormSet赋值并不会触发此事件
        modelValue: function (newVal, oldVal) {
            var self = this;
            if (newVal != oldVal) {
                self.ModelValue = newVal;
            }
        },
        ModelProps: function (newVal, oldVal) {
            var self = this;
            if (newVal != oldVal) {
                self.ModelValue = self.ModelProps;
            }
        }
    },

    components: { WarningFilled },

    computed: {
        AutoNumberConfigurationError() { return getAutoNumberConfigurationError(this.field); },
        AutoNumberConfigError() {
            return getAutoNumberConfigurationError({ ...this.field, Config: { ...this.field.Config, AutoNumberFixed: this.configForm.AutoNumberFixed, AutoNumberLength: this.configForm.AutoNumberLength } });
        },
        AutoNumberPreviewRequest() {
            return buildAutoNumberPreviewRequest({
                field: this.field, fields: this.DiyFieldList, form: this.FormDiyTableModel,
                table: this.DiyTableModel, tableId: this.TableId,
                sysMenuId: this.SysMenuId || this.SysMenuModel?.Id,
                formMode: this.FormMode, loadMode: this.LoadMode,
                ready: this.ParentFormLoadFinish, tableChildAuth: this.TableChildAuth
            });
        },
        AutoNumberPreviewSignature() {
            return JSON.stringify({ request: this.AutoNumberPreviewRequest, api: this.DiyCommon?.GetApiBase?.(), tenant: this.DiyCommon?.GetOsClient?.() });
        },
        AutoNumberDisplayValue() {
            const adding = ["Add", "Insert"].includes(this.FormMode) || this.FormDiyTableModel?._IsInTableAdd === true;
            const empty = this.ModelValue === 0 || this.ModelValue === "0" || this.ModelValue === "" || this.ModelValue == null;
            return adding && this.LoadMode !== "Design" && empty ? this.AutoNumberPreviewValue : this.ModelValue;
        },
        AutoNumberPreviewMessage() {
            return this.AutoNumberConfigurationError || this.AutoNumberPreviewError
                || (this.AutoNumberPreviewValue ? "预计编号，不占号；保存时由服务器重新分配，实际编号可能变化。" : "保存时由服务器自动生成编号。");
        },
        AutoNumberFieldOptions() {
            var self = this;
            return (self.DiyFieldList || []).filter(function (fieldItem) {
                return fieldItem && fieldItem.Id && fieldItem.Id !== self.field.Id;
            });
        }
    },

    mounted() {
        var self = this;
        self.ModelValue = self.FormDiyTableModel[self.field.Name] || 0;
        self.LastModelValue = self.FormDiyTableModel[self.field.Name] || 0;
        self.$nextTick(function () {
            self.Initing = false;
        });
    },

    beforeUnmount() {
        this.AutoNumberPreviewDisposed = true;
        this.AutoNumberPreviewGeneration++;
        if (this.AutoNumberPreviewTimer) clearTimeout(this.AutoNumberPreviewTimer);
    },

    methods: {
        ScheduleAutoNumberPreview() {
            const generation = ++this.AutoNumberPreviewGeneration;
            if (this.AutoNumberPreviewTimer) clearTimeout(this.AutoNumberPreviewTimer);
            this.AutoNumberPreviewTimer = null;
            this.AutoNumberPreviewValue = "";
            this.AutoNumberPreviewError = "";
            const request = this.AutoNumberPreviewRequest;
            this.AutoNumberPreviewLoading = Boolean(request);
            if (!request || this.AutoNumberPreviewDisposed) return;
            this.AutoNumberPreviewTimer = setTimeout(() => {
                this.AutoNumberPreviewTimer = null;
                this.LoadAutoNumberPreview(request, generation);
            }, 250);
        },
        async LoadAutoNumberPreview(request, generation) {
            const current = () => !this.AutoNumberPreviewDisposed && generation === this.AutoNumberPreviewGeneration;
            try {
                // 只读预估由真实表配置与Add权限决定；结果绝不写ModelValue/表单或触发字段V8。
                const response = await this.DiyCommon.Http.Post({
                    Url: "/api/FormEngine/PreviewAutoNumbers",
                    Headers: { osclient: this.DiyCommon.GetOsClient() },
                    PostParam: request, ParamType: "json", Timeout: 15
                });
                if (!current()) return;
                this.AutoNumberPreviewValue = readAutoNumberPreviewValue(response, this.field.Id);
                if (!this.AutoNumberPreviewValue) this.AutoNumberPreviewError = "编号预览暂不可用，保存时由服务器生成。";
            } catch {
                if (current()) this.AutoNumberPreviewError = "编号预览暂不可用，保存时由服务器生成。";
            } finally {
                if (current()) this.AutoNumberPreviewLoading = false;
            }
        },
        Init() {
            var self = this;
            self.ModelValue = self.GetFieldValue(self.field, self.FormDiyTableModel) || 0;
            self.LastModelValue = self.GetFieldValue(self.field, self.FormDiyTableModel) || 0;
        },
        GetFieldValue(field, form) {
            var self = this;
            if (!self.DiyCommon.IsNull(field.AsName)) {
                return form[field.AsName];
            }
            return form[field.Name];
        },
        ModelChangeMethods(item) {
            var self = this;
            self.ModelValue = item;
            self.$emit("ModelChange", self.ModelValue);
            self.$emit("update:modelValue", self.ModelValue);
        },
        CommonV8CodeChange(item, field) {
            var self = this;
            self.ModelChangeMethods(item);
            if (field.V8Code || field.Config.V8Code) {
                // self.RunV8Code(field, item)
                self.$emit("CallbackRunV8Code", { field: field, thisValue: item });
            }
            //如果是表内编辑，要自动保存
            if (self.TableInEdit && self.FormDiyTableModel._IsInTableAdd !== true) {
                // 让父组件（diy-table）中央接管：实现 SysMenuModel.SaveType 的 Auto(全行保存) / Submit(批量提交)
                var __interceptPayload = { row: self.FormDiyTableModel, field: self.field, oldValue: self.LastModelValue, newValue: self.ModelValue, handled: false };
                self.$emit("CallbackInTableEditSave", __interceptPayload);
                if (__interceptPayload.handled === true) { self.LastModelValue = self.ModelValue; return; }
                var param = {
                    TableId: self.TableId,
                    // _TableRowId : self.FormDiyTableModel.Id,
                    Id: self.FormDiyTableModel.Id,
                    _FormData: {}
                };
                param._FormData[self.field.Name] = self.ModelValue;
                let dataLog = [
                    {
                        Name: field.Name,
                        Label: field.Label || key,
                        Component: field.Component,
                        OVal: self.LastModelValue || "", //老值
                        NVal: self.ModelValue || "" //新值
                    }
                ];
                param._DataLog = JSON.stringify(dataLog);

                var apiUrl = self.DiyApi.UptDiyTableRow;
                if (self.DiyTableModel && self.DiyTableModel.ApiReplace && self.DiyTableModel.ApiReplace.Update) {
                    apiUrl = self.DiyCommon.RepalceUrlKey(self.DiyTableModel.ApiReplace.Update);
                }
                //liucheng2025-10-8 可配置，表内编辑保存一起提交，值变更不会实时更新子表数据。
                if (self.SysMenuModel && self.SysMenuModel.AddBtnType == "InTable" && self.SysMenuModel.SaveType == "提交一起保存") {
                    if (!self.FormDiyTableModel._DataStatus) {
                        // 如果是新增的行，设置为Add状态，否则设置为Edit状态
                        if (self.FormDiyTableModel._IsInTableAdd === true) {
                            self.FormDiyTableModel["_DataStatus"] = "Add";
                        } else {
                            self.FormDiyTableModel["_DataStatus"] = "Edit";
                        }
                    }
                    return;
                }
                // self.DiyCommon.UptDiyTableRow(param, function(result){
                self.DiyCommon.Post(apiUrl, param, function (result) {
                    if (self.DiyCommon.Result(result)) {
                        self.DiyCommon.Tips(self.$t("Msg.Success"));
                    }
                });
            }
            self.$emit("CallbackFormValueChange", self.field, item);
        },
        GetFieldReadOnly(field) {
            var self = this;
            if (self.FieldReadonly == true) {
                return true;
            }
            //如果按钮设置了预览可点击
            //并且按钮Readonly属性不为true，
            //并且ReadonlyFields不包含此字段
            //则返回false(不禁用)
            // if((field.Component == 'MultipleSelect'  || field.Component == 'Select' )
            //     // && field.Config.Button.PreviewCanClick === true
            //     && !field.Readonly
            //     && !(self.ReadonlyFields.indexOf(field.Name) > -1)){
            //     return false;
            // }

            if (self.FormMode == "View") {
                return true;
            }
            if (self.ReadonlyFields.indexOf(field.Name) > -1) {
                return true;
            }
            return field.Readonly ? true : false;
        },
        GetFieldPlaceholder(field) {
            var self = this;
            var result = "";
            if (!self.DiyCommon.IsNull(field.Placeholder)) {
                result = field.Placeholder;
            }
            if (!self.DiyCommon.IsNull(field.Code)) {
                if (!self.DiyCommon.IsNull(field.Placeholder)) {
                    result += "(" + field.Code + ")";
                } else {
                    result = field.Code;
                }
            }
            return result;
        },
        SelectField(field) {
            var self = this;
            self.$emit("CallbackSelectField", field);
        },
        SelectChange(item, field) {
            var self = this;
            self.ModelChangeMethods(item);

            //如果是表内编辑，失去焦点要自动保存
            //2021-11-28注意：下拉框 ，保存的时候不是保存整个值 ，整个值可能是个json，是只保存设置的存储字段
            if (self.TableInEdit && self.LastModelValue != self.ModelValue && self.FormDiyTableModel._IsInTableAdd !== true) {
                // 让父组件（diy-table）中央接管：实现 SysMenuModel.SaveType 的 Auto(全行保存) / Submit(批量提交)
                var __interceptPayload = { row: self.FormDiyTableModel, field: self.field, oldValue: self.LastModelValue, newValue: self.ModelValue, handled: false };
                self.$emit("CallbackInTableEditSave", __interceptPayload);
                if (__interceptPayload.handled === true) { self.LastModelValue = self.ModelValue; return; }
                var param = {
                    TableId: self.TableId,
                    Id: self.FormDiyTableModel.Id,
                    _FormData: {}
                };
                param._FormData[self.field.Name] = self.ModelValue;
                //2021-12-06新增这一句，之前少了，在diy-form.vue中一直有这个调用，会处理Select控制最终存字段的配置
                self.DiyCommon.ForRowModelHandler(param._FormData, self.DiyFieldList);
                param._FormData = self.DiyCommon.ConvertRowModel(param._FormData);

                var apiUrl = self.DiyApi.UptDiyTableRow;
                if (self.DiyTableModel && self.DiyTableModel.ApiReplace && self.DiyTableModel.ApiReplace.Update) {
                    apiUrl = self.DiyCommon.RepalceUrlKey(self.DiyTableModel.ApiReplace.Update);
                }

                // self.DiyCommon.UptDiyTableRow(param, function(result){
                self.DiyCommon.Post(apiUrl, param, function (result) {
                    if (self.DiyCommon.Result(result)) {
                        self.LastModelValue = self.ModelValue;
                        self.DiyCommon.Tips(self.$t("Msg.Success"));
                    }
                });
            }

            if ((field.Component == "Select" || field.Component == "MultipleSelect") && (field.V8Code || field.Config.V8Code)) {
                // self.RunV8Code(field, item)
                self.$emit("CallbackRunV8Code", { field: field, thisValue: item });
            }
            self.$emit("CallbackFormValueChange", self.field, item);
        },
        GetSelectValueKey(field) {
            var self = this;
            // console.log('GetSelectValueKey:'+field.Name);
            //如果设置了存储形式为json，则SelectSaveField设置无效
            //但是，存储形式为Json，也需要设置value-key
            // if (field.Config.SelectSaveFormat == 'Json' || self.DiyCommon.IsNull(field.Config.SelectSaveFormat)) {
            //     return '';
            // }
            if (self.DiyCommon.IsNull(field.Config.SelectLabel) && self.DiyCommon.IsNull(field.Config.SelectSaveField)) {
                return "";
            }
            //如果是存储字段
            else {
                return self.DiyCommon.IsNull(field.Config.SelectSaveField) ? field.Config.SelectLabel : field.Config.SelectSaveField;
            }
        },
        SelectRemoteMethod(query, field) {
            var self = this;
            if (field.Config.DataSourceSqlRemote == true) {
                //query !== ''
                field.Config.DataSourceSqlRemoteLoading = true;
                var apiGetDiyFieldSqlData = self.DiyApi.GetDiyFieldSqlData;
                if (!self.DiyCommon.IsNull(self.ApiReplace && self.ApiReplace.GetDiyFieldSqlData)) {
                    apiGetDiyFieldSqlData = self.ApiReplace.GetDiyFieldSqlData;
                }
                self.DiyCommon.Post(
                    apiGetDiyFieldSqlData,
                    {
                        _FieldId: field.Id,
                        _TableChildAuth: field._TableChildAuth || null,
                        // OsClient: self.OsClient,
                        _FormData: {},
                        _Keyword: query
                    },
                    function (result) {
                        //2020-12-30，这里不能直接赋值，因为要考虑到选择的数据是第N页的，这时候可能又只取了第一页
                        //这里要把设置的默认值加进入，不然开启了limit远程搜索后，不显示值或者错误
                        //注意这里的逻辑和DiyCommon的SetFieldData逻辑类似 ，如果这里修改，那边需要同步
                        if (self.DiyCommon.Result(result)) {
                            field.Data = result.Data;
                        }
                        field.Config.DataSourceSqlRemoteLoading = false;
                    },
                    function (error) {
                        field.Config.DataSourceSqlRemoteLoading = false;
                    }
                );
            }
        },
        GetAutoNumberFieldLabel(fieldItem) {
            if (!fieldItem) {
                return "";
            }
            var label = fieldItem.Label || fieldItem.Name || "";
            if (fieldItem.Name && label !== fieldItem.Name) {
                label += "（" + fieldItem.Name + "）";
            }
            return label;
        },
        NormalizeAutoNumberFields(autoNumberFields) {
            var self = this;
            var fieldValues = [];
            if (Array.isArray(autoNumberFields)) {
                fieldValues = autoNumberFields;
            } else if (typeof autoNumberFields === "string") {
                if (self.DiyCommon.IsNull(autoNumberFields)) {
                    return [];
                }
                try {
                    var parsedFields = JSON.parse(autoNumberFields);
                    fieldValues = Array.isArray(parsedFields) ? parsedFields : [autoNumberFields];
                } catch (error) {
                    fieldValues = autoNumberFields.split(",");
                }
            } else if (!self.DiyCommon.IsNull(autoNumberFields)) {
                fieldValues = [autoNumberFields];
            }

            var fieldIdList = [];
            fieldValues.forEach(function (fieldValue) {
                if (self.DiyCommon.IsNull(fieldValue)) {
                    return;
                }
                var fieldValueText = fieldValue.toString();
                var fieldItem = (self.DiyFieldList || []).find(function (optionItem) {
                    return optionItem && (optionItem.Id === fieldValueText || optionItem.Name === fieldValueText);
                });
                var fieldId = fieldItem ? fieldItem.Id : fieldValueText;
                if (fieldId && fieldId !== self.field.Id && fieldIdList.indexOf(fieldId) === -1) {
                    fieldIdList.push(fieldId);
                }
            });
            return fieldIdList;
        },
        // ==================== 配置弹窗相关方法 ====================
        openConfig() {
            var self = this;
            // 初始化配置表单
            if (!self.field.Config) {
                self.field.Config = {};
            }
            if (!self.field.Config.AutoNumber) {
                self.field.Config.AutoNumber = {};
            }
            self.configForm = {
                AutoNumberFixed: self.field.Config.AutoNumberFixed || '',
                AutoNumberLength: self.field.Config.AutoNumberLength || 4,
                AutoNumberFields: self.NormalizeAutoNumberFields(self.field.Config.AutoNumberFields),
                DataRule: self.field.Config.AutoNumber.DataRule || '',
                CreateRule: self.field.Config.AutoNumber.CreateRule || ''
            };
            self.configDialogVisible = true;
        },
        saveConfig() {
            var self = this;
            if (self.AutoNumberConfigError) {
                self.DiyCommon.Tips(self.AutoNumberConfigError, false);
                return;
            }
            var autoNumberFields = self.NormalizeAutoNumberFields(self.configForm.AutoNumberFields);
            // 保存配置到 field.Config
            self.field.Config.AutoNumberFixed = self.configForm.AutoNumberFixed;
            self.field.Config.AutoNumberLength = self.configForm.AutoNumberLength;
            self.field.Config.AutoNumberFields = autoNumberFields;
            self.configForm.AutoNumberFields = autoNumberFields;
            
            // 保存 AutoNumber 相关配置
            if (!self.field.Config.AutoNumber) {
                self.field.Config.AutoNumber = {};
            }
            self.field.Config.AutoNumber.DataRule = self.configForm.DataRule;
            self.field.Config.AutoNumber.CreateRule = self.configForm.CreateRule;
            
            self.configDialogVisible = false;
            self.DiyCommon.Tips('配置已保存', true);
        }
    }
};
</script>

<style lang="scss" scoped>
.mci-auto-number-estimate { margin-right: 4px; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small, 11px); }
.mci-auto-number-warning { color: var(--el-color-warning); }
.mci-autonumber-config-warning { margin-bottom: 12px; }
.mci-autonumber-rule-options { display: flex; flex-wrap: wrap; gap: 2px 12px; }
.mci-autonumber-rule-options :deep(.el-radio) { margin-right: 0; min-height: 32px; }
@media (max-width: 767px) { .mci-autonumber-rule-options :deep(.el-radio) { min-height: 44px; } }
.form-item-tip {
    font-size: 12px;
    color: #909399;
    line-height: 1.5;
    margin-top: 4px;
}
</style>
