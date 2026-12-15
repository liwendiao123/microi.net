<template>
    <el-card v-if="HasPayload" v-mci-loading="loading" class="box-card">
        <el-alert v-if="EditNotice" class="service-edit-notice" :title="EditNotice" type="warning" :closable="false" show-icon />
        <div v-if="Editing" class="service-edit-toolbar">
            <span>{{ uploadController ? "正在上传设备照片…" : "修改完成后，点击「保存服务明细」。" }}</span>
            <el-button size="small" :disabled="saving || !dirty && !uploadController" @click="LoadFormData">取消修改</el-button>
            <el-button size="small" type="primary" :loading="saving" :disabled="!dirty || Boolean(uploadController)" @click="SaveDetails">
                保存服务明细
            </el-button>
        </div>
        <input ref="photoInput" type="file" accept="image/*" hidden @change="UploadSelectedPhoto" />
        <el-empty v-if="!loading && GetformData.length === 0" description="暂无符合条件的服务记录" :image-size="72" />
        <div v-for="(item, index) in GetformData" :key="item.Id || index" class="table-container">
            <table class="service-table" border="1" cellspacing="0">
                <thead>
                    <tr>
                        <th>服务时间</th>
                        <th>服务项目</th>
                        <th>服务内容</th>
                        <th>服务人员</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-if="Editing" class="service-edit-row">
                        <td>
                            <el-date-picker :model-value="item.FinishTime" type="datetime" value-format="YYYY-MM-DD HH:mm:ss"
                                :clearable="false" :disabled="saving" :aria-label="`第 ${index + 1} 条服务时间`"
                                @update:model-value="SetDetail(item, 'FinishTime', $event)" />
                        </td>
                        <td>
                            <el-input :model-value="item.Leixing" maxlength="100" :disabled="saving" :aria-label="`第 ${index + 1} 条服务项目`"
                                @update:model-value="SetDetail(item, 'Leixing', $event)" />
                        </td>
                        <td>
                            <el-input :model-value="item.Neirong" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" maxlength="5000"
                                :disabled="saving" :aria-label="`第 ${index + 1} 条服务内容`" @update:model-value="SetDetail(item, 'Neirong', $event)" />
                        </td>
                        <td>
                            <el-input :model-value="item.ShouhouRY" maxlength="100" :disabled="saving" :aria-label="`第 ${index + 1} 条服务人员`"
                                @update:model-value="SetDetail(item, 'ShouhouRY', $event)" />
                        </td>
                    </tr>
                    <tr v-else>
                        <td>{{ item.FinishTime || "-" }}</td>
                        <td>{{ item.Leixing || "-" }}</td>
                        <td>{{ item.Neirong || "-" }}</td>
                        <td>{{ item.ShouhouRY || "-" }}</td>
                    </tr>
                    <tr v-if="Editing ? item.ShouhouSPArr.length : HasDeviceImages(item)">
                        <td colspan="4">
                            <div v-for="(device, deviceIndex) in item.ShouhouSPArr" :key="device.Id || deviceIndex" :class="{ 'service-edit-device': Editing }">
                                <div v-if="Editing" class="service-edit-device__header">
                                    <label>
                                        设备 {{ deviceIndex + 1 }} 安装位置
                                        <el-input :model-value="device.AnzhuangWZ" maxlength="255" :disabled="saving"
                                            @update:model-value="SetDetail(device, 'AnzhuangWZ', $event)" />
                                    </label>
                                    <el-button size="small" :disabled="saving || Boolean(uploadController) || !device.Id || device.JieguoTP.length >= 9"
                                        @click="ChoosePhoto(device)">补传照片</el-button>
                                </div>
                                <div class="shouhou-img-container">
                                    <div v-for="(photo, photoIndex) in device.JieguoTP" :key="photo.Id || photo.SourcePath || photoIndex" class="service-image">
                                        <el-image v-if="photo.Path" class="service-image__preview" fit="contain" :src="photo.Path"
                                            :preview-src-list="device.JieguoTPArr" :initial-index="device.JieguoTPArr.indexOf(photo.Path)" preview-teleported>
                                            <template #error>
                                                <div class="service-image__error">图片加载失败</div>
                                            </template>
                                        </el-image>
                                        <div v-else-if="photo.Loading" class="service-image__loading">图片加载中</div>
                                        <div v-else class="service-image__error">图片暂无法预览</div>
                                        <div v-if="!Editing && photo.Path" class="service-image__location">{{ device.AnzhuangWZ || "未填写安装位置" }}</div>
                                        <div v-if="Editing" class="service-image__actions">
                                            <el-button size="small" link type="primary" :disabled="saving || Boolean(uploadController) || !device.Id"
                                                @click="ChoosePhoto(device, photo)">替换</el-button>
                                            <el-button size="small" link type="danger" :disabled="saving || Boolean(uploadController)"
                                                @click="RemovePhoto(device, photo)">移除</el-button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
    </el-card>
