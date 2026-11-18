<template>
    <div v-if="kind" class="enterprise-directory-entry" data-mci-ui-root="enterprise-directory">
        <el-button size="small" plain :aria-label="kind === 'Tenant' ? '统一目录纳管' : '企业统一管理'" :title="kind === 'Tenant' ? '统一目录纳管' : '企业统一管理'" @click="open">
            <el-icon><Connection /></el-icon><span>{{ kind === 'Tenant' ? '统一目录纳管' : '企业统一管理' }}</span>
        </el-button>
        <el-dialog v-model="visible" :title="`${kindTitles[kind]} · 企业统一管理`" width="94%"
            :fullscreen="phone" append-to-body destroy-on-close class="enterprise-directory-dialog">
            <section class="enterprise-directory-workspace" v-mci-loading:form="busy">
                <el-skeleton v-if="initializing" :rows="6" animated />
                <el-result v-else-if="!bootstrap" icon="error" title="目录加载未完成" :sub-title="error || '请检查服务连接后重试。'">
                    <template #extra><el-button type="primary" @click="open">重新加载</el-button></template>
                </el-result>
                <el-result v-else-if="!bootstrap?.Actor?.IsMaster" icon="info" title="当前为子系统"
                    sub-title="受管人员、组织和岗位由主租户维护。本系统原有业务数据和访问权限继续按本系统规则执行。" />
                <el-result v-else-if="!bootstrap?.Actor?.Administrator" icon="warning" title="需要主租户目录管理权限"
                    sub-title="请使用已获授权的主租户管理员办理。" />
                <template v-else-if="bootstrap">
                    <el-alert v-if="!bootstrap.Actor.Installed" type="warning" :closable="false" show-icon
                        title="企业目录资源尚未安装，请先更新系统账号与 SaaS 引擎责任应用。" />
                    <template v-else>
                        <div class="enterprise-directory-toolbar">
                            <el-radio-group v-model="section" @change="loadSection">
                                <el-radio-button label="directory">统一目录</el-radio-button>
                                <el-radio-button label="adoption">系统纳管</el-radio-button>
                                <el-radio-button label="members">系统成员</el-radio-button>
                                <el-radio-button label="jobs">岗位授权</el-radio-button>
                                <el-radio-button label="changes">同步与恢复</el-radio-button>
                            </el-radio-group>
                            <el-button :disabled="busy" @click="refresh"><el-icon><Refresh /></el-icon>刷新</el-button>
                        </div>
                        <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" class="enterprise-directory-message" />
                        <div v-if="section !== 'adoption'" class="enterprise-directory-filters">
                            <el-form inline>
                                <el-form-item label="所属系统">
                                    <el-select v-model="target" aria-label="所属系统" filterable @change="loadSection">
                                        <el-option v-if="section === 'directory' && selectedKind !== 'Role'" :value="owner" label="企业统一目录" />
                                        <el-option v-for="system in managedSystems" :key="system.OsClient"
                                            :label="system.OsClient" :value="system.OsClient" />
                                    </el-select>
                                </el-form-item>
                                <el-form-item v-if="section === 'directory'" label="目录类型">
                                    <el-select v-model="selectedKind" aria-label="目录类型" @change="kindChanged">
                                        <el-option v-for="(title, objectKind) in objectTitles" :key="objectKind" :value="objectKind" :label="title" />
                                    </el-select>
                                </el-form-item>
                            </el-form>
                            <el-button v-if="section === 'changes' && target" type="primary" :disabled="busy"
                                @click="reconcile"><el-icon><Refresh /></el-icon>核对并同步</el-button>
                            <el-button v-if="section === 'changes'" :disabled="busy" @click="resumeWorker">
                                <el-icon><VideoPlay /></el-icon>恢复自动同步
                            </el-button>
                        </div>
                        <template v-if="section === 'directory'">
                            <div class="enterprise-directory-footer">
                                <span>{{ !target ? '请选择已经纳管的系统。主租户角色继续在原角色菜单维护。' : target === owner ? '统一维护企业资料，按系统成员关系分发。' : '正在管理所选系统的目录与权限。' }}</span>
                                <el-button v-if="target === owner || selectedKind === 'Role'" type="primary" :disabled="!target" @click="createSource">新增{{ objectTitles[selectedKind] }}</el-button>
                            </div>
                            <el-table :data="rows" row-key="Id" height="440" empty-text="当前范围暂无目录记录">
                                <el-table-column prop="Name" label="名称" min-width="170">
                                    <template #default="{ row }">
                                        <strong>{{ row.Name || row.JobName || row.Account }}</strong>
                                        <div class="enterprise-directory-secondary">{{ row.Account || row.Code || '' }}</div>
                                    </template>
                                </el-table-column>
                                <el-table-column v-if="selectedKind === 'User'" prop="DeptName" label="组织" min-width="150" />
                                <el-table-column v-if="selectedKind === 'User'" prop="Phone" label="联系电话" width="160" />
                                <el-table-column v-if="selectedKind === 'User'" label="账号状态" width="110">
                                    <template #default="{ row }"><el-tag :type="Number(row.State) === 1 ? 'success' : 'info'">{{ Number(row.State) === 1 ? '启用' : '停用' }}</el-tag></template>
                                </el-table-column>
                                <el-table-column v-if="selectedKind === 'Role'" label="角色归属" min-width="130">
                                    <template #default>{{ target }}</template>
                                </el-table-column>
                                <el-table-column label="操作" width="180">
                                    <template #default="{ row }">
                                        <el-button link type="primary" :disabled="protectedRecord(row)" @click="edit(row)">修改</el-button>
                                        <el-button v-if="selectedKind === 'Role' && target !== owner" link type="danger"
                                            :disabled="protectedRecord(row)" @click="retireRole(row)">退役</el-button>
                                        <el-button v-if="selectedKind === 'User' && target === owner" link type="primary"
                                            :disabled="protectedRecord(row)" @click="setPassword(row)">设置统一密码</el-button>
                                    </template>
                                </el-table-column>
                            </el-table>
                            <div class="enterprise-directory-pagination">
                                <span>第 {{ page }} 页 · 本页 {{ rows.length }} 条</span>
                                <el-button :disabled="page <= 1 || busy" @click="changePage(-1)">上一页</el-button>
                                <el-button :disabled="rows.length < 100 || busy" @click="changePage(1)">下一页</el-button>
                            </div>
                        </template>
                        <template v-else-if="section === 'adoption'">
                            <el-alert type="info" :closable="false" show-icon
                                title="只接入明确选择的系统。预检与身份核对完成前，不修改子系统人员、组织或权限。" />
                            <el-table :data="systems" row-key="OsClient" height="390" @selection-change="selection = $event">
                                <el-table-column type="selection" width="46" :selectable="system => !['Managed', 'Detaching'].includes(policy(system.OsClient)?.Mode)" />
                                <el-table-column prop="OsClient" label="系统" min-width="170" />
                                <el-table-column label="管理方式" width="150">
                                    <template #default="{ row }"><el-tag :type="policy(row.OsClient)?.Mode === 'Managed' ? 'success' : 'info'">{{ modeLabels[policy(row.OsClient)?.Mode || 'Independent'] }}</el-tag></template>
                                </el-table-column>
                                <el-table-column label="最近同步" min-width="160">
                                    <template #default="{ row }">{{ policy(row.OsClient)?.LastSyncTime || '尚未同步' }}</template>
                                </el-table-column>
                                <el-table-column label="处理" width="250">
                                    <template #default="{ row }">
                                        <el-button link type="primary" @click="inspect(row.OsClient)">存量预检</el-button>
                                        <el-button v-if="latestPlan(row.OsClient)" link type="primary" @click="review(latestPlan(row.OsClient))">继续接入</el-button>
                                        <el-button v-if="['Managed','Detaching'].includes(policy(row.OsClient)?.Mode)" link type="danger" @click="detach(row.OsClient)">{{ policy(row.OsClient)?.Mode === 'Detaching' ? '继续退出' : '退出纳管' }}</el-button>
                                        <el-button v-if="policy(row.OsClient)?.Mode === 'Detaching'" link type="primary" @click="abortDetach(row.OsClient)">恢复纳管</el-button>
                                    </template>
                                </el-table-column>
                            </el-table>
                            <div class="enterprise-directory-footer">
                                <span>已选择 {{ selection.length }} 套系统，其他系统保持原管理方式。</span>
                                <el-button type="primary" :disabled="busy || !selection.length" @click="inspectSelected">预检所选系统</el-button>
                            </div>
                        </template>
                        <template v-else-if="section === 'members'">
                            <div class="enterprise-directory-footer"><span>从企业人员中添加成员，不重复录入人员资料。</span><el-button type="primary" :disabled="!target" @click="addMember">添加企业成员</el-button></div>
                            <el-table :data="rows" row-key="Id" height="440" empty-text="请选择已经纳管的系统">
                                <el-table-column label="企业人员" min-width="170">
                                    <template #default="{ row }">{{ personName(row.SourceUserId) }}</template>
                                </el-table-column>
                                <el-table-column label="访问资格" width="110">
                                    <template #default="{ row }"><el-tag :type="Number(row.Enabled) === 1 ? 'success' : 'info'">{{ Number(row.Enabled) === 1 ? '允许' : '停用' }}</el-tag></template>
                                </el-table-column>
                                <el-table-column prop="AuthorizationSource" label="授权来源" min-width="150" />
                                <el-table-column label="操作" width="250">
                                    <template #default="{ row }"><el-button link type="primary" @click="editMember(row)">角色与有效期</el-button><el-button link type="primary" @click="prepareIndependentCredential(row)">准备独立登录</el-button></template>
                                </el-table-column>
                            </el-table>
                        </template>
                        <template v-else-if="section === 'jobs'">
                            <div class="enterprise-directory-footer">
                                <span>岗位授权与明确授予的角色分别保留，调岗时自动回收由岗位产生的授权。</span>
                                <el-button type="primary" :disabled="!target" @click="editJobGrant()">配置岗位授权</el-button>
                            </div>
                            <el-table :data="rows" row-key="Id" height="390" empty-text="尚未配置岗位授权">
                                <el-table-column label="岗位" min-width="170"><template #default="{ row }">{{ jobName(row.SourceJobId) }}</template></el-table-column>
                                <el-table-column label="启用" width="100"><template #default="{ row }">{{ Number(row.Enabled) === 1 ? '是' : '否' }}</template></el-table-column>
                                <el-table-column label="操作" width="140"><template #default="{ row }"><el-button link type="primary" @click="editJobGrant(row)">修改授权</el-button></template></el-table-column>
                            </el-table>
                        </template>
                        <template v-else-if="section === 'changes'">
                            <el-table :data="rows" row-key="Id" height="440" empty-text="暂无同步任务">
                                <el-table-column prop="TargetOsClient" label="系统" width="130" />
                                <el-table-column label="目录" width="110"><template #default="{ row }">{{ objectTitles[row.Kind] || row.Kind }}</template></el-table-column>
                                <el-table-column label="状态" width="120"><template #default="{ row }"><el-tag :type="row.Status === 'Succeeded' ? 'success' : ['Failed','Conflict'].includes(row.Status) ? 'danger' : 'warning'">{{ changeLabels[row.Status] || row.Status }}</el-tag></template></el-table-column>
                                <el-table-column prop="AttemptCount" label="尝试" width="80" />
                                <el-table-column prop="LastError" label="处理说明" min-width="250" show-overflow-tooltip />
                                <el-table-column label="操作" width="130"><template #default="{ row }"><el-button v-if="['Failed','Conflict'].includes(row.Status)" link type="primary" @click="resolveConflict(row)">核对后重试</el-button></template></el-table-column>
                            </el-table>
                        </template>
                    </template>
                </template>
            </section>
        </el-dialog>
        <el-dialog v-model="reviewVisible" title="核对存量身份与组织" width="92%" append-to-body destroy-on-close>
            <el-alert type="warning" :closable="false" show-icon title="同名只作为候选提示。请核实每条对应关系，或明确导入、保留本地；受保护管理员保持本地。" />
            <el-table :data="resolutionRows" height="430" row-key="TargetId">
                <el-table-column label="类型" width="95"><template #default="{ row }">{{ objectTitles[row.Kind] }}</template></el-table-column>
                <el-table-column prop="Label" label="原系统记录" min-width="160" />
                <el-table-column label="处置" width="165">
                    <template #default="{ row }">
                        <el-select v-model="row.Disposition" :disabled="row.Protected" aria-label="身份处置">
                            <el-option label="绑定已核实的企业记录" value="Bind" />
                            <el-option label="导入企业统一目录" value="Import" />
                            <el-option label="明确保留本地" value="KeepLocal" />
                        </el-select>
                    </template>
                </el-table-column>
                <el-table-column label="企业记录 / 新企业账号" min-width="240">
                    <template #default="{ row }">
                        <el-select v-if="row.Disposition === 'Bind'" v-model="row.SourceId" filterable aria-label="绑定企业记录">
                            <el-option v-for="option in sourceOptions(row.Kind, row.CandidateSourceIds)" :key="option.Id" :value="option.Id" :label="option.Label" />
                        </el-select>
                        <el-input v-else-if="row.Disposition === 'Import' && row.Kind === 'User'" v-model="row.NewAccount" placeholder="账号冲突时填写新的企业账号" />
                        <span v-else class="enterprise-directory-secondary">{{ row.Protected ? '系统管理员保护' : row.Disposition === 'KeepLocal' ? '不向其他系统分发此记录' : '保留原 Id 与业务关联' }}</span>
                    </template>
                </el-table-column>
            </el-table>
            <template #footer>
                <span v-if="currentPlan">目标系统：{{ currentPlan.TargetOsClient }}</span>
                <el-button @click="reviewVisible = false">稍后继续</el-button>
                <el-button type="primary" :loading="busy" @click="prepare">保存核对并准备接入</el-button>
            </template>
        </el-dialog>
        <el-dialog v-model="editVisible" :title="editTitle" :width="selectedKind === 'Role' && editType === 'source' ? '90%' : '640px'" :fullscreen="phone" append-to-body destroy-on-close @closed="password = ''">
            <el-form label-position="top" :model="form">
                <template v-if="editType === 'source'">
                    <el-form-item label="名称"><el-input v-model="form.Name" /></el-form-item>
                    <el-form-item v-if="selectedKind === 'User' && !editing?.Id" label="企业账号"><el-input v-model="form.Account" autocomplete="off" /></el-form-item>
                    <el-tabs v-if="selectedKind === 'Role' && target !== owner" v-model="roleTab">
                        <el-tab-pane label="基础权限与组织" name="scope">
                            <el-form-item label="基础权限">
                                <el-checkbox-group v-model="form.BaseLimits">
                                    <el-checkbox v-for="(label, value) in {Add:'新增',Edit:'修改',Del:'删除',Special:'特殊操作',OnlyGet:'仅查询'}"
                                        :key="value" :label="value">{{ label }}</el-checkbox>
                                </el-checkbox-group>
                            </el-form-item>
                            <el-form-item label="组织范围">
                                <el-select v-model="form.DepartmentIds" multiple filterable clearable>
                                    <el-option v-for="department in roleCatalog.Departments" :key="department.Id"
                                        :value="department.Id" :label="department.Name" />
                                </el-select>
                            </el-form-item>
                            <el-form-item label="角色说明"><el-input v-model="form.Remark" type="textarea" /></el-form-item>
                        </el-tab-pane>
                        <el-tab-pane label="菜单与按钮" name="menu" :lazy="false">
                            <div class="enterprise-directory-role-tree">
                                <SysroleMenuPermissionRow v-for="node in roleTree" :key="node.Id" :row="node"
                                    :permission-labels="permissionLabels" @name-change="roleNameChanged"
                                    @permission-change="rolePermissionChanged" @toggle-permission="rolePermissionChanged" />
                            </div>
                        </el-tab-pane>
                        <el-tab-pane label="MCP配置" name="mcp" :lazy="false">
                            <el-form-item label="启用 AI 开发"><el-switch v-model="roleMcp.Enabled" /></el-form-item>
                            <el-form-item label="开发范围"><el-select v-model="roleMcp.Scope"><el-option label="按角色授权" value="Role" /><el-option label="本系统完整范围" value="Full" /></el-select></el-form-item>
                            <el-form-item label="允许写入"><el-switch v-model="roleMcp.CanWrite" :disabled="!roleMcp.Enabled" /></el-form-item>
                            <el-form-item label="允许删除"><el-switch v-model="roleMcp.CanDelete" :disabled="!roleMcp.Enabled" /></el-form-item>
                        </el-tab-pane>
                        <el-tab-pane label="表直连权限" name="table" :lazy="false">
                            <el-alert title="高级集成授权仍遵守目标系统的平台保护表基线。" type="warning" :closable="false" />
                            <div v-for="(grant, index) in roleTables" :key="index" class="enterprise-directory-table-grant">
                                <el-select-v2 v-model="grant.Id" :options="roleTableOptions" filterable aria-label="授权数据表" />
                                <el-checkbox-group v-model="grant.Permissions"><el-checkbox v-for="permission in ['Read','Add','Edit','Del']" :key="permission" :label="permission">{{ permissionLabels[permission] }}</el-checkbox></el-checkbox-group>
                                <el-button link type="danger" @click="roleTables.splice(index, 1)">移除</el-button>
                            </div>
                            <el-button @click="roleTables.push({Id:'',Permissions:['Read']})">添加数据表</el-button>
                        </el-tab-pane>
                    </el-tabs>
                    <template v-if="selectedKind === 'User'">
                        <el-form-item label="联系电话"><el-input v-model="form.Phone" /></el-form-item>
                        <el-form-item label="邮箱"><el-input v-model="form.Email" /></el-form-item>
                        <el-form-item label="组织"><el-select v-model="form.DeptId" clearable filterable><el-option v-for="item in roots.Department" :key="item.Id" :value="item.Id" :label="item.Name" /></el-select></el-form-item>
                        <el-form-item label="岗位"><el-select v-model="form.JobIds" multiple clearable filterable><el-option v-for="item in roots.Job" :key="item.Id" :value="item.Id" :label="item.JobName" /></el-select></el-form-item>
                        <el-form-item label="启用"><el-switch v-model="form.Enabled" /></el-form-item>
                    </template>
                    <el-form-item v-if="selectedKind === 'Department'" label="上级组织"><el-select v-model="form.ParentId" clearable filterable><el-option v-for="item in roots.Department.filter(value => value.Id !== editing?.Id)" :key="item.Id" :value="item.Id" :label="item.Name" /></el-select></el-form-item>
                </template>
                <template v-else-if="editType === 'password' || editType === 'independent'">
                    <el-alert type="info" :closable="false" title="使用现有系统帐号的可信改密接口。密码仅本次提交，不写入同步任务或日志。" />
                    <el-form-item :label="editType === 'independent' ? '退出后使用的新密码' : '统一登录新密码'"><el-input v-model="password" type="password" autocomplete="new-password" show-password /></el-form-item>
                </template>
                <template v-else-if="editType === 'member' || editType === 'grant' || editType === 'new-member'">
                    <el-form-item v-if="editType === 'new-member'" label="企业人员">
                        <el-select v-model="form.SourceUserId" filterable><el-option v-for="item in roots.User.filter(value => !protectedRecord(value))" :key="item.Id" :value="item.Id" :label="`${item.Name || item.Account} · ${item.Account}`" /></el-select>
                    </el-form-item>
                    <el-form-item v-if="editType === 'grant'" label="企业岗位">
                        <el-select v-model="form.SourceJobId" filterable><el-option v-for="item in roots.Job" :key="item.Id" :value="item.Id" :label="item.JobName" /></el-select>
                    </el-form-item>
                    <el-form-item label="本系统角色">
                        <el-select v-model="form.RoleIds" multiple filterable clearable>
                            <el-option v-for="role in roleCatalog.Roles.filter(value => Number(value.Level) < 9999)" :key="role.Id" :value="role.Id" :label="role.Name" />
                        </el-select>
                    </el-form-item>
                    <el-form-item label="启用"><el-switch v-model="form.Enabled" /></el-form-item>
                    <el-form-item v-if="editType === 'member'" label="有效期"><el-date-picker v-model="form.ExpiresTime" type="datetime" clearable placeholder="留空为长期有效" /></el-form-item>
                </template>
            </el-form>
            <template #footer><el-button @click="editVisible = false">取消</el-button><el-button type="primary" :loading="busy" @click="saveEdit">保存</el-button></template>
        </el-dialog>
    </div>
