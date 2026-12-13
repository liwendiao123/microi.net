<template>
    <div v-if="kind" class="mci-enterprise-directory" data-mci-ui-root="enterprise-directory" :data-theme="themeMode">
        <template v-if="visible">
                <div class="mci-directory-title">
                    <span class="mci-directory-mark"><el-icon><Connection /></el-icon></span>
                    <div><h2>企业统一管理</h2>
                        <p>{{ kindTitles[kind] }}<template v-if="bootstrap?.Actor?.IsMaster"> · {{ managedSystems.length }} 套已纳管系统</template></p>
                    </div>
                </div>
            <section class="enterprise-directory-workspace" :aria-busy="initializing || sectionLoading">
                <el-skeleton v-if="initializing" :rows="6" animated />
                <el-result v-else-if="!bootstrap" icon="error" title="目录加载未完成" :sub-title="error || '请检查服务连接后重试。'">
                    <template #extra><el-button type="primary" @click="open()">重新加载</el-button></template>
                </el-result>
                <el-result v-else-if="!bootstrap?.Actor?.IsMaster" icon="info" title="当前为子系统"
                    sub-title="受管人员、组织和岗位由主租户维护。本系统原有业务数据和访问权限继续按本系统规则执行。" />
                <el-result v-else-if="!bootstrap?.Actor?.Administrator" icon="warning" title="需要主租户目录管理权限"
                    sub-title="请使用已获授权的主租户管理员办理。" />
                <template v-else-if="bootstrap">
                    <el-alert v-if="!bootstrap.Actor.Installed" type="warning" :closable="false" show-icon
                        title="企业目录资源尚未安装，请先更新系统账号与 SaaS 引擎责任应用。" />
                    <div v-else class="mci-directory-layout">
                        <nav class="mci-directory-nav" aria-label="企业统一管理">
                            <button v-for="item in sections" :key="item.key" type="button"
                                :aria-current="section === item.key ? 'page' : undefined"
                                @click="switchSection(item.key)">
                                <el-icon><component :is="item.icon" /></el-icon>{{ item.label }}
                            </button>
                        </nav>
                        <main class="mci-directory-content">
                        <header class="mci-directory-section-head">
                            <h3>{{ sections.find(item => item.key === section)?.label }}</h3>
                            <el-button size="small" :disabled="busy || sectionLoading" @click="refresh"><el-icon><Refresh /></el-icon>刷新</el-button>
                        </header>
                        <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" class="enterprise-directory-message" />
                        <div v-if="section !== 'adoption'" class="enterprise-directory-filters">
                            <el-form inline size="small" @submit.prevent>
                                <el-form-item label="所属系统">
                                    <el-select v-model="target" aria-label="所属系统" :disabled="busy" filterable @change="reloadScope">
                                        <el-option v-if="section === 'directory' && selectedKind !== 'Role'" :value="owner" label="企业统一目录" />
                                        <el-option v-for="system in managedSystems" :key="system.OsClient"
                                            :label="systemLabel(system.OsClient)" :value="system.OsClient" />
                                    </el-select>
                                </el-form-item>
                                <el-form-item v-if="section === 'directory'" label="目录类型">
                                    <el-select v-model="selectedKind" aria-label="目录类型" @change="kindChanged">
                                        <el-option v-for="(title, objectKind) in objectTitles" :key="objectKind" :value="objectKind" :label="title" />
                                    </el-select>
                                </el-form-item>
                                <el-form-item v-if="section === 'directory'">
                                    <el-input v-model="directorySearch" clearable maxlength="100" placeholder="搜索当前目录"
                                        aria-label="搜索当前目录" @keyup.enter="applyDirectorySearch" @clear="applyDirectorySearch" />
                                    <el-button @click="applyDirectorySearch">搜索</el-button>
                                </el-form-item>
                            </el-form>
                            <div v-if="section === 'changes'" class="mci-directory-actions">
                                <el-button :disabled="busy" @click="resumeWorker"><el-icon><VideoPlay /></el-icon>恢复自动同步</el-button>
                                <el-button v-if="target" type="primary" :loading="busy"
                                    @click="reconcile"><el-icon><Refresh /></el-icon>立即同步</el-button>
                            </div>
                        </div>
                        <el-skeleton v-if="sectionLoading && section !== 'adoption'" :rows="7" animated class="mci-directory-skeleton" />
                        <template v-else-if="section === 'directory'">
                            <div class="enterprise-directory-footer">
                                <span>{{ !target ? '请选择已纳管系统。' : selectedKind === 'Role' ? '角色和权限在相应系统的角色管理中维护。' : target === owner ? '已绑定的人员、组织和岗位自动同步到对应系统。' : '修改前会显示资料归属。企业资料保存到主租户，本地资料保存到所选系统。' }}</span>
                                <el-button v-if="target === owner || selectedKind === 'Role'" type="primary" :disabled="!target" @click="createSource">新增{{ objectTitles[selectedKind] }}</el-button>
                            </div>
                            <el-table :data="rows" row-key="Id" :max-height="tableMaxHeight" size="small" empty-text="当前范围暂无目录记录">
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
                                title="纳管后可单独同步组织。需要统一登录的人员请在系统成员中添加，存量帐号可先核对。" />
                            <div class="mci-directory-adoption-filters">
                                <el-input v-model="adoptionSearch" clearable placeholder="搜索系统" aria-label="搜索系统" />
                                <el-checkbox v-model="managedOnly">只看已纳管</el-checkbox>
                            </div>
                            <el-table :data="filteredSystems" row-key="OsClient" :max-height="tableMaxHeight" size="small" @selection-change="selection = $event">
                                <el-table-column type="selection" width="46" :selectable="system => !['Managed', 'Detaching'].includes(policy(system.OsClient)?.Mode)" />
                                <el-table-column label="系统" min-width="170"><template #default="{ row }">{{ systemLabel(row.OsClient) }}</template></el-table-column>
                                <el-table-column label="管理方式" width="150">
                                    <template #default="{ row }"><el-tag :type="policy(row.OsClient)?.Mode === 'Managed' ? 'success' : 'info'">{{ modeLabels[policy(row.OsClient)?.Mode || 'Independent'] }}</el-tag></template>
                                </el-table-column>
                                <el-table-column label="最近同步" min-width="160">
                                    <template #default="{ row }">{{ policy(row.OsClient)?.LastSyncTime || '尚未同步' }}</template>
                                </el-table-column>
                                <el-table-column label="处理" min-width="300">
                                    <template #default="{ row }">
                                        <template v-if="!['Managed', 'Detaching'].includes(policy(row.OsClient)?.Mode)">
                                            <el-button link type="primary" :disabled="busy" @click="adoptSystems([row])">
                                                {{ policy(row.OsClient)?.Mode === 'Prepared' ? '继续纳管' : '纳管' }}
                                            </el-button>
                                            <el-button link :disabled="busy" @click="inspect(row.OsClient)">核对存量</el-button>
                                        </template>
                                        <el-button v-if="pagedDirectory && policy(row.OsClient)?.Mode === 'Managed'" link type="primary" :disabled="busy" @click="syncDepartments(row.OsClient)">仅同步组织</el-button>
                                        <el-button v-if="policy(row.OsClient)?.Mode === 'Managed'" link type="primary" :disabled="busy" @click="showSync(row.OsClient)">查看同步</el-button>
                                        <el-button v-if="['Managed','Detaching'].includes(policy(row.OsClient)?.Mode)" link type="danger" :disabled="busy" @click="detach(row.OsClient)">{{ policy(row.OsClient)?.Mode === 'Detaching' ? '继续退出' : '退出纳管' }}</el-button>
                                        <el-button v-if="policy(row.OsClient)?.Mode === 'Detaching'" link type="primary" :disabled="busy" @click="abortDetach(row.OsClient)">恢复纳管</el-button>
                                    </template>
                                </el-table-column>
                            </el-table>
                            <div class="enterprise-directory-footer">
                                <span>已选择 {{ selection.length }} 套系统，其他系统保持原管理方式。</span>
                                <el-button type="primary" :loading="busy" :disabled="!selection.length" @click="adoptSystems(selection)">纳管所选系统</el-button>
                            </div>
                        </template>
                        <template v-else-if="section === 'members'">
                            <div class="enterprise-directory-footer"><span>企业成员可从系统入口使用统一密码登录，权限由此系统的角色决定。</span>
                                <el-button type="primary" :disabled="!managedSystems.length || busy" @click="addMember"><el-icon><Plus /></el-icon>添加企业成员</el-button></div>
                            <el-input v-if="pagedDirectory" v-model="memberSearch" clearable placeholder="搜索姓名、帐号或组织" aria-label="搜索系统成员"
                                @clear="appliedMemberSearch = ''; reloadScope()" @keyup.enter="appliedMemberSearch = memberSearch.trim(); reloadScope()">
                                <template #append><el-button @click="appliedMemberSearch = memberSearch.trim(); reloadScope()">搜索</el-button></template>
                            </el-input>
                            <div v-if="phone" class="mci-directory-member-list">
                                <p v-if="!rows.length" class="mci-directory-note">当前系统暂无企业成员</p>
                                <article v-for="row in rows" :key="row.Id" class="mci-directory-member">
                                    <div class="mci-directory-member-heading">
                                        <strong>{{ memberName(row) }}</strong>
                                        <el-tag size="small" :type="memberAccess(row) === '已授权' ? 'success' : 'info'">{{ memberAccess(row) }}</el-tag>
                                    </div>
                                    <div class="mci-directory-member-actions">
                                        <el-button link type="primary" :disabled="busy" @click="editMember(row)">角色与有效期</el-button>
                                        <el-button link :disabled="busy || memberAccess(row) !== '已授权'" @click="prepareIndependentCredential(row)">预设退出密码</el-button>
                                        <el-button v-if="supportsLifecycle" link type="danger" :disabled="busy" @click="removeMember(row)">移出系统</el-button>
                                    </div>
                                </article>
                            </div>
                            <el-table v-else :data="rows" row-key="Id" :max-height="tableMaxHeight" size="small" empty-text="当前系统暂无企业成员">
                                <el-table-column label="企业人员" min-width="170">
                                    <template #default="{ row }">{{ memberName(row) }}</template>
                                </el-table-column>
                                <el-table-column label="访问资格" width="110">
                                    <template #default="{ row }"><el-tag size="small" :type="memberAccess(row) === '已授权' ? 'success' : 'info'">{{ memberAccess(row) }}</el-tag></template>
                                </el-table-column>
                                <el-table-column label="凭据类型" min-width="110"><template #default>统一密码</template></el-table-column>
                                <el-table-column label="操作" min-width="260">
                                    <template #default="{ row }">
                                        <el-button link type="primary" :disabled="busy" @click="editMember(row)">角色与有效期</el-button>
                                        <el-button link :disabled="busy || memberAccess(row) !== '已授权'" @click="prepareIndependentCredential(row)">预设退出密码</el-button>
                                        <el-button v-if="supportsLifecycle" link type="danger" :disabled="busy" @click="removeMember(row)">移出系统</el-button>
                                    </template>
                                </el-table-column>
                            </el-table>
                        </template>
                        <template v-else-if="section === 'jobs'">
                            <div class="enterprise-directory-footer">
                                <span>岗位授权与明确授予的角色分别保留，调岗时自动回收由岗位产生的授权。</span>
                                <el-button type="primary" :disabled="!target" @click="editJobGrant()">配置岗位授权</el-button>
                            </div>
                            <el-table :data="rows" row-key="Id" :max-height="tableMaxHeight" size="small" empty-text="尚未配置岗位授权">
                                <el-table-column label="岗位" min-width="170"><template #default="{ row }">{{ row.SourceName || jobName(row.SourceJobId) }}</template></el-table-column>
                                <el-table-column label="启用" width="100"><template #default="{ row }">{{ Number(row.Enabled) === 1 ? '是' : '否' }}</template></el-table-column>
                                <el-table-column label="操作" width="140"><template #default="{ row }"><el-button link type="primary" @click="editJobGrant(row)">修改授权</el-button></template></el-table-column>
                            </el-table>
                        </template>
                        <template v-else-if="section === 'changes'">
                            <p class="mci-directory-note">主租户的受管资料自动同步。立即同步会重新核对已绑定的记录，发现本地差异时可逐项确认覆盖。</p>
                            <el-table :data="rows" row-key="Id" :max-height="tableMaxHeight" size="small" empty-text="暂无同步任务">
                                <el-table-column prop="TargetOsClient" label="系统" width="130" />
                                <el-table-column label="目录" width="110"><template #default="{ row }">{{ objectTitles[row.Kind] || row.Kind }}</template></el-table-column>
                                <el-table-column label="状态" width="120"><template #default="{ row }"><el-tag :type="row.Status === 'Succeeded' ? 'success' : ['Failed','Conflict'].includes(row.Status) ? 'danger' : 'warning'">{{ changeLabels[row.Status] || row.Status }}</el-tag></template></el-table-column>
                                <el-table-column prop="AttemptCount" label="尝试" width="80" />
                                <el-table-column prop="LastError" label="处理说明" min-width="250" show-overflow-tooltip />
                                <el-table-column label="操作" width="130"><template #default="{ row }"><el-button v-if="['Failed','Conflict'].includes(row.Status)" link type="primary" @click="resolveConflict(row)">核对后重试</el-button></template></el-table-column>
                            </el-table>
                        </template>
                        <div v-if="pagedDirectory && ['members','jobs','changes'].includes(section)" class="enterprise-directory-pagination">
                            <span>第 {{ page }} 页 · 本页 {{ rows.length }} 条</span>
                            <el-button :disabled="page <= 1 || busy || sectionLoading" @click="changePage(-1)">上一页</el-button>
                            <el-button :disabled="!hasMore || busy || sectionLoading" @click="changePage(1)">下一页</el-button>
                        </div>
                        </main>
                    </div>
                </template>
            </section>
        </template>
        <el-dialog v-model="reviewVisible" title="核对存量身份与组织" width="92%" :fullscreen="phone" align-center :draggable="!phone" append-to-body destroy-on-close>
            <el-alert type="info" :closable="false" show-icon title="存量默认保留在原系统。只需选择要绑定或导入的记录，并核实对应身份。" />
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
        <el-dialog v-model="editVisible" :title="editTitle" :width="selectedKind === 'Role' && editType === 'source' ? '90%' : editType === 'new-member' && pagedDirectory ? 'min(1080px, 95vw)' : 'min(660px, 94vw)'"
            :fullscreen="phone" :draggable="!phone" align-center append-to-body destroy-on-close class="mci-directory-editor"
            :class="{ 'mci-directory-theme-dark': themeMode === 'dark' }"
            modal-class="mci-directory-overlay" :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy" @closed="password = ''">
            <template #header="{ titleId }">
                <div class="mci-directory-title">
                    <span class="mci-directory-mark"><el-icon><User /></el-icon></span>
                    <h2 :id="titleId">{{ editTitle }}</h2>
                </div>
            </template>
            <el-form label-position="top" :model="form" size="small" class="mci-directory-editor-form"
                :disabled="busy || (editType === 'new-member' && assignmentFinished)">
                <template v-if="editType === 'source'">
                    <el-alert v-if="editContext" type="info" :closable="false"
                        :title="editContext.Scope === 'Source' ? '保存到企业统一目录，受管资料会同步到成员系统。' : `仅保存到 ${systemLabel(editContext.Target)}`"
                        :description="editContext.Scope === 'Local' ? '在子系统原菜单可继续调整帐号状态、组织和权限。' : ''" />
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
                        <template v-if="editContext?.Scope !== 'Local'">
                            <el-form-item label="组织"><el-tree-select v-model="form.DeptId" :data="departmentTree" node-key="value" check-strictly clearable filterable placeholder="选择组织" /></el-form-item>
                            <el-form-item label="岗位"><el-select v-model="form.JobIds" multiple clearable filterable><el-option v-for="item in roots.Job" :key="item.Id" :value="item.Id" :label="item.JobName" /></el-select></el-form-item>
                            <el-form-item label="启用"><el-switch v-model="form.Enabled" /></el-form-item>
                        </template>
                    </template>
                    <el-form-item v-if="selectedKind === 'Department' && editContext?.Scope !== 'Local'" label="上级组织"><el-tree-select v-model="form.ParentId" :data="parentTree" node-key="value" check-strictly clearable filterable placeholder="选择上级组织" /></el-form-item>
                </template>
                <template v-else-if="editType === 'password' || editType === 'independent'">
                    <p v-if="editType === 'independent'" class="mci-directory-note">子系统登录帐号为 <strong>{{ editing.LocalAccount }}</strong>。此密码在系统退出纳管后生效，纳管期间继续使用统一密码。</p>
                    <el-form-item :label="editType === 'independent' ? '退出后使用的新密码' : '统一登录新密码'"><el-input v-model="password" type="password" autocomplete="new-password" show-password @keyup.enter="saveEdit" /></el-form-item>
                </template>
                <template v-else-if="editType === 'new-member'">
                    <el-alert v-if="assignmentError" :title="assignmentError" type="error" :closable="false" show-icon />
                    <el-alert v-if="requiresExplicitAssignmentRoles" type="info" :closable="false"
                        title="所选人员含主租户管理员，请为每套系统选定应用角色。" />
                    <div class="mci-directory-assignment" :class="{ 'mci-directory-batch': pagedDirectory }">
                        <section v-if="pagedDirectory" class="mci-directory-picker" aria-label="企业人员">
                            <el-tree-select v-model="picker.department" :data="departmentTree" node-key="value" check-strictly clearable filterable
                                :loading="Boolean(rootRequests.Department)" placeholder="全部组织（含下级）" aria-label="选择组织及下级" @change="loadPicker()" />
                            <el-input v-model="picker.search" clearable placeholder="搜索姓名、帐号、组织" aria-label="搜索企业人员" @clear="loadPicker()" @keyup.enter="loadPicker()">
                                <template #append><el-button @click="loadPicker()">搜索</el-button></template>
                            </el-input>
                            <div class="mci-directory-picker-bar">
                                <el-checkbox :model-value="pageSelected" :disabled="picker.loading || !picker.rows.length" @change="choosePeople(picker.rows, $event)">本页全选</el-checkbox>
                                <el-button link type="primary" :disabled="picker.loading" @click="loadPicker(1, true)">全选筛选结果（跨页）</el-button>
                                <el-button link :disabled="picker.loading" @click="choosePeople(assignmentPeople, false)">清空</el-button>
                            </div>
                            <el-skeleton v-if="picker.loading" :rows="6" animated />
                            <el-table v-else :data="picker.rows" row-key="Id" height="264" size="small" empty-text="没有符合条件的启用人员">
                                <el-table-column label="姓名与帐号" min-width="170"><template #default="{ row }">
                                    <el-checkbox :model-value="selectedIds.has(row.Id)" @change="choosePeople([row], $event)">{{ row.Name }} · {{ row.Account }}</el-checkbox>
                                </template></el-table-column>
                                <el-table-column prop="DeptName" label="组织" min-width="105" show-overflow-tooltip />
                            </el-table>
                            <div class="mci-directory-picker-bar">
                                <span>第 {{ picker.page }} 页 · 已选 {{ form.SourceUserIds.length }} 人</span>
                                <el-button :disabled="picker.loading || picker.page <= 1" @click="loadPicker(picker.page - 1)">上一页</el-button>
                                <el-button :disabled="picker.loading || !picker.hasMore" @click="loadPicker(picker.page + 1)">下一页</el-button>
                            </div>
                        </section>
                        <el-form-item v-else label="企业人员">
                            <el-select v-model="form.SourceUserIds" filterable multiple collapse-tags collapse-tags-tooltip
                                :loading="Boolean(rootRequests.User)" placeholder="选择人员" aria-label="企业人员">
                                <el-option v-for="item in assignablePeople" :key="item.Id" :value="item.Id" :label="`${item.Name || item.Account} · ${item.Account}`" />
                            </el-select>
                        </el-form-item>
                        <section class="mci-directory-targets" aria-label="选择所属系统">
                            <div class="mci-directory-targets-head">
                                <strong>所属系统</strong>
                                <el-checkbox :model-value="allTargetsSelected" :indeterminate="partlySelectedTargets"
                                    :disabled="!managedSystems.length" @change="selectAllTargets">选择所有系统</el-checkbox>
                            </div>
                            <el-checkbox-group v-model="form.Targets" @change="loadAssignmentRoles">
                                <div v-for="system in managedSystems" :key="system.OsClient" class="mci-directory-target"
                                    :class="{ 'is-selected': form.Targets.includes(system.OsClient) }">
                                    <el-checkbox :value="system.OsClient">{{ systemLabel(system.OsClient) }}</el-checkbox>
                                    <el-select v-if="form.Targets.includes(system.OsClient)" v-model="form.RolesBySystem[system.OsClient]"
                                        multiple filterable collapse-tags collapse-tags-tooltip
                                        :disabled="Boolean(assignmentRoleErrors[system.OsClient])" :loading="Boolean(assignmentRoleRequests[system.OsClient])"
                                        :aria-label="`${systemLabel(system.OsClient)}角色`"
                                        :placeholder="requiresExplicitAssignmentRoles ? '请选择应用角色' : '选择角色，或沿用岗位授权'">
                                        <el-option v-for="role in assignmentRoles[system.OsClient] || []" :key="role.Id" :value="role.Id" :label="role.Name" />
                                    </el-select>
                                    <el-button v-if="form.Targets.includes(system.OsClient) && assignmentRoleErrors[system.OsClient]" link type="danger"
                                        @click="loadAssignmentRoles">角色加载失败 · 重试</el-button>
                                </div>
                            </el-checkbox-group>
                            <p v-if="!managedSystems.length" class="enterprise-directory-secondary">请先在“系统纳管”接入目标系统。</p>
                        </section>
                        <div v-if="assignmentResults.length" class="mci-directory-assignment-results" aria-live="polite">
                            <strong>{{ assignmentSummary }}</strong>
                            <span v-if="assignmentIssues.length > 100">（显示前 100 条待处理记录）</span>
                            <template v-for="result in assignmentIssues.slice(0, 100)" :key="`${result.target}:${result.sourceUserId}`">
                                <p v-if="['failed', 'unknown', 'disabled'].includes(result.status)">
                                    {{ systemLabel(result.target) }} · {{ personName(result.sourceUserId) }}：{{ result.message || '已有停用成员，请在系统成员中核对。' }}
                                </p>
                            </template>
                        </div>
                    </div>
                </template>
                <template v-else-if="editType === 'member' || editType === 'grant'">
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
            <template #footer>
                <div class="mci-directory-editor-footer">
                    <span v-if="editType === 'new-member'" aria-live="polite">已选 {{ form.SourceUserIds.length }} 人 · {{ form.Targets.length }} 套系统 <span v-if="busy && submitted">· 已处理 {{ submitted }} 条</span></span>
                    <el-button :disabled="busy" @click="editVisible = false">{{ assignmentResults.length && editType === 'new-member' ? '关闭' : '取消' }}</el-button>
                    <el-button v-if="editType !== 'new-member' || !assignmentFinished" type="primary" :loading="busy"
                        :disabled="editType === 'new-member' && !canSubmitAssignment" @click="saveEdit">
                        {{ editType === 'new-member' ? '添加成员' : '保存' }}
                    </el-button>
                </div>
            </template>
        </el-dialog>
    </div>