</template>

<script>
import { getUploadErrorMessage } from "@/utils/upload-error.js";
import { getUploadPreviewUrl, normalizeUploadResponseItem, resolveUploadLimit } from "@/utils/upload-response.js";

const ARCHIVE_API = "/apiengine/service_record_manage";

function photoSourcePath(photo) {
    return String(typeof photo === "string" ? photo : photo?.Path || photo?.FilePathName || photo?.FilePath || photo?.FullPath || "").trim();
}

function archiveVersion(value) {
    return String(value || "").replace("T", " ").slice(0, 19);
}

function buildSnapshotUpdates(services) {
    return services.map((service) => ({
        Id: service.Id || "",
        FinishTime: service.FinishTime || "",
        Leixing: service.Leixing || "",
        Neirong: service.Neirong || "",
        ShouhouRY: service.ShouhouRY || "",
        ShouhouSPArr: service.ShouhouSPArr.map((device) => ({
            Id: device.Id || "",
            AnzhuangWZ: device.AnzhuangWZ || "",
            JieguoTP: device.JieguoTP.map((photo) => ({
                Id: photo.Id || photo.id || "",
                Path: photo.SourcePath,
                Name: photo.Name || photo.FileName || "",
                Size: photo.Size || 0,
                CreateTime: photo.CreateTime || "",
                State: photo.State ?? 1,
                ContentType: photo.ContentType || photo.Type || ""
            }))
        }))
    }));
}