</template>

<script>
import { computed } from 'vue';
import { Connection, Refresh, VideoPlay } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { useDiyStore } from '@/pinia';
import { directoryKind, directoryHash, directoryIds, directoryResolutionRows,
    validateDirectoryResolutions, directoryModeLabels, directoryRoleTree, directoryMenuGrants } from '@/utils/enterprise-directory.js';
import SysroleMenuPermissionRow from './sysrole-menu-permission-row.vue';
import { setRoleMenuChecked, ensureRoleMenuPathReadable } from '../utils/sysrole-menu-permission.js';

export default {
    name: 'EnterpriseDirectoryPanel',
    components: { Connection, Refresh, VideoPlay, SysroleMenuPermissionRow },
    props: { tableName: { type: String, default: '' } },
    setup() {
        const store = useDiyStore();
        return { phone: computed(() => store.IsPhoneView) };
    },
    data() {
        return {
            visible: false, initializing: false, busy: false, error: '', bootstrap: null,
            section: 'directory', target: '', selectedKind: 'User', page: 1, rows: [], plans: [], selection: [],
            roots: { User: [], Department: [], Job: [] }, roleCatalog: { Roles: [], Menus: [], Limits: [] },
            currentPlan: null, resolutionRows: [], reviewVisible: false, editVisible: false, editTitle: '',
            editType: '', editing: null, form: {}, password: '', generation: 0, formRequestId: '',
            roleTab: 'menu', roleTree: [], roleParents: {}, roleTables: [], rolePermissionHash: '',
            roleMcp: { Enabled: false, Scope: 'Role', CanWrite: false, CanDelete: false },
            permissionLabels: { Read: '查看', Add: '新增', Edit: '修改', Del: '删除', Export: '导出', Import: '导入' },
            modeLabels: directoryModeLabels,
            kindTitles: { User: '系统帐号', Department: '组织机构', Job: '岗位管理', Role: '角色管理', Tenant: 'SaaS 引擎' },
            objectTitles: { User: '人员', Department: '组织', Job: '岗位', Role: '角色' },
            changeLabels: { Pending: '待同步', Running: '同步中', Succeeded: '已完成', Failed: '待恢复', Conflict: '待核对', Superseded: '已被新版本替代' }
        };
    },
    computed: {
        kind() { return directoryKind(this.tableName); },
        owner() { return this.bootstrap?.Actor?.Owner || ''; },
        systems() { return this.bootstrap?.Tenants || []; },
        managedSystems() { return this.systems.filter(system => this.policy(system.OsClient)?.Mode === 'Managed'); },
        roleTableOptions() { return (this.roleCatalog.Tables || []).filter(table => table.CanRead !== false).map(table =>
            ({ value: table.Id, label: `${table.Description || table.Name} · ${table.Name}` })); }
    },
    beforeUnmount() { this.generation++; this.password = ''; },
    watch: {
        visible(value) { if (!value) { this.generation++; this.password = ''; } },
        editVisible(value) { if (!value) { this.formRequestId = ''; this.password = ''; } }
    },
    methods: {
        async confirm(message, title) {
            try {
                await ElMessageBox.confirm(message, title, { type: 'warning', confirmButtonText: '确认', cancelButtonText: '取消' });
                return true;
            } catch { return false; }
        },
        async call(Action, params = {}) {
            const result = await this.DiyCommon.ApiEngine.Run('platform-enterprise-directory',
                { Action, RequestId: crypto.randomUUID(), ...params });
            if (result?.Code !== 1) throw new Error(result?.Msg || '企业目录操作未完成。');
            return result.Data;
        },
        async guarded(operation) {
            this.busy = true;
            this.error = '';
            try { return await operation(); }
            catch (error) { this.error = error.message || '操作未完成，请刷新核对。'; this.DiyCommon.Tips(this.error, false); }
            finally { this.busy = false; }
        },
        async open() {
            this.visible = true;
            this.initializing = true;
            this.bootstrap = null;
            await this.guarded(async () => {
                this.bootstrap = await this.call('Bootstrap');
                this.selectedKind = this.kind === 'Tenant' ? 'User' : this.kind;
                this.section = this.kind === 'Tenant' ? 'adoption' : 'directory';
                this.target = this.selectedKind === 'Role' ? this.managedSystems[0]?.OsClient || '' : this.owner;
                if (this.bootstrap.Actor.IsMaster && this.bootstrap.Actor.Administrator && this.bootstrap.Actor.Installed) {
                    await this.loadRoots();
                    await this.loadSection();
                }
            });
            this.initializing = false;
        },
        policy(target) { return this.bootstrap?.Policies?.find(item => item.TargetOsClient === target); },
        latestPlan(target) { return this.plans.filter(plan => plan.TargetOsClient === target && ['Planned', 'Preparing', 'Prepared'].includes(plan.Status))
            .sort((left, right) => Date.parse(left.CreateTime || left.ExpiresTime) - Date.parse(right.CreateTime || right.ExpiresTime)).at(-1); },
        async loadRoots() {
            for (const kind of ['User', 'Department', 'Job']) {
                const records = [];
                for (let page = 1; page <= 100; page++) {
                    const response = await this.call('Read', { Target: this.owner, Kind: kind, Page: page });
                    records.push(...response.Rows);
                    if (response.Rows.length < 100) break;
                    if (page === 100) throw new Error('目录选项超过单次安全范围，请分片核对。');
                }
                this.roots[kind] = records;
            }
        },
        async refresh() {
            await this.guarded(async () => { this.bootstrap = await this.call('Bootstrap'); await this.loadRoots(); await this.loadSection(); });
        },
        async loadSection() {
            const generation = ++this.generation;
            this.error = '';
            try {
                let response;
                if (this.section === 'adoption') { this.plans = await this.call('Plans'); return; }
                if (this.section === 'directory') {
                    if (this.selectedKind === 'Role' && (!this.target || this.target === this.owner)) {
                        this.target = this.managedSystems[0]?.OsClient || '';
                        if (!this.target) { this.rows = []; this.roleCatalog = { Roles: [], Menus: [], Limits: [] }; return; }
                    }
                    response = await this.call('Read', { Target: this.target || this.owner, Kind: this.selectedKind, Page: this.page });
                    if (generation !== this.generation) return;
                    this.rows = response.Rows;
                    if (response.RoleCatalog) this.roleCatalog = response.RoleCatalog;
                    return;
                }
                if (!this.target || this.target === this.owner) this.target = this.managedSystems[0]?.OsClient || '';
                if (!this.target) { this.rows = []; return; }
                response = await this.call({ members: 'Members', jobs: 'JobGrants', changes: 'Changes' }[this.section], { Target: this.target });
                if (generation !== this.generation) return;
                this.rows = response;
            } catch (error) { if (generation === this.generation) this.error = error.message; }
        },
        kindChanged() {
            this.page = 1;
            if (this.selectedKind === 'Role' && this.target === this.owner) this.target = this.managedSystems[0]?.OsClient || '';
            this.loadSection();
        },
        changePage(delta) { this.page += delta; this.loadSection(); },
        protectedRecord(record) { return Number(record.Level || 0) >= 9999 || String(record.Account || '').toLowerCase() === 'admin'; },
        personName(id) { const person = this.roots.User.find(item => item.Id === id); return person ? `${person.Name || person.Account} · ${person.Account}` : '人员已不在当前目录'; },
        jobName(id) { return this.roots.Job.find(item => item.Id === id)?.JobName || '岗位已不在当前目录'; },
        sourceOptions(kind, candidates = []) {
            const options = new Map(candidates.map(item => [item.Id, item]));
            for (const item of this.roots[kind] || []) options.set(item.Id, { Id: item.Id,
                Label: item.Name || item.JobName || item.Account });
            return [...options.values()];
        },
        async inspect(target) {
            await this.guarded(async () => {
                const plan = await this.call('Plan', { Target: target });
                this.plans.push(plan);
                this.review(plan);
            });
        },
        async inspectSelected() {
            await this.guarded(async () => {
                for (const system of this.selection) {
                    const plan = await this.call('Plan', { Target: system.OsClient });
                    this.plans.push(plan);
                }
                if (this.selection.length) this.review(this.latestPlan(this.selection[0].OsClient));
            });
        },
        async review(plan) {
            if (plan.Status === 'Preparing') {
                this.DiyCommon.Tips(`接入准备正在后台执行，请在任务中心查看进度。任务：${plan.PreparationTaskId || '正在登记'}；完成后刷新本页继续。`);
                return;
            }
            if (plan.Status === 'Prepared') return this.guarded(() => this.activate(plan));
            this.currentPlan = plan;
            this.resolutionRows = directoryResolutionRows(plan);
            this.reviewVisible = true;
        },
        async prepare() {
            await this.guarded(async () => {
                const resolutions = validateDirectoryResolutions(this.resolutionRows);
                const prepared = await this.call('Prepare', { PlanId: this.currentPlan.Id, Resolutions: resolutions });
                this.reviewVisible = false;
                if (prepared.Queued) {
                    this.DiyCommon.Tips('接入准备任务已创建，可在通知中心查看进度，完成后在本页继续启用。');
                    this.plans = await this.call('Plans');
                    return;
                }
                await this.loadRoots();
                await this.activate(prepared);
            });
        },
        async activate(plan) {
            if (!await this.confirm(`启用 ${plan.TargetOsClient} 的统一目录后，受管人员需使用统一身份重新登录。确认已核对身份、原权限和登录条件后继续。`, '启用统一管理')) return;
            const result = await this.call('Activate', { PlanId: plan.Id, LoginVerified: true });
            if (!result.Ready) {
                this.error = result.Message;
                this.DiyCommon.Tips(result.Message, false);
            } else this.DiyCommon.Tips('系统已纳入统一管理，原 Id 与既有权限保留。');
            this.bootstrap = await this.call('Bootstrap');
            this.plans = await this.call('Plans');
        },
        async reconcile() {
            await this.guarded(async () => {
                await this.call('QueueSync', { Target: this.target });
                const result = await this.call('RunSync', { Target: this.target });
                this.DiyCommon.Tips(`本次完成 ${result.Succeeded} 条，${result.Failed} 条待恢复。`, result.Failed === 0);
                await this.loadSection();
            });
        },
        async retireRole(record) {
            if (!await this.confirm(`退役“${record.Name}”后，将回收此系统的直接和岗位授权，并保留原角色 Id 与历史记录。`, '退役应用角色')) return;
            await this.guarded(async () => {
                await this.call('RetireRole', { Target: this.target, Id: record.Id, ExpectedHash: await directoryHash(record) });
                await this.loadSection();
                this.DiyCommon.Tips('角色已退役，授权回收已进入同步队列。');
            });
        },
        async resumeWorker() {
            await this.guarded(async () => { await this.call('ResumeWorker'); this.DiyCommon.Tips('自动同步任务已确认。'); });
        },
        async edit(record) {
            this.editType = 'source';
            this.editing = JSON.parse(JSON.stringify(record));
            this.form = { ...record, Name: record.Name || record.JobName || '', Enabled: Number(record.State) === 1,
                JobIds: directoryIds(record.Jobs) };
            this.editTitle = `修改${this.objectTitles[this.selectedKind]}`;
            if (this.selectedKind === 'Role' && this.target !== this.owner) {
                this.form.BaseLimits = directoryIds(record.BaseLimit);
                this.form.DepartmentIds = directoryIds(record.DeptIds);
                this.form.Remark = record.Remark || '';
                const tree = directoryRoleTree(JSON.parse(JSON.stringify(this.roleCatalog)), record.Id);
                this.roleTree = tree.roots;
                this.roleParents = tree.parentById;
                const limits = this.roleCatalog.Limits.filter(limit => limit.RoleId === record.Id);
                this.rolePermissionHash = await directoryHash(limits);
                const mcp = limits.find(limit => limit.Type === 'McpDevelopment');
                this.roleMcp = mcp ? JSON.parse(mcp.Permission) : { Enabled: false, Scope: 'Role', CanWrite: false, CanDelete: false };
                this.roleTables = limits.filter(limit => limit.Type === 'Table').map(limit => ({ Id: limit.FkId, Permissions: directoryIds(limit.Permission) }));
                this.roleTab = 'menu';
            }
            this.editVisible = true;
        },
        async createSource() {
            await this.edit({ Name: '', JobName: '', Account: '', State: 1, Jobs: '[]', DeptId: '', ParentId: '', Id: '' });
        },
        roleNameChanged(checked, row) {
            setRoleMenuChecked(row, checked);
            if (checked) ensureRoleMenuPathReadable(row, this.roleParents);
        },
        rolePermissionChanged(checked, row, permission) {
            const permissions = new Set(row.Permission || []);
            if (checked) { permissions.add(permission); row._Check = true; }
            else permissions.delete(permission);
            row.Permission = [...permissions];
            if (checked) ensureRoleMenuPathReadable(row, this.roleParents);
        },
        setPassword(record) {
            this.editType = 'password'; this.editing = record; this.password = '';
            this.editTitle = `设置统一密码 · ${record.Name || record.Account}`; this.editVisible = true;
        },
        async readRoleCatalog() {
            this.roleCatalog = (await this.call('Read', { Target: this.target, Kind: 'Role', Page: 1 })).RoleCatalog;
        },
        async editMember(record) {
            await this.guarded(async () => {
                await this.readRoleCatalog();
                this.editType = 'member'; this.editing = record; this.editTitle = `系统授权 · ${this.personName(record.SourceUserId)}`;
                this.form = { RoleIds: directoryIds(record.RoleIdsJson), Enabled: Number(record.Enabled) === 1, ExpiresTime: record.ExpiresTime || '' };
                this.editVisible = true;
            });
        },
        async addMember() {
            await this.guarded(async () => {
                await this.readRoleCatalog();
                this.editType = 'new-member'; this.editing = null; this.editTitle = '添加企业成员';
                this.form = { SourceUserId: '', RoleIds: [], Enabled: true };
                this.editVisible = true;
            });
        },
        async prepareIndependentCredential(member) {
            await this.guarded(async () => {
                const record = await this.call('ReadOne', { Target: this.target, Kind: 'User', Id: member.TargetUserId });
                this.editType = 'independent';
                this.editing = { ...member, ExpectedTargetHash: await directoryHash(record) };
                this.password = ''; this.editTitle = `准备独立登录 · ${this.personName(member.SourceUserId)}`;
                this.editVisible = true;
            });
        },
        async editJobGrant(record = null) {
            await this.guarded(async () => {
                await this.readRoleCatalog();
                this.editType = 'grant'; this.editing = record; this.editTitle = '岗位应用角色';
                this.form = { SourceJobId: record?.SourceJobId || '', RoleIds: directoryIds(record?.RoleIdsJson), Enabled: record ? Number(record.Enabled) === 1 : true };
                this.editVisible = true;
            });
        },
        async saveEdit() {
            await this.guarded(async () => {
                this.formRequestId ||= crypto.randomUUID();
                if (this.editType === 'password') {
                    if (!this.password) throw new Error('请输入新密码。');
                    const response = await this.DiyCommon.ApiEngine.Run('platform-sys-user-admin', {
                        Action: 'UptSysUser', Id: this.editing.Id, Pwd: this.password
                    });
                    this.password = '';
                    if (response?.Code !== 1) throw new Error(response?.Msg || '密码未更新。');
                } else if (this.editType === 'independent') {
                    try {
                        await this.call('StageIndependentCredential', { Target: this.target, Id: this.editing.Id,
                            ExpectedRevision: this.editing.Revision, ExpectedHash: this.editing.ExpectedTargetHash,
                            Password: this.password });
                    } finally { this.password = ''; }
                } else if (this.editType === 'new-member') {
                    if (!this.form.SourceUserId) throw new Error('请选择已经核实的企业人员。');
                    await this.call('AddMember', { Target: this.target, SourceUserId: this.form.SourceUserId, RoleIds: this.form.RoleIds });
                } else if (this.editType === 'member') {
                    await this.call('SaveMember', { Target: this.target, Id: this.editing.Id,
                        ExpectedRevision: this.editing.Revision, RoleIds: this.form.RoleIds, Enabled: this.form.Enabled,
                        ExpiresTime: this.form.ExpiresTime ? new Date(this.form.ExpiresTime).toISOString() : null });
                } else if (this.editType === 'grant') {
                    await this.call('SaveJobGrant', { Target: this.target, SourceJobId: this.form.SourceJobId,
                        ExpectedRevision: this.editing?.Revision || 0, RoleIds: this.form.RoleIds, Enabled: this.form.Enabled });
                } else {
                    if (!String(this.form.Name || '').trim()) throw new Error('请填写名称。');
                    let patch;
                    if (this.selectedKind === 'User') {
                        const department = this.roots.Department.find(item => item.Id === this.form.DeptId);
                        patch = { Name: this.form.Name, Email: this.form.Email || '', Phone: this.form.Phone || '',
                            DeptId: this.form.DeptId || '', DeptName: department?.Name || '',
                            Jobs: JSON.stringify(this.form.JobIds), State: this.form.Enabled ? 1 : 2 };
                        if (!this.editing.Id) {
                            if (!this.form.Account) throw new Error('请填写企业账号。');
                            patch.Account = this.form.Account;
                        }
                    } else if (this.selectedKind === 'Job') patch = { JobName: this.form.Name };
                    else if (this.selectedKind === 'Department') patch = { Name: this.form.Name, ParentId: this.form.ParentId || '' };
                    else patch = { Name: this.form.Name, Remark: this.form.Remark || '',
                        BaseLimit: JSON.stringify(this.form.BaseLimits || []), DeptIds: JSON.stringify(this.form.DepartmentIds || []) };
                    const roleDetails = this.selectedKind === 'Role' && this.target !== this.owner
                        ? { Menu: directoryMenuGrants(this.roleTree), Mcp: this.roleMcp,
                            Table: this.roleTables.map(grant => ({ Id: grant.Id, Permission: JSON.stringify(grant.Permissions) })) } : null;
                    const saved = await this.call(roleDetails ? 'SaveRole' : 'SaveSource', {
                        RequestId: this.formRequestId,
                        Target: this.target, Kind: this.selectedKind, Id: this.editing.Id, Patch: patch,
                        ExpectedHash: this.editing.Id ? await directoryHash(this.editing) : '', RoleDetails: roleDetails,
                        ExpectedPermissionHash: this.rolePermissionHash
                    });
                    if (this.selectedKind === 'User' && !this.editing.Id) {
                        this.editing = saved.Row;
                        this.editType = 'password';
                        this.password = '';
                        this.formRequestId = '';
                        this.editTitle = `设置统一密码 · ${saved.Row.Name || saved.Row.Account}`;
                        this.DiyCommon.Tips('人员已创建，请设置统一密码，再添加需要访问的系统。');
                        await this.loadRoots();
                        await this.loadSection();
                        return;
                    }
                }
                this.editVisible = false;
                this.formRequestId = '';
                this.DiyCommon.Tips('已保存，相关同步结果可在“同步与恢复”中查看。');
                await this.loadRoots();
                await this.loadSection();
            });
        },
        async resolveConflict(change) {
            await this.guarded(async () => {
                const preview = await this.call('ConflictPreview', { Id: change.Id });
                if (!await this.confirm(`${preview.Message} 确认后以企业统一目录中的受管字段重新同步。`, '核对同步冲突')) return;
                await this.call('RetryConflict', { Id: change.Id, ExpectedRevision: change.Revision, ExpectedHash: preview.Hash });
                await this.loadSection();
            });
        },
        async detach(target) {
            await this.guarded(async () => {
                const preview = await this.call('DetachPlan', { Target: target });
                if (!preview.Readiness?.Ready) throw new Error(`还有 ${preview.Readiness?.Pending?.length || 0} 名成员未准备独立登录，请先在“系统成员”中处理。`);
                if (!await this.confirm(`退出 ${target} 前必须已经验证其独立登录方式。退出保留原记录与业务关联，并阻止旧同步任务继续写入。`, '退出统一管理')) return;
                await this.call('Detach', { Target: target, ExpectedRevision: preview.Revision,
                    ExpectedHash: preview.ExitHash, IndependentLoginVerified: true });
                this.bootstrap = await this.call('Bootstrap');
            });
        },
        async abortDetach(target) {
            await this.guarded(async () => {
                const policy = this.policy(target);
                if (!await this.confirm('恢复统一纳管后，将重新核对并同步目录，旧退出任务与旧同步版本均失效。', '恢复统一纳管')) return;
                await this.call('AbortDetach', { Target: target, ExpectedRevision: policy.Revision });
                this.bootstrap = await this.call('Bootstrap');
            });
        }
    }
};
</script>