</template>

<script>
import { markRaw } from 'vue';
import { Connection, Refresh, VideoPlay, Plus, User, OfficeBuilding, Postcard, Switch, Files } from '@element-plus/icons-vue';
import {
    ElAlert, ElButton, ElCheckbox, ElCheckboxGroup, ElDatePicker, ElDialog, ElForm, ElFormItem,
    ElIcon, ElInput, ElMessage, ElMessageBox, ElOption, ElResult, ElSelect, ElSelectV2, ElTreeSelect,
    ElSkeleton, ElSwitch, ElTabPane, ElTable, ElTableColumn, ElTabs, ElTag
} from 'element-plus';
import 'element-plus/dist/index.css';
import { configureV8, subscribeContext } from './microi.js';
import { directoryDepartmentTree, directoryDepartmentIds, directoryKind, directoryHash, directoryRequestId, directoryIds, directoryResolutionRows,
    validateDirectoryResolutions, directoryModeLabels, directoryRoleTree, directoryMenuGrants,
    directoryIsProtected, directoryIsAssignablePerson, directoryAssignments, directoryConcurrent, directoryAddMembers,
    setRoleMenuChecked, ensureRoleMenuPathReadable } from './enterprise-directory.js';
import SysroleMenuPermissionRow from './components/DirectoryRolePermissionRow.vue';