export default {
    props: {
        DataAppend: {
            type: Object,
            default: () => ({})
        },
        FormDiyTableModel: { type: Object, default: () => ({}) },
        FormMode: { type: String, default: "" },
        LoadMode: { type: String, default: "" },
        TableRowId: { type: String, default: "" },
        FieldReadonly: { type: Boolean, default: false },
        ParentV8: { type: Object, default: () => ({}) }
    },
    emits: ["FormSet"],
    data() {
        return {
            formData: [],
            loading: false,
            loadVersion: 0,
            editContext: null,
            editNotice: "",
            dirty: false,
            saving: false,
            disposed: false,
            reloadRequiredFor: "",
            pendingPhoto: null,
            uploadController: null
        };
    },
    computed: {
        SnapshotSource() {
            return this.FormDiyTableModel.FuwuJLBSJ ?? this.DataAppend?.formData;
        },
        HasPayload() {
            const value = this.SnapshotSource;
            return value !== undefined && value !== null && value !== "";
        },
        GetformData() {
            return this.formData;
        },
        WantsEdit() {
            return this.FormMode === "Edit" && this.LoadMode !== "Design" && !this.FieldReadonly && Boolean(this.TableRowId);
        },
        Editing() {
            return this.WantsEdit && Boolean(this.editContext) && this.reloadRequiredFor !== this.TableRowId;
        },
        EditNotice() {
            if (!this.WantsEdit) return "";
            if (this.reloadRequiredFor === this.TableRowId) return "请重新打开表单，读取已保存的服务明细。";
            return this.editNotice;
        },
        LoadContext() {
            return [this.TableRowId, this.WantsEdit, this.SnapshotSource, this.FormDiyTableModel.UpdateTime];
        }
    },
    watch: {
        LoadContext: {
            immediate: true,
            handler(context, previous) {
                if (this.dirty && !this.saving && previous?.[0] === context[0] && previous[1] && context[1] && previous[2] !== context[2]) {
                    this.DiyCommon.Tips("服务记录已重新生成，未保存的明细修改已取消。", false);
                }
                this.LoadFormData();
            }
        }
    },
    beforeUnmount() {
        this.disposed = true;
        this.loadVersion++;
        this.uploadController?.abort();
    },
    methods: {
        NormalizeArray(value) {
            if (value === undefined || value === null || value === "") return [];
            if (Array.isArray(value)) return value;
            if (typeof value === "string") {
                try {
                    return this.NormalizeArray(JSON.parse(value));
                } catch (error) {
                    console.warn("服务记录数据不是有效 JSON，已按空数据处理。", error);
                    return [];
                }
            }
            if (typeof value === "object") return [value];
            return [];
        },
        LoadFormData() {
            const currentVersion = ++this.loadVersion;
            const source = this.NormalizeArray(this.SnapshotSource);
            const recordId = this.TableRowId;
            this.uploadController?.abort();
            this.uploadController = null;
            this.pendingPhoto = null;
            this.editContext = null;
            this.editNotice = "";
            this.dirty = false;
            this.loading = true;

            const rows = source.map((row) => {
                const service = row && typeof row === "object" ? { ...row } : {};
                service.ShouhouSPArr = this.NormalizeArray(service.ShouhouSPArr).map((device) => {
                    const normalizedDevice = device && typeof device === "object" ? { ...device } : {};
                    normalizedDevice.JieguoTP = this.NormalizeArray(normalizedDevice.JieguoTP).map((photo) => {
                        const normalizedPhoto = typeof photo === "string" ? { Path: photo } : { ...(photo || {}) };
                        normalizedPhoto.SourcePath = photoSourcePath(photo);
                        normalizedPhoto.Path = "";
                        normalizedPhoto.Loading = Boolean(normalizedPhoto.SourcePath);
                        return normalizedPhoto;
                    }).filter((photo) => photo.SourcePath);
                    normalizedDevice.JieguoTPArr = [];
                    return normalizedDevice;
                });
                return service;
            });

            if (currentVersion !== this.loadVersion) return;
            // 文字记录是快照的主体，不能被任意一张私有图片的网络请求阻塞。
            this.formData = rows;
            this.loading = false;
            const hasArchivePhotos = rows.some((service) => service.ShouhouSPArr.some((device) =>
                device.JieguoTP.some((photo) => this.IsArchivePhoto(photo.SourcePath, recordId, device.Id))));
            const mayEdit = this.WantsEdit && rows.length > 0 && this.reloadRequiredFor !== recordId;
            const capabilities = mayEdit || hasArchivePhotos ? this.GetArchiveCapabilities(recordId) : Promise.resolve(null);
            if (mayEdit) this.LoadEditContext(recordId, currentVersion, capabilities);
            this.ResolveRowsImages(this.formData, currentVersion, recordId, capabilities).catch((error) => {
                console.warn("服务记录图片批量加载失败。", error);
            });
        },
        async ResolveRowsImages(rows, currentVersion, recordId, capabilities) {
            await Promise.all(
                rows.map((service) =>
                    Promise.all(
                        service.ShouhouSPArr.map(async (device) => {
                            const privateFileContext = this.ResolvePrivateFileContext(device);
                            const photos = device.JieguoTP.slice();
                            await Promise.all(
                                photos.map(async (photo) => {
                                    const isArchivePhoto = this.IsArchivePhoto(photo.SourcePath, recordId, device.Id);
                                    const path = isArchivePhoto
                                        ? (await capabilities)?.PhotoUrls?.[photo.SourcePath] || ""
                                        : await this.GetServerPath(photo.SourcePath, privateFileContext);
                                    if (currentVersion !== this.loadVersion) return;
                                    photo.Path = path;
                                    photo.Loading = false;
                                    this.UpdatePhotoPreviews(device);
                                })
                            );
                        })
                    )
                )
            );
        },
        IsArchivePhoto(path, recordId, deviceId) {
            const folder = `service-record/${recordId}/${deviceId}/`.toLowerCase();
            const storagePath = path.toLowerCase();
            return Boolean(recordId && deviceId && /^\/?xjy\//.test(storagePath) &&
                storagePath.replace(/^\/?xjy\/(?:img\/)?(?:xjy\/)?/, "").startsWith(folder));
        },
        async GetArchiveCapabilities(recordId) {
            try {
                const result = await this.RequestArchive({ Action: "Capabilities", Id: recordId });
                if (Number(result?.Code) === 1) return result.Data;
            } catch {
                return null;
            }
            return null;
        },
        RequestArchive(data) {
            return this.DiyCommon.PostAsync({
                url: ARCHIVE_API,
                data,
                dataType: "json",
                timeout: 30000,
                suppressErrorNotification: true
            });
        },
        async ReadSavedRow(recordId) {
            const result = await this.ParentV8?.FormEngine?.GetFormData("diy_ServiceRecord", {
                Id: recordId,
                _SelectFields: ["Id", "UpdateTime", "KaishiSJ", "JieshuSJ", "FuwuJLBSJ"]
            });
            if (Number(result?.Code) !== 1 || result.Data?.Id !== recordId) {
                throw new Error("无法读取已保存的服务明细，请重新打开表单。");
            }
            return result.Data;
        },
        async LoadEditContext(recordId, currentVersion, capabilities) {
            try {
                const access = await capabilities;
                if (currentVersion !== this.loadVersion) return;
                if (!access?.CanEdit) throw new Error(access?.Reason || "无法确认服务明细编辑权限，请重新打开表单。");
                const saved = await this.ReadSavedRow(recordId);
                if (currentVersion !== this.loadVersion) return;
                if (archiveVersion(saved.UpdateTime) !== archiveVersion(access.UpdateTime) ||
                    archiveVersion(saved.UpdateTime) !== archiveVersion(this.FormDiyTableModel.UpdateTime)) {
                    throw new Error("服务档案已更新，请重新打开表单后修改。");
                }
                if (JSON.stringify(this.NormalizeArray(saved.FuwuJLBSJ)) !== JSON.stringify(this.NormalizeArray(this.SnapshotSource))) {
                    throw new Error("请先保存生成结果，再修改服务明细。");
                }
                this.editContext = { ...saved, ExpectedUpdateTime: access.UpdateTime || "" };
            } catch (error) {
                if (currentVersion === this.loadVersion) this.editNotice = error.message;
            }
        },
        SetDetail(row, field, value) {
            if (!this.Editing || this.saving || row[field] === value) return;
            row[field] = value;
            this.dirty = true;
        },
        UpdatePhotoPreviews(device) {
            device.JieguoTPArr = device.JieguoTP.map((photo) => photo.Path).filter(Boolean);
        },
        ChoosePhoto(device, photo) {
            if (!this.Editing || this.saving || this.uploadController || !device.Id) return;
            this.pendingPhoto = { device, photo, version: this.loadVersion };
            this.$refs.photoInput.click();
        },
        RemovePhoto(device, photo) {
            if (!this.Editing || this.saving || this.uploadController) return;
            device.JieguoTP = device.JieguoTP.filter((item) => item !== photo);
            this.UpdatePhotoPreviews(device);
            this.dirty = true;
        },
        async UploadSelectedPhoto(event) {
            const file = event.target.files?.[0];
            event.target.value = "";
            const target = this.pendingPhoto;
            this.pendingPhoto = null;
            if (!file || !target || target.version !== this.loadVersion || !this.Editing || this.saving || this.uploadController) return;
            const { device, photo } = target;
            if (!photo && device.JieguoTP.length >= 9) return;
            if (!file.type.startsWith("image/")) {
                this.DiyCommon.Tips("请选择图片文件。", false);
                return;
            }
            const recordId = this.TableRowId;
            const controller = new AbortController();
            this.uploadController = controller;
            try {
                const data = new FormData();
                data.append("file", file);
                data.append("Path", `xjy/service-record/${recordId}/${device.Id}`);
                data.append("Limit", "true");
                data.append("Preview", "true");
                const response = await this.DiyCommon.PostAsync({
                    url: this.DiyApi.Upload(),
                    data,
                    signal: controller.signal,
                    timeout: 120000,
                    suppressErrorNotification: true
                });
                if (target.version !== this.loadVersion) return;
                const uploaded = normalizeUploadResponseItem(response?.Data);
                if (Number(response?.Code) !== 1 || !uploaded) throw new Error(response?.Msg || "照片上传失败。");
                const sourcePath = photoSourcePath(uploaded);
                if (!resolveUploadLimit(uploaded, true) || !this.IsArchivePhoto(sourcePath, recordId, device.Id)) {
                    throw new Error("上传返回的照片没有绑定到当前档案设备。");
                }
                const next = { ...uploaded, Path: getUploadPreviewUrl(uploaded), SourcePath: sourcePath, Loading: false };
                if (photo) {
                    const index = device.JieguoTP.indexOf(photo);
                    if (index < 0) return;
                    device.JieguoTP.splice(index, 1, next);
                } else {
                    device.JieguoTP.push(next);
                }
                this.UpdatePhotoPreviews(device);
                this.dirty = true;
            } catch (error) {
                if (target.version === this.loadVersion) {
                    const message = error.response || error.request ? getUploadErrorMessage(error, file) : error.message;
                    this.DiyCommon.Tips(message || "照片上传失败。", false, undefined, { plainText: true });
                }
            } finally {
                if (this.uploadController === controller) this.uploadController = null;
            }
        },
        flushPendingSync() {
            if (this.uploadController) throw new Error("请等待设备照片上传完成。");
            if (this.saving) throw new Error("正在保存服务明细，请稍候。");
            if (this.reloadRequiredFor && this.reloadRequiredFor === this.TableRowId) throw new Error(this.EditNotice || "请重新打开表单后保存。");
            if (this.dirty) throw new Error("请先保存服务明细或取消修改。");
            return true;
        },
        IsCurrentForm(id, form) {
            return !this.disposed && this.TableRowId === id && this.FormDiyTableModel === form;
        },
        async SaveDetails() {
            if (!this.Editing || !this.dirty || this.saving || this.uploadController) return;
            const { Id, ExpectedUpdateTime, KaishiSJ, JieshuSJ } = this.editContext;
            const version = this.loadVersion;
            const form = this.FormDiyTableModel;
            const source = this.SnapshotSource;
            const snapshots = buildSnapshotUpdates(this.formData);
            let responded = false;
            let saved = false;
            this.saving = true;
            try {
                const result = await this.RequestArchive({
                    Action: "Update",
                    Id,
                    ExpectedUpdateTime,
                    KaishiSJ: String(KaishiSJ || "").slice(0, 10),
                    JieshuSJ: String(JieshuSJ || "").slice(0, 10),
                    Snapshots: snapshots
                });
                responded = true;
                if (Number(result?.Code) !== 1) throw new Error(result?.Msg || "服务明细保存失败。");
                saved = true;
                if (!this.IsCurrentForm(Id, form)) return;
                const row = await this.ReadSavedRow(Id);
                if (!this.IsCurrentForm(Id, form)) return;
                if (this.SnapshotSource !== source) throw new Error("服务明细已保存，请重新打开表单获取最新数据。");
                const unchanged = row.FuwuJLBSJ === source && row.UpdateTime === form.UpdateTime;
                this.dirty = false;
                this.$emit("FormSet", "FuwuJLBSJ", row.FuwuJLBSJ);
                this.$emit("FormSet", "UpdateTime", row.UpdateTime);
                if (unchanged) this.LoadFormData();
                this.DiyCommon.Tips("服务明细已保存。", true);
            } catch (error) {
                if (!this.IsCurrentForm(Id, form)) return;
                if (saved || !responded) {
                    this.reloadRequiredFor = Id;
                    this.DiyCommon.Tips(saved ? "服务明细已保存，请重新打开表单获取最新数据。" : "暂时无法确认明细保存结果，请重新打开表单。", false);
                } else if (version === this.loadVersion) {
                    this.DiyCommon.Tips(error.message, false, undefined, { plainText: true });
                }
            } finally {
                this.saving = false;
            }
        },
        HasDeviceImages(service) {
            return this.NormalizeArray(service?.ShouhouSPArr).some((device) => this.NormalizeArray(device?.JieguoTP).length > 0);
        },
        async GetServerPath(url, privateFileContext) {
            if (!url) return "";
            try {
                return await this.GetPrivateFileUrl(url, privateFileContext);
            } catch (error) {
                console.warn("服务记录图片地址获取失败。", error);
                return "";
            }
        },
        ResolvePrivateFileContext(record) {
            const row = record && typeof record === "object" ? record : {};
            const v8 = this.DataAppend?.V8 || {};
            const v8TableName = String(v8.TableName || "");
            const isTaskDeviceContext = v8TableName.toLowerCase() === "diy_shouhousp";
            const recordContext = row._PrivateFileContext?.JieguoTP || row.PrivateFileContext?.JieguoTP || row._PrivateFileContext || row.PrivateFileContext || {};
            return {
                FormEngineKey: String(recordContext.FormEngineKey || (isTaskDeviceContext ? v8TableName : "diy_shouhousp")),
                FormDataId: String(recordContext.FormDataId || row.Id || ""),
                FieldId: String(recordContext.FieldId || (isTaskDeviceContext ? v8.Field?.JieguoTP?.Id : "") || ""),
                SysMenuId: String(recordContext.SysMenuId || (isTaskDeviceContext ? v8.SysMenuId : "") || "")
            };
        },
        GetPrivateFileUrl(url, privateFileContext) {
            return new Promise((resolve) => {
                const context = privateFileContext || {};
                if (!url || !context.FormEngineKey || !context.FormDataId || !context.FieldId || !context.SysMenuId) {
                    console.warn("服务记录图片缺少受信任的表、记录、字段或菜单上下文，已拒绝签发私有地址。", {
                        FormEngineKey: context.FormEngineKey || "",
                        FormDataId: context.FormDataId || "",
                        FieldId: context.FieldId || "",
                        SysMenuId: context.SysMenuId || ""
                    });
                    resolve("");
                    return;
                }
                let settled = false;
                const finish = (path) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timeoutId);
                    resolve(path || "");
                };
                // DiyCommon.Post 是回调接口；网络异常或回调丢失时必须主动收口，避免图片任务永久悬挂。
                const timeoutId = setTimeout(() => finish(""), 10000);
                try {
                    this.DiyCommon.Post(
                        "/apiengine/platform-private-file-url",
                        {
                            FilePathName: url,
                            ResourceKind: "FormField",
                            FormEngineKey: context.FormEngineKey,
                            FormDataId: context.FormDataId,
                            FieldId: context.FieldId,
                            SysMenuId: context.SysMenuId
                        },
                        (result) => {
                            finish(this.DiyCommon.Result(result) ? result.Data : "");
                        },
                        () => finish("")
                    );
                } catch (error) {
                    console.warn("服务记录私有图片请求发起失败。", error);
                    finish("");
                }
            });
        }
    }
};
</script>