<style scoped>
.enterprise-directory-entry { display: flex; align-items: center; padding: 4px 12px; gap: 8px; }
.enterprise-directory-entry .el-icon { margin-right: 6px; }
.enterprise-directory-workspace { min-height: 480px; color: var(--el-text-color-primary); }
.enterprise-directory-toolbar,.enterprise-directory-filters,.enterprise-directory-footer,.enterprise-directory-pagination {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.enterprise-directory-toolbar { padding-bottom: 12px; border-bottom: 1px solid var(--el-border-color-light); }
.enterprise-directory-filters { padding: 14px 0 0; }
.enterprise-directory-filters :deep(.el-form-item__content) { width: 210px; flex: 0 1 210px; min-width: 0; }
.enterprise-directory-filters .el-select { width: 100%; }
.enterprise-directory-footer,.enterprise-directory-pagination { padding-top: 14px; }
.enterprise-directory-pagination { justify-content: flex-end; }
.enterprise-directory-pagination > span { margin-right: auto; }
.enterprise-directory-secondary { font-size: 12px; color: var(--el-text-color-secondary); padding-top: 3px; }
.enterprise-directory-message { margin-top: 12px; }
.enterprise-directory-role-tree { max-height: 380px; overflow: auto; }
.enterprise-directory-table-grant { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--el-border-color-light); }
:deep(.el-form-item .el-select) { width: 100%; }
@media (max-width: 767px) {
    .enterprise-directory-entry { position: fixed; top: 4px; right: 60px; z-index: 1100; padding: 0; }
    .enterprise-directory-entry > .el-button { width: 44px; height: 44px; padding: 0; border: 0; background: transparent; }
    .enterprise-directory-entry .el-icon { margin: 0; }
    .enterprise-directory-entry > .el-button :deep(span > span) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .enterprise-directory-toolbar { align-items: stretch; }
    .enterprise-directory-toolbar :deep(.el-radio-group) { display: flex; overflow-x: auto; flex-wrap: nowrap; max-width: 100%; }
    .enterprise-directory-workspace { min-height: 70dvh; }
    .enterprise-directory-filters .el-form { width: 100%; }
    .enterprise-directory-filters :deep(.el-form-item) { display: flex; width: 100%; margin-right: 0; }
    .enterprise-directory-filters :deep(.el-form-item__content) { flex: 1; }
}
</style>