export default {
    name: 'EnterpriseDirectory',
    components: {
        Connection, Refresh, VideoPlay, Plus, User, SysroleMenuPermissionRow,
        ElAlert, ElButton, ElCheckbox, ElCheckboxGroup, ElDatePicker, ElDialog, ElForm, ElFormItem,
        ElIcon, ElInput, ElOption, ElResult, ElSelect, ElSelectV2, ElTreeSelect,
        ElSkeleton, ElSwitch, ElTabPane, ElTable, ElTableColumn, ElTabs, ElTag
    },
    data() {
        return {
            tableName: '', hostScope: '', phone: false, unsubscribeContext: null,
            visible: false, initializing: false, busy: false, sectionLoading: false, error: '', bootstrap: null, themeMode: 'light',
            section: 'directory', target: '', selectedKind: 'User', page: 1, rows: [], plans: [], selection: [],
            directorySearch: '', appliedDirectorySearch: '', adoptionSearch: '', managedOnly: false,
            adoptionRequestIds: new Map(),
            roots: { User: [], Department: [], Job: [] }, roleCatalog: { Roles: [], Menus: [], Limits: [] },
            rootRequests: {}, loadedRoots: {}, openGeneration: 0,
            picker: { page: 1, rows: [], search: '', department: '', loading: false, generation: 0 },
            memberSearch: '', appliedMemberSearch: '', hasMore: false, submitted: 0,
            assignmentRoles: {}, assignmentRoleRequests: {}, assignmentRoleErrors: {},
            assignmentPeople: [], assignmentError: '', assignmentResults: [], assignmentRequestIds: new Map(),
            currentPlan: null, resolutionRows: [], reviewVisible: false, editVisible: false, editTitle: '',
            editType: '', editing: null, form: {}, password: '', generation: 0, formRequestId: '',
            editContext: null,
            roleTab: 'menu', roleTree: [], roleParents: {}, roleTables: [], rolePermissionHash: '',
            roleMcp: { Enabled: false, Scope: 'Role', CanWrite: false, CanDelete: false },
            permissionLabels: { Read: '查看', Add: '新增', Edit: '修改', Del: '删除', Export: '导出', Import: '导入' },
            modeLabels: directoryModeLabels,
            sections: [
                { key: 'directory', label: '统一目录', icon: markRaw(Files) },
                { key: 'adoption', label: '系统纳管', icon: markRaw(OfficeBuilding) },
                { key: 'members', label: '系统成员', icon: markRaw(User) },
                { key: 'jobs', label: '岗位授权', icon: markRaw(Postcard) },
                { key: 'changes', label: '同步与恢复', icon: markRaw(Switch) }
            ],
            kindTitles: { User: '系统帐号', Department: '组织机构', Job: '岗位管理', Role: '角色管理', Tenant: 'SaaS 引擎' },
            objectTitles: { User: '人员', Department: '组织', Job: '岗位', Role: '角色' },
            changeLabels: { Pending: '待同步', Running: '同步中', Succeeded: '已完成', Failed: '待恢复', Conflict: '待核对', Superseded: '已被新版本替代' }
        };
    },
    computed: {
        kind() { return directoryKind(this.tableName); },
        owner() { return this.bootstrap?.Actor?.Owner || ''; },
        supportsLifecycle() { return Number(this.bootstrap?.LifecycleVersion) >= 2; },
        pagedDirectory() { return Number(this.bootstrap?.DirectoryPaging) === 1; },
        departmentTree() { return directoryDepartmentTree(this.roots.Department); },
        parentTree() { return directoryDepartmentTree(this.roots.Department, this.editing?.Id); },
        selectedIds() { return new Set(this.form.SourceUserIds || []); },
        pageSelected() { return this.picker.rows.length > 0 && this.picker.rows.every(item => this.selectedIds.has(item.Id)); },
        assignmentIssues() { return this.assignmentResults.filter(item => !['added', 'existing'].includes(item.status)); },
        systems() { return this.bootstrap?.Tenants || []; },
        managedSystems() { return this.systems.filter(system => this.policy(system.OsClient)?.Mode === 'Managed'); },
        filteredSystems() {
            const keyword = this.adoptionSearch.trim().toLowerCase();
            return this.systems.filter(system => (!this.managedOnly || this.policy(system.OsClient)?.Mode === 'Managed')
                && (!keyword || this.systemLabel(system.OsClient).toLowerCase().includes(keyword)));
        },
        tableMaxHeight() { return this.phone ? '56dvh' : 'min(57dvh, 540px)'; },
        peopleById() { return new Map([...this.assignmentPeople, ...this.roots.User].map(person => [person.Id, person])); },
        jobsById() { return new Map(this.roots.Job.map(job => [job.Id, job])); },
        assignablePeople() {
            return [...this.peopleById.values()].filter(directoryIsAssignablePerson);
        },
        requiresExplicitAssignmentRoles() {
            return this.form.SourceUserIds?.some(id => directoryIsProtected(this.peopleById.get(id))) || false;
        },
        allTargetsSelected() { return this.managedSystems.length > 0 && this.form.Targets?.length === this.managedSystems.length; },
        partlySelectedTargets() { return Boolean(this.form.Targets?.length) && !this.allTargetsSelected; },
        canSubmitAssignment() {
            return Boolean(!this.picker.loading && this.form.SourceUserIds?.length && this.form.Targets?.length
                && this.form.Targets.every(target => this.assignmentRoles[target] && !this.assignmentRoleErrors[target]
                    && (!this.requiresExplicitAssignmentRoles || this.form.RolesBySystem[target]?.length)));
        },
        assignmentSummary() {
            const count = status => this.assignmentResults.filter(result => result.status === status).length;
            return `新添加 ${count('added')} 条 · 已有 ${count('existing')} 条 · 待处理 ${count('failed') + count('unknown') + count('disabled')} 条`;
        },
        assignmentFinished() {
            return this.assignmentResults.length > 0 && this.assignmentResults.every(result => ['added', 'existing'].includes(result.status));
        },
        roleTableOptions() { return (this.roleCatalog.Tables || []).filter(table => table.CanRead !== false).map(table =>
            ({ value: table.Id, label: `${table.Description || table.Name} · ${table.Name}` })); }
    },
    mounted() {
        this.unsubscribeContext = subscribeContext(context => {
            const table = String(context.dialogData?.TableName || 'sys_user');
            const scope = `${context.osClient}:${context.currentUser?.Id || ''}`;
            this.phone = (context.hostViewport?.width || window.innerWidth) < 768;
            this.themeMode = context.themeMode;
            if (this.tableName === table && this.hostScope === scope) return;
            this.hostScope = scope;
            this.tableName = table;
            this.openGeneration++;
            this.generation++;
            this.initializing = false;
            this.editVisible = false;
            this.reviewVisible = false;
            this.password = '';
            if (context.osClient && directoryKind(table)) this.open(context.dialogData?.SelectedRows);
        });
    },
    beforeUnmount() { this.unsubscribeContext?.(); this.generation++; this.openGeneration++; this.password = ''; },
    deactivated() {
        this.visible = false;
        this.editVisible = false;
        this.reviewVisible = false;
    },
    watch: {
        visible(value) {
            if (!value) {
                this.generation++;
                this.openGeneration++;
                this.initializing = false;
                this.password = '';
            }
        },
        editVisible(value) { if (!value) { this.formRequestId = ''; this.password = ''; } }
    },
    methods: {
        notify(message, success = true) {
            ElMessage({ message, type: success ? 'success' : 'error' });
        },
        async confirm(message, title) {
            try {
                await ElMessageBox.confirm(message, title, {
                    type: 'warning', confirmButtonText: '确认', cancelButtonText: '取消',
                    customClass: this.themeMode === 'dark' ? 'mci-directory-theme-dark' : ''
                });
                return true;
            } catch { return false; }
        },
        async call(Action, params = {}) {
            const result = await configureV8().ApiEngine.Run('platform-enterprise-directory',
                { Action, ...(Action === 'Bootstrap' ? { Compact: true } : {}), ...params, RequestId: params.RequestId || directoryRequestId() });
            if (result?.Code !== 1) throw new Error(result?.Msg || '企业目录操作未完成。');
            return result.Data;
        },
        async guarded(operation) {
            this.busy = true;
            this.error = '';
            try { return await operation(); }
            catch (error) { this.error = error.message || '操作未完成，请刷新核对。'; this.notify(this.error, false); }
            finally { this.busy = false; }
        },
        async open(selectedRows = []) {
            if (this.busy || this.initializing || this.editVisible) return;
            const generation = ++this.openGeneration;
            this.generation++;
            this.visible = true;
            this.initializing = true;
            this.error = '';
            this.bootstrap = null;
            this.rows = [];
            this.plans = [];
            this.selection = [];
            this.directorySearch = '';
            this.appliedDirectorySearch = '';
            this.memberSearch = this.appliedMemberSearch = '';
            this.adoptionSearch = '';
            this.adoptionRequestIds.clear();
            this.managedOnly = false;
            this.page = 1;
            this.clearLookups();
            this.assignmentPeople = [];
            const batch = Array.isArray(selectedRows) && selectedRows.length && this.kind === 'User';
            const bootstrapRequest = this.call('Bootstrap');
            let initialRead;
            if (!batch && ['User', 'Department', 'Job'].includes(this.kind)) {
                initialRead = this.call('Read', { Kind: this.kind, Page: 1 }).then(
                    data => ({ data }), error => ({ error })
                );
            }
            try {
                const bootstrap = await bootstrapRequest;
                if (generation !== this.openGeneration || !this.visible) return;
                this.bootstrap = bootstrap;
                this.selectedKind = this.kind === 'Tenant' ? 'User' : this.kind;
                this.section = batch ? 'members' : this.kind === 'Tenant' ? 'adoption' : 'directory';
                this.target = this.selectedKind === 'Role' ? this.managedSystems[0]?.OsClient || '' : this.owner;
                this.initializing = false;
                if (!bootstrap.Actor.IsMaster || !bootstrap.Actor.Administrator || !bootstrap.Actor.Installed) return;
                const section = this.loadSection({ loadLabels: !batch, initialRead });
                if (batch) await this.addMember(selectedRows, false);
                await section;
            } catch (error) {
                if (generation === this.openGeneration) this.error = error.message;
            } finally {
                if (generation === this.openGeneration) this.initializing = false;
            }
        },
        clearLookups() {
            this.roots = { User: [], Department: [], Job: [] };
            this.loadedRoots = {};
            this.rootRequests = {};
            this.assignmentRoles = {};
            this.assignmentRoleRequests = {};
            this.assignmentRoleErrors = {};
        },
        policy(target) { return this.bootstrap?.Policies?.find(item => item.TargetOsClient === target); },
        systemLabel(target) {
            const system = this.systems.find(item => item.OsClient === target);
            const name = system?.SysTitle || system?.SysName || system?.Name || system?.Title;
            return name && name !== target ? `${name} · ${target}` : target;
        },
        loadRoot(kind) {
            if (this.loadedRoots[kind]) return Promise.resolve(this.roots[kind]);
            if (this.rootRequests[kind]) return this.rootRequests[kind];
            const requests = this.rootRequests;
            const owner = this.owner;
            const request = (async () => {
                const records = [];
                for (let page = 1; page <= 100; page++) {
                    const response = await this.call('Read', { Target: owner, Kind: kind, Page: page });
                    records.push(...response.Rows);
                    if (requests !== this.rootRequests || !this.visible) return [];
                    this.roots[kind] = records.slice();
                    if (response.Rows.length < 100) {
                        this.loadedRoots[kind] = true;
                        return records;
                    }
                }
                throw new Error('目录选项超过单次安全范围，请分片核对。');
            })().finally(() => { delete requests[kind]; });
            requests[kind] = request;
            return request;
        },
        loadRoots(kinds = ['User', 'Department', 'Job']) {
            return Promise.all(kinds.map(kind => this.loadRoot(kind)));
        },
        invalidateRoot(kind) {
            delete this.loadedRoots[kind];
            this.rootRequests = {};
        },
        async refresh() {
            await this.guarded(async () => {
                this.bootstrap = await this.call('Bootstrap');
                this.clearLookups();
                await this.loadSection();
            });
        },
        switchSection(section) {
            if (section === this.section || this.busy) return;
            this.section = section;
            this.reloadScope();
        },
        showSync(target) {
            this.target = target;
            this.switchSection('changes');
        },
        memberAccess(member) {
            if (Number(member.Enabled) !== 1) return '停用';
            if (!member.ExpiresTime) return '已授权';
            const expires = Date.parse(member.ExpiresTime);
            if (!Number.isFinite(expires)) return '待核对';
            return expires <= Date.now() ? '已到期' : '已授权';
        },
        reloadScope() { this.page = 1; return this.loadSection(); },
        applyDirectorySearch() {
            this.appliedDirectorySearch = this.directorySearch.trim();
            return this.reloadScope();
        },
        async loadSection({ loadLabels = true, initialRead } = {}) {
            const generation = ++this.generation;
            this.error = '';
            this.rows = [];
            this.sectionLoading = true;
            try {
                let response;
                if (this.section === 'adoption') {
                    const plans = this.pagedDirectory ? [] : await this.call('Plans');
                    if (generation === this.generation) this.plans = plans;
                    return;
                }
                if (this.section === 'directory') {
                    if (this.selectedKind === 'Role' && (!this.target || this.target === this.owner)) {
                        this.target = this.managedSystems[0]?.OsClient || '';
                        if (!this.target) { this.rows = []; this.roleCatalog = { Roles: [], Menus: [], Limits: [] }; return; }
                    }
                    if (initialRead) {
                        const result = await initialRead;
                        if (result.error) throw result.error;
                        response = result.data;
                    } else {
                        const parameters = { Target: this.target || this.owner, Kind: this.selectedKind, Page: this.page };
                        if (this.appliedDirectorySearch) parameters.Search = this.appliedDirectorySearch;
                        response = await this.call('Read', parameters);
                    }
                    if (generation !== this.generation) return;
                    this.rows = response.Rows;
                    if (response.RoleCatalog) this.roleCatalog = response.RoleCatalog;
                    return;
                }
                if (!this.target || this.target === this.owner) this.target = this.managedSystems[0]?.OsClient || '';
                if (!this.target) { this.rows = []; return; }
                const section = this.section;
                if (this.pagedDirectory) {
                    const result = await this.call('Browse', { Section: section, Target: this.target, Page: this.page,
                        Search: section === 'members' ? this.appliedMemberSearch : '' });
                    if (generation !== this.generation) return;
                    this.rows = result.Rows;
                    this.hasMore = result.HasMore;
                    return;
                }
                const listings = this.call({ members: 'Members', jobs: 'JobGrants', changes: 'Changes' }[section], { Target: this.target });
                const kind = section === 'members' ? 'User' : section === 'jobs' ? 'Job' : '';
                if (kind && loadLabels) this.loadRoot(kind).catch(error => {
                    if (generation === this.generation) this.error = error.message;
                });
                response = await listings;
                if (generation !== this.generation) return;
                this.rows = response;
            } catch (error) { if (generation === this.generation) this.error = error.message; }
            finally { if (generation === this.generation) this.sectionLoading = false; }
        },
        kindChanged() {
            this.page = 1;
            if (this.selectedKind === 'Role' && this.target === this.owner) this.target = this.managedSystems[0]?.OsClient || '';
            this.loadSection();
        },
        changePage(delta) { this.page += delta; this.loadSection(); },
        protectedRecord: directoryIsProtected,
        memberName(row) {
            return row.SourceAccount ? `${row.SourceName || row.SourceAccount} · ${row.SourceAccount}` : this.personName(row.SourceUserId);
        },
        personName(id) {
            const person = this.peopleById.get(id);
            return person ? `${person.Name || person.Account} · ${person.Account}` : this.loadedRoots.User ? '人员已不在当前目录' : id;
        },
        jobName(id) { return this.jobsById.get(id)?.JobName || (this.loadedRoots.Job ? '岗位已不在当前目录' : id); },
        sourceOptions(kind, candidates = []) {
            const options = new Map(candidates.map(item => [item.Id, item]));
            for (const item of this.roots[kind] || []) options.set(item.Id, { Id: item.Id,
                Label: item.Name || item.JobName || item.Account });
            return [...options.values()];
        },
        async syncDepartments(target) {
            if (!await this.confirm(`将企业组织树同步至 ${this.systemLabel(target)}。只建立组织映射，人员和岗位由原系统管理。`, '仅同步组织架构')) return;
            await this.guarded(async () => {
                let created = 0;
                for (let page = 1; ; page++) {
                    const result = await this.call('SyncDepartments', { Target: target, Page: page });
                    created += result.Created;
                    if (!result.HasMore) break;
                }
                this.notify(`已新增 ${created} 个组织，已关联组织由同步任务持续更新。`);
            });
        },
        async inspect(target) {
            await this.guarded(async () => {
                if (this.pagedDirectory) this.plans = await this.call('Plans', { Target: target, PreparingOnly: true });
                const preparing = this.plans.find(plan => plan.TargetOsClient === target && plan.Status === 'Preparing');
                if (preparing) return this.review(preparing);
                const plan = await this.call('Plan', { Target: target });
                this.plans.push(plan);
                await this.review(plan);
            });
        },
        async reloadAdoption() {
            [this.bootstrap, this.plans] = await Promise.all([this.call('Bootstrap'), this.pagedDirectory ? [] : this.call('Plans')]);
        },
        async adoptSystems(systems) {
            if (this.busy) return;
            const targets = systems.map(system => system.OsClient)
                .filter(target => !['Managed', 'Detaching'].includes(this.policy(target)?.Mode));
            if (!targets.length) return;
            if (!await this.confirm(`将以下系统纳入企业统一管理：${targets.map(target => this.systemLabel(target)).join('、')}。未绑定的存量记录保留在原系统。`, '确认纳管')) return;
            await this.guarded(async () => {
                const results = await directoryConcurrent(targets, async target => {
                    if (!this.adoptionRequestIds.has(target)) this.adoptionRequestIds.set(target, directoryRequestId());
                    try {
                        const result = await this.call('Adopt', { Target: target, RequestId: this.adoptionRequestIds.get(target) });
                        return { target, ready: result.Ready, message: result.Message };
                    } catch (error) {
                        return { target, ready: false, message: error.message };
                    }
                });
                await this.reloadAdoption();
                const pending = results.filter(result => !result.ready && this.policy(result.target)?.Mode !== 'Managed');
                if (pending.length) {
                    this.error = pending.map(item => `${this.systemLabel(item.target)}：${item.message}`).join('；');
                    this.notify(this.error, false);
                } else {
                    this.notify(`已纳管 ${results.length} 套系统。`);
                }
            });
        },
        async review(plan) {
            if (plan.Status === 'Preparing') {
                this.notify(`接入准备正在后台执行，请在任务中心查看进度。任务：${plan.PreparationTaskId || '正在登记'}；完成后刷新本页继续。`);
                return;
            }
            if (plan.Status === 'Prepared') return this.guarded(() => this.activate(plan));
            try { await this.loadRoots(); }
            catch (error) { this.error = error.message; return; }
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
                    this.notify('接入准备任务已创建，可在通知中心查看进度，完成后在本页继续启用。');
                    this.plans = await this.call('Plans');
                    return;
                }
                this.clearLookups();
                await this.activate(prepared);
            });
        },
        async activate(plan) {
            if (!await this.confirm(`启用 ${plan.TargetOsClient} 的统一目录后，受管人员需使用统一身份重新登录。确认已核对身份、原权限和登录条件后继续。`, '启用统一管理')) return;
            const result = await this.call('Activate', { PlanId: plan.Id, LoginVerified: true });
            if (!result.Ready) {
                this.error = result.Message;
                this.notify(result.Message, false);
            } else this.notify('系统已纳入统一管理，原 Id 与既有权限保留。');
            await this.reloadAdoption();
        },
        async reconcile() {
            await this.guarded(async () => {
                const target = this.target;
                await this.call('QueueSync', { Target: target });
                const result = await this.call('RunSync', { Target: target });
                this.notify(`本批完成 ${result.Succeeded} 条，${result.Conflicts || 0} 条冲突，${result.Failed - (result.Conflicts || 0)} 条待恢复。`, result.Failed === 0);
                await this.loadSection();
            });
        },
        async retireRole(record) {
            await this.guarded(async () => {
                const snapshot = this.supportsLifecycle ? await this.call('ReadForEdit', { Target: this.target, Kind: 'Role', Id: record.Id }) : null;
                if (!await this.confirm(`退役“${snapshot?.Row.Name || record.Name}”后，将回收此系统的直接和岗位授权，并保留历史记录。`, '退役应用角色')) return;
                await this.call('RetireRole', { Target: this.target, Id: record.Id, ExpectedHash: snapshot?.Hash || await directoryHash(record) });
                await this.loadSection();
                this.notify('角色已退役，授权回收已进入同步队列。');
            });
        },
        async resumeWorker() {
            await this.guarded(async () => { await this.call('ResumeWorker'); this.notify('自动同步任务已确认。'); });
        },
        async edit(record) {
            await this.guarded(async () => {
                const kind = this.selectedKind;
                const target = this.target;
                if (record.Id && target !== this.owner && kind !== 'Role' && !this.supportsLifecycle)
                    throw new Error('请更新吾码 API，或切换到企业统一目录后修改共享资料。');
                const snapshot = record.Id && this.supportsLifecycle
                    ? await this.call('ReadForEdit', { Target: target, Kind: kind, Id: record.Id }) : null;
                const row = snapshot?.Row || record;
                if (row.Id && this.protectedRecord(row)) throw new Error('系统保护帐号或角色请在其原菜单维护。');
                if (snapshot?.RoleCatalog) this.roleCatalog = snapshot.RoleCatalog;
                if (snapshot?.Scope !== 'Local' && (kind === 'User' || kind === 'Department'))
                    await this.loadRoots(kind === 'User' ? ['Department', 'Job'] : ['Department']);
                this.editContext = snapshot;
                this.formRequestId = '';
                await this.openRowEditor(row);
            });
        },
        async openRowEditor(record) {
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
                this.rolePermissionHash = this.editContext?.PermissionHash || await directoryHash(limits);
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
                this.editType = 'member'; this.editing = record; this.editTitle = `系统授权 · ${this.memberName(record)}`;
                this.form = { RoleIds: directoryIds(record.RoleIdsJson), Enabled: Number(record.Enabled) === 1, ExpiresTime: record.ExpiresTime || '' };
                this.editVisible = true;
            });
        },
        async removeMember(member) {
            if (this.busy) return;
            const target = this.target;
            if (!await this.confirm(`移出“${this.memberName(member)}”后，将停止此帐号访问 ${this.systemLabel(target)}。保留帐号和业务记录。如需重新独立登录，由子系统管理员设置新密码并启用。`, '移出系统成员')) return;
            await this.guarded(async () => {
                await this.call('RemoveMember', { Target: target, Id: member.Id, ExpectedRevision: member.Revision });
                await this.loadSection();
                this.notify('成员已移出，帐号与业务记录已保留。');
            });
        },
        async loadPicker(page = 1, all = false) {
            const picker = this.picker;
            const generation = ++picker.generation;
            const current = () => this.picker === picker && generation === picker.generation && this.editVisible;
            picker.loading = true;
            this.assignmentError = '';
            try {
                const query = { Kind: 'User', Target: this.owner, Picker: true, Search: picker.search.trim(),
                    Departments: directoryDepartmentIds(this.departmentTree, picker.department) };
                const selected = [];
                for (let next = page; ; next++) {
                    const result = await this.call('Read', { ...query, Page: next });
                    if (!current()) return;
                    const people = result.Rows.filter(directoryIsAssignablePerson);
                    if (!all) {
                        picker.rows = people;
                        picker.page = page;
                        picker.hasMore = result.Rows.length === 100;
                        break;
                    }
                    selected.push(...people);
                    if (result.Rows.length < 100) break;
                }
                if (all) this.choosePeople(selected, true);
            } catch (error) { if (current()) this.assignmentError = error.message; }
            finally { if (current()) picker.loading = false; }
        },
        choosePeople(people, checked) {
            const selected = new Map(this.assignmentPeople.filter(item => this.selectedIds.has(item.Id)).map(item => [item.Id, item]));
            for (const person of people) {
                if (checked) selected.set(person.Id, person);
                else selected.delete(person.Id);
            }
            this.assignmentPeople = [...selected.values()];
            this.form.SourceUserIds = [...selected.keys()];
        },
        async addMember(selectedRows = [], useCurrentTarget = true) {
            const selected = Array.isArray(selectedRows) ? selectedRows : [];
            this.assignmentPeople = selected;
            const sourceIds = [...new Set(selected.filter(directoryIsAssignablePerson).map(person => person.Id))];
            if (selected.length && !sourceIds.length) {
                this.notify('请选择启用的人员帐号。内置管理员需留在原系统。', false);
                return;
            }
            const targets = useCurrentTarget && this.managedSystems.some(system => system.OsClient === this.target) ? [this.target] : [];
            this.editType = 'new-member';
            this.editing = null;
            this.editTitle = '添加企业成员';
            this.assignmentError = sourceIds.length < selected.length ? '所选人员中有内置管理员或停用帐号，已保留其余人员。' : '';
            this.assignmentResults = [];
            this.assignmentRequestIds = new Map();
            this.form = { SourceUserIds: sourceIds, Targets: targets, RolesBySystem: {} };
            this.editVisible = true;
            const form = this.form;
            this.submitted = 0;
            this.picker = { page: 1, rows: [], search: '', department: '', loading: false, generation: 0 };
            if (this.pagedDirectory) {
                void this.loadPicker();
                this.loadRoot('Department').catch(error => { if (this.form === form) this.assignmentError = error.message; });
            } else this.loadRoot('User').catch(error => {
                if (this.form === form && this.editVisible) this.assignmentError = error.message;
            });
            await this.loadAssignmentRoles();
        },
        selectAllTargets(checked) {
            this.form.Targets = checked ? this.managedSystems.map(system => system.OsClient) : [];
            return this.loadAssignmentRoles();
        },
        async loadAssignmentRoles() {
            const requests = this.assignmentRoleRequests;
            const targets = this.form.Targets.filter(target => !this.assignmentRoles[target] && !requests[target]);
            for (const target of targets) requests[target] = true;
            await directoryConcurrent(targets, async target => {
                delete this.assignmentRoleErrors[target];
                try {
                    const roles = [];
                    for (let page = 1; page <= 100; page++) {
                        if (requests !== this.assignmentRoleRequests || !this.editVisible) return;
                        const response = await this.call('Read', { Kind: 'Role', Target: target, Page: page, Picker: true });
                        if (requests !== this.assignmentRoleRequests || !this.editVisible) return;
                        if (response.RoleCatalog?.Roles) {
                            roles.push(...response.RoleCatalog.Roles);
                            break;
                        }
                        roles.push(...response.Rows);
                        if (response.Rows.length < 100) break;
                        if (page === 100) throw new Error('角色超过单次处理上限。');
                    }
                    this.assignmentRoles[target] = roles.filter(role => !directoryIsProtected(role));
                } catch (error) {
                    if (requests === this.assignmentRoleRequests) this.assignmentRoleErrors[target] = error.message;
                } finally { delete requests[target]; }
            });
        },
        async saveAssignment() {
            if (!this.canSubmitAssignment) return;
            const assignments = directoryAssignments(this.form.SourceUserIds, this.form.Targets, this.form.RolesBySystem, this.managedSystems);
            if (!await this.confirm(`将 ${this.form.SourceUserIds.length} 人添加到 ${assignments.length} 套系统：${assignments.map(item => this.systemLabel(item.target)).join('、')}。已有成员保留当前授权。`, '确认成员授权')) return;
            this.submitted = 0;
            this.assignmentResults = await directoryAddMembers(assignments, {
                batch: this.pagedDirectory,
                progress: count => { this.submitted += count; },
                call: this.call.bind(this),
                requestIdFor: (target, person) => {
                    const key = `${target}:${person}`;
                    if (!this.assignmentRequestIds.has(key)) this.assignmentRequestIds.set(key, directoryRequestId());
                    return this.assignmentRequestIds.get(key);
                }
            });
            this.notify(this.assignmentSummary, this.assignmentResults.every(result => ['added', 'existing'].includes(result.status)));
            if (this.section === 'members') await this.loadSection();
        },
        async prepareIndependentCredential(member) {
            await this.guarded(async () => {
                const target = this.target;
                const record = await this.call('ReadOne', { Target: target, Kind: 'User', Id: member.TargetUserId });
                if (!record?.Id) throw new Error('目标帐号已不存在，请刷新成员。');
                this.editType = 'independent';
                this.editing = { ...member, CredentialTarget: target, LocalAccount: record.Account, ExpectedTargetHash: await directoryHash(record) };
                this.password = ''; this.editTitle = `预设退出密码 · ${this.systemLabel(target)}`;
                this.editVisible = true;
            });
        },
        async editJobGrant(record = null) {
            await this.guarded(async () => {
                await Promise.all([this.readRoleCatalog(), this.loadRoot('Job')]);
                this.editType = 'grant'; this.editing = record; this.editTitle = '岗位应用角色';
                this.form = { SourceJobId: record?.SourceJobId || '', RoleIds: directoryIds(record?.RoleIdsJson), Enabled: record ? Number(record.Enabled) === 1 : true };
                this.editVisible = true;
            });
        },
        async saveEdit() {
            if (this.busy) return;
            await this.guarded(async () => {
                if (this.editType === 'new-member') return this.saveAssignment();
                this.formRequestId ||= directoryRequestId();
                if (this.editType === 'password') {
                    if (!this.password) throw new Error('请输入新密码。');
                    const subject = { Target: this.owner, Kind: 'User', Id: this.editing.Id };
                    try {
                        const previous = await this.call('ReadOne', subject);
                        const response = await configureV8().ApiEngine.Run('platform-sys-user-admin', {
                            Action: 'UptSysUser', Id: this.editing.Id, Pwd: this.password
                        });
                        if (response?.Code !== 1) throw new Error(response?.Msg || '密码未更新。');
                        const updated = await this.call('ReadOne', subject);
                        if (!updated || !(Number(updated.PwdRevision) > Number(previous?.PwdRevision || 0)))
                            throw new Error('未确认统一密码版本已更新。请核对主库系统帐号和 API 版本。');
                    } finally { this.password = ''; }
                } else if (this.editType === 'independent') {
                    if (!this.password) throw new Error('请输入退出纳管后使用的密码。');
                    try {
                        const result = await this.call('StageIndependentCredential', { Target: this.editing.CredentialTarget, Id: this.editing.Id,
                            ExpectedRevision: this.editing.Revision, ExpectedHash: this.editing.ExpectedTargetHash,
                            Password: this.password });
                        if (!result?.IndependentCredentialReady) throw new Error('预设密码未确认保存，请刷新后重新核对。');
                    } finally { this.password = ''; }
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
                    const local = this.editContext?.Scope === 'Local';
                    if (this.selectedKind === 'User') {
                        patch = { Name: this.form.Name, Email: this.form.Email || '', Phone: this.form.Phone || '' };
                        if (!local) {
                            const department = this.roots.Department.find(item => item.Id === this.form.DeptId);
                            Object.assign(patch, { DeptId: this.form.DeptId || '', DeptName: department?.Name || '',
                                Jobs: JSON.stringify(this.form.JobIds), State: this.form.Enabled ? 1 : 2 });
                        }
                        if (!this.editing.Id) {
                            if (!this.form.Account) throw new Error('请填写企业账号。');
                            patch.Account = this.form.Account;
                        }
                    } else if (this.selectedKind === 'Job') patch = { JobName: this.form.Name };
                    else if (this.selectedKind === 'Department') patch = local ? { Name: this.form.Name }
                        : { Name: this.form.Name, ParentId: this.form.ParentId || '' };
                    else patch = { Name: this.form.Name, Remark: this.form.Remark || '',
                        BaseLimit: JSON.stringify(this.form.BaseLimits || []), DeptIds: JSON.stringify(this.form.DepartmentIds || []) };
                    const roleDetails = this.selectedKind === 'Role' && this.target !== this.owner
                        ? { Menu: directoryMenuGrants(this.roleTree), Mcp: this.roleMcp,
                            Table: this.roleTables.map(grant => ({ Id: grant.Id, Permission: JSON.stringify(grant.Permissions) })) } : null;
                    const action = roleDetails ? 'SaveRole' : this.editContext?.Scope === 'Local' ? 'SaveLocal' : 'SaveSource';
                    const saved = await this.call(action, {
                        RequestId: this.formRequestId,
                        Target: this.editContext?.Target || this.target, Kind: this.selectedKind, Id: this.editing.Id, Patch: patch,
                        ExpectedHash: this.editContext?.Hash || (this.editing.Id ? await directoryHash(this.editing) : ''), RoleDetails: roleDetails,
                        ExpectedPermissionHash: this.rolePermissionHash
                    });
                    this.invalidateRoot(this.selectedKind);
                    if (this.selectedKind === 'User' && !this.editing.Id) {
                        this.editing = saved.Row;
                        this.editType = 'password';
                        this.password = '';
                        this.formRequestId = '';
                        this.editTitle = `设置统一密码 · ${saved.Row.Name || saved.Row.Account}`;
                        this.notify('人员已创建，请设置统一密码，再添加需要访问的系统。');
                        await this.loadSection();
                        return;
                    }
                }
                this.editVisible = false;
                this.formRequestId = '';
                this.notify(this.editType === 'password' ? '统一密码已更新，关联子系统登录使用新密码。'
                    : this.editType === 'independent' ? '预设密码已保存，将在系统退出纳管后使用。'
                    : this.editContext?.Scope === 'Local' ? '本地资料已保存。' : '已保存。');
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
                if (preview.LifecycleVersion >= 2) {
                    if (!await this.confirm(`退出 ${this.systemLabel(target)} 后保留帐号、角色与业务记录。${preview.TotalMembers} 名企业成员将依次处理：优先使用预设退出密码，其次移交可用的统一密码。其余帐号由子系统管理员按需启用并重置密码。`, '退出统一管理')) return;
                    const request = { Target: target, ExpectedRevision: preview.Revision, ExpectedHash: preview.ExitHash,
                        RequestId: preview.ExitRequestId || directoryRequestId(), AutoPrepare: true };
                    let remaining = Infinity;
                    try {
                        for (;;) {
                            const result = await this.call('Detach', request);
                            if (result.Completed) {
                                const summary = result.Summary || {};
                                this.notify(`已退出纳管。${summary.ExitPrepared || 0} 个帐号可独立登录，${summary.ExitReset || 0} 个需本地重置，${summary.ExitInactive || 0} 个保持停用或已不存在。`);
                                break;
                            }
                            if (!(result.Remaining >= 1 && result.Remaining < remaining))
                                throw new Error('还有帐号待处理，请从“继续退出”恢复。');
                            remaining = result.Remaining;
                        }
                    } finally { this.bootstrap = await this.call('Bootstrap'); }
                    return;
                }
                if (!preview.Readiness?.Ready) throw new Error(`还有 ${preview.Readiness?.Pending?.length || 0} 名成员未准备独立登录，请先在“系统成员”中处理。`);
                if (!await this.confirm(`退出 ${target} 前必须已经验证其独立登录方式。退出保留原记录与业务关联，并阻止旧同步任务继续写入。`, '退出统一管理')) return;
                await this.call('Detach', { Target: target, ExpectedRevision: preview.Revision,
                    ExpectedHash: preview.ExitHash, IndependentLoginVerified: true });
                this.bootstrap = await this.call('Bootstrap');
            });
        },
        async abortDetach(target) {
            await this.guarded(async () => {
                if (this.supportsLifecycle && !(await this.call('DetachPlan', { Target: target })).CanAbort)
                    throw new Error('已有帐号完成独立登录交接，请点击“继续退出”。');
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
.mci-enterprise-directory { min-width: 0; padding: 10px; background: var(--mci-bg-card, var(--el-bg-color)); }
.mci-enterprise-directory > .mci-directory-title { margin-bottom: 8px; }
:global(.mci-directory-dialog.el-dialog), :global(.mci-directory-editor.el-dialog) {
    --el-dialog-padding-primary: 16px;
    max-height: 94dvh;
    overflow-y: auto;
}
:global(.mci-directory-editor.el-dialog > .el-dialog__footer) {
    background: var(--el-dialog-bg-color, var(--el-bg-color));
    border-color: var(--el-border-color-lighter);
}
:global(.mci-directory-editor.el-dialog > .el-dialog__header .el-dialog__headerbtn) {
    inset: 10px 10px auto auto;
    width: 36px;
    height: 36px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--mci-radius-sm, 6px);
    background: var(--el-fill-color-light);
}
.mci-directory-title .mci-directory-mark > .el-icon { margin: 0; }
.mci-directory-title, .mci-directory-section-head, .mci-directory-targets-head, .mci-directory-editor-footer {
    display: flex;
    align-items: center;
    gap: 10px;
}
.mci-directory-title h2, .mci-directory-section-head h3 { color: var(--mci-text-primary, var(--el-text-color-primary)); margin: 0; }
.mci-directory-title h2 { font-size: 16px; font-weight: 650; }
.mci-directory-title p { margin: 3px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
.mci-directory-mark {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    font-size: 18px;
    border-radius: var(--mci-radius-sm, 8px);
    color: var(--mci-text-link, var(--el-color-primary));
    background: var(--el-color-primary-light-9);
}
.enterprise-directory-workspace {
    container-type: inline-size;
    color: var(--mci-text-primary, var(--el-text-color-primary));
    min-height: min(410px, 57dvh);
}
.mci-directory-layout {
    display: grid;
    grid-template-columns: 128px minmax(0, 1fr);
    gap: 10px;
}
.mci-directory-nav {
    display: flex;
    flex-direction: column;
    align-self: start;
    gap: 4px;
    padding: 6px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--mci-radius-sm, 8px);
    background: var(--mci-surface-muted, var(--el-fill-color-light));
}
.mci-directory-nav button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid transparent;
    border-radius: var(--mci-radius-xs, 6px);
    color: var(--el-text-color-regular);
    background: transparent;
    font-size: 13px;
    white-space: nowrap;
    cursor: pointer;
}
.mci-directory-nav button:hover { background: var(--el-fill-color); }
.mci-directory-nav button[aria-current="page"] {
    font-weight: 600;
    color: var(--mci-text-link, var(--el-color-primary));
    border-color: var(--el-color-primary-light-7);
    background: var(--el-color-primary-light-9);
}
.mci-directory-nav button:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
.mci-directory-content { min-width: 0; }
.mci-directory-section-head { justify-content: space-between; min-height: 34px; padding-bottom: 6px; }
.mci-directory-section-head h3 { font-size: 15px; font-weight: 650; }
.mci-directory-content :deep(.el-table) { border: 1px solid var(--el-border-color-light); border-radius: var(--mci-radius-sm, 8px); }
.mci-directory-content :deep(.el-table th.el-table__cell) { background: var(--el-fill-color-light); }
.mci-directory-skeleton { padding: 8px 4px; }
.enterprise-directory-filters,.enterprise-directory-footer,.enterprise-directory-pagination {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
}
.enterprise-directory-filters { margin: 5px 0; }
.enterprise-directory-filters :deep(.el-form-item) { margin-bottom: 5px; margin-right: 12px; }
.enterprise-directory-filters :deep(.el-form-item__content) { width: 190px; min-width: 0; }
.enterprise-directory-filters .el-select { width: 100%; }
.enterprise-directory-filters :deep(.el-input) { flex: 1; min-width: 90px; }
.mci-directory-adoption-filters { display: flex; align-items: center; gap: 12px; margin-block: 8px; }
.mci-directory-adoption-filters .el-input { max-width: 240px; }
.enterprise-directory-footer,.enterprise-directory-pagination { margin: 6px 0; }
.mci-directory-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.mci-directory-actions :deep(.el-button) { margin: 0; }
.mci-directory-note { margin: 6px 0 8px; font-size: 13px; line-height: 1.5; color: var(--el-text-color-regular); }
.mci-directory-member-list { display: grid; gap: 6px; }
.mci-directory-member {
    min-width: 0;
    padding: 7px 8px 0;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--mci-radius-sm, 6px);
    background: var(--el-bg-color);
}
.mci-directory-member-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.mci-directory-member-heading strong { overflow-wrap: anywhere; }
.mci-directory-member-actions { display: flex; flex-wrap: wrap; gap: 0 10px; }
.mci-directory-member-actions :deep(.el-button) { margin: 0; min-height: 44px; }
:is(.mci-enterprise-directory[data-theme="dark"], :global(.mci-directory-theme-dark)) {
    color-scheme: dark;
    --mci-bg-card: #1b222c;
    --mci-text-primary: #edf2f8;
    --mci-text-link: #94c7ff;
    --mci-surface-muted: #212b37;
    --el-bg-color: #1b222c;
    --el-bg-color-overlay: #1b222c;
    --el-bg-color-page: #141a22;
    --el-text-color-primary: #edf2f8;
    --el-text-color-regular: #d9e3f0;
    --el-text-color-secondary: #a9b7c8;
    --el-text-color-placeholder: #96a6ba;
    --el-text-color-disabled: #79899e;
    --el-disabled-bg-color: #232c38;
    --el-fill-color: #273341;
    --el-fill-color-light: #222d3a;
    --el-fill-color-lighter: #1f2936;
    --el-fill-color-blank: #19212b;
    --el-border-color: #506074;
    --el-border-color-light: #37475b;
    --el-border-color-lighter: #303f51;
    --el-border-color-extra-light: #2b394a;
    --el-color-primary: #2864a3;
    --el-color-primary-light-3: #316fae;
    --el-color-primary-dark-2: #1c4f8a;
    --el-color-primary-light-7: #3b5878;
    --el-color-primary-light-9: #233952;
    --el-color-success: #8cd6ad;
    --el-color-success-light-8: #335344;
    --el-color-success-light-9: #20382d;
    --el-color-info: #bdcbdc;
    --el-color-info-light-8: #455469;
    --el-color-info-light-9: #293545;
}
:global(.mci-directory-editor.mci-directory-theme-dark.el-dialog) {
    --el-dialog-bg-color: #1b222c;
}
.mci-enterprise-directory[data-theme="dark"] :deep(.el-button--primary.is-link) {
    color: var(--mci-text-link);
}
.enterprise-directory-footer > span { font-size: 12px; color: var(--el-text-color-secondary); }
.enterprise-directory-pagination { justify-content: flex-end; }
.enterprise-directory-pagination > span { margin-right: auto; }
.enterprise-directory-secondary { font-size: 12px; color: var(--el-text-color-secondary); }
.enterprise-directory-message { margin-bottom: 8px; }
.enterprise-directory-role-tree { max-height: 380px; overflow: auto; }
.enterprise-directory-table-grant { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--el-border-color-light); }
.mci-directory-editor-form :deep(.el-form-item) { margin-bottom: 10px; }
.mci-directory-targets {
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--mci-radius-sm, 8px);
    padding: 0 8px;
}
.mci-directory-targets-head { justify-content: space-between; padding: 3px 4px; }
.mci-directory-target {
    display: grid;
    grid-template-columns: minmax(155px, 1fr) minmax(0, 1.1fr);
    align-items: center;
    gap: 4px 8px;
    min-height: 38px;
    padding: 4px 6px;
    border-top: 1px solid var(--el-border-color-lighter);
}
.mci-directory-target.is-selected { background: var(--el-color-primary-light-9); }
.mci-directory-target :deep(.el-checkbox) { min-width: 0; margin-right: 0; }
.mci-directory-target :deep(.el-checkbox__label) { white-space: normal; overflow-wrap: anywhere; }
.mci-directory-batch { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.mci-directory-picker { display: grid; gap: 8px; align-content: start; min-width: 0; }
.mci-directory-picker-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.mci-directory-picker-bar > :first-child { margin-right: auto; }
.mci-directory-batch .mci-directory-targets { max-height: 440px; overflow: auto; }
.mci-directory-batch .mci-directory-assignment-results { grid-column: 1 / -1; }
@media (max-width: 900px) { .mci-directory-batch { grid-template-columns: minmax(0, 1fr); } }
.mci-directory-assignment-results {
    margin-top: 10px;
    padding: 9px 10px;
    background: var(--el-fill-color-light);
    border-radius: var(--mci-radius-sm, 8px);
}
.mci-directory-assignment-results p { margin: 6px 0 0; color: var(--el-text-color-regular); overflow-wrap: anywhere; }
.mci-directory-editor-footer { justify-content: end; flex-wrap: wrap; }
.mci-directory-editor-footer > span { margin-inline-end: auto; font-size: 12px; color: var(--el-text-color-secondary); }
.mci-directory-title .el-icon, .enterprise-directory-footer .el-icon, .mci-directory-section-head .el-icon { margin-inline-end: 4px; }
:deep(.el-form-item .el-select) { width: 100%; }
@container (max-width: 680px) {
    .mci-directory-layout { grid-template-columns: minmax(0, 1fr); gap: 6px; }
    .mci-directory-nav { flex-direction: row; overflow-x: auto; padding: 3px; }
    .mci-directory-nav button { min-height: 44px; padding-inline: 8px; flex: none; }
    .enterprise-directory-filters .el-form { width: 100%; }
    .enterprise-directory-filters :deep(.el-form-item) { display: flex; margin-right: 0; }
    .enterprise-directory-filters :deep(.el-form-item__content) { flex: 1; width: auto; }
}
@media (max-width: 767px) {
    :global(.el-overlay.mci-directory-overlay > .el-overlay-dialog) { padding: 0; }
    :global(.el-overlay.mci-directory-overlay .el-dialog.is-fullscreen) {
        --el-dialog-padding-primary: 8px;
        display: flex;
        flex-direction: column;
        width: 100% !important;
        max-width: 100%;
        max-height: 100dvh;
        height: 100dvh;
        border-radius: 0 !important;
        overflow-y: auto;
    }
    :global(.el-overlay.mci-directory-overlay .el-dialog.is-fullscreen > .el-dialog__header) {
        min-height: 54px;
        padding: 6px 58px 6px 8px;
        cursor: default;
    }
    :global(.el-overlay.mci-directory-overlay .el-dialog.is-fullscreen > .el-dialog__body) {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 8px;
    }
    :global(.mci-directory-editor.el-dialog.is-fullscreen > .el-dialog__header .el-dialog__headerbtn) {
        inset: 4px 6px auto auto;
        width: 44px;
        height: 44px;
    }
    .mci-directory-target { grid-template-columns: minmax(0, 1fr); padding-bottom: 5px; }
    .mci-directory-target :deep(.el-checkbox), .mci-directory-targets-head :deep(.el-checkbox) { min-height: 44px; }
    .mci-directory-editor-form :deep(.el-select__wrapper) { min-height: 44px; }
    .mci-directory-editor-footer :deep(.el-button) { height: auto; min-height: 44px !important; }
    .mci-directory-editor-footer { padding-bottom: env(safe-area-inset-bottom, 0px); }
}
</style>