<style lang="scss" scoped>
.service-edit-notice,
.service-edit-toolbar {
    margin-bottom: 16px;
}

.service-edit-toolbar,
.service-edit-device__header,
.service-image__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}

.service-edit-toolbar {
    justify-content: flex-end;
}

.service-edit-toolbar > span {
    margin-inline-end: auto;
    color: var(--el-text-color-secondary);
}

.service-edit-row :deep(.el-date-editor) {
    width: 100%;
    min-width: 158px;
}

.service-edit-device {
    padding: 10px;
    text-align: start;
}

.service-edit-device + .service-edit-device {
    border-top: 1px solid var(--el-border-color-lighter);
}

.service-edit-device__header label {
    display: flex;
    align-items: center;
    gap: 8px;
}

.service-edit-device__header :deep(.el-input) {
    width: min(250px, 42vw);
}

.service-image__actions {
    justify-content: center;
}

.table-container {
    margin-bottom: 30px;
}

.table-container:last-child {
    margin-bottom: 0;
}

.service-table {
    width: 100%;
    border-collapse: collapse;
}

thead tr th,
tbody tr td {
    padding: 6px;
    text-align: center;
}

tbody tr td {
    height: 34px;
}

.shouhou-img-container {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-start;
    align-items: flex-start;
}

.service-image {
    margin: 15px;
}

.service-image__preview,
.service-image__error,
.service-image__loading {
    width: 150px;
    height: 150px;
}

.service-image__error,
.service-image__loading {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--el-text-color-secondary);
    background: var(--el-fill-color-light);
}

.service-image__location {
    max-width: 150px;
    margin-top: 6px;
    word-break: break-all;
}
</style>
