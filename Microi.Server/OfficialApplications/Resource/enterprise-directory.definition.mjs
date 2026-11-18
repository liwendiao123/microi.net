import { createHash } from 'node:crypto';

export const enterpriseDirectoryTables = {
    tenant: {
        title: '企业目录纳管系统',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', Mode: '管理模式', PolicyEpoch: '纳管版本',
            PolicyJson: '已核对管理规则', MappingJson: '接入映射快照', LastSyncTime: '最近同步时间',
            LastError: '最近异常', RuntimeType: '运行类型', RuntimeNetwork: '运行网络',
            ExitPlanHash: '退出预检摘要', ExitRequestId: '退出请求', ExitStartedTime: '退出开始时间'
        },
        indexes: [
            { columns: ['TargetOsClient', 'RuntimeType', 'RuntimeNetwork'], unique: true },
            { columns: ['DomainKey', 'Mode'], unique: false }
        ]
    },
    plan: {
        title: '企业目录接入计划',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', Status: '接入状态', PlanHash: '完整预检摘要',
            SnapshotJson: '已冻结目录与权限快照', ResolutionJson: '身份处置结果', SummaryJson: '接入预览',
            ActorId: '操作人', ExpiresTime: '预检到期时间', PreparationTaskId: '接入准备任务', ResolutionHash: '已冻结处置摘要'
        },
        indexes: [{ columns: ['TargetOsClient', 'Status', 'CreateTime'], unique: false }]
    },
    link: {
        title: '企业目录对象映射',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', Kind: '目录类型', SourceId: '企业记录',
            TargetId: '原系统记录', State: '映射状态', SourceHash: '源摘要', TargetHash: '目标回读摘要',
            ManagedFieldsJson: '受管字段', LastSyncTime: '最近同步时间'
        },
        indexes: [
            { columns: ['TargetOsClient', 'Kind', 'TargetId'], unique: true },
            { columns: ['Kind', 'SourceId', 'State'], unique: false }
        ]
    },
    membership: {
        title: '企业目录系统成员',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', SourceUserId: '企业人员',
            TargetUserId: '原系统人员', Enabled: '允许访问', RoleIdsJson: '明确授予的应用角色',
            JobIdsJson: '接入岗位快照', DepartmentIdsJson: '接入组织快照', AuthorizationSource: '授权来源',
            ExpiresTime: '授权到期时间', AdoptedCredentialRevision: '接入时本地凭据版本',
            IndependentCredentialRevision: '已验证独立凭据版本'
        },
        indexes: [
            { columns: ['TargetOsClient', 'TargetUserId'], unique: true },
            { columns: ['SourceUserId', 'Enabled'], unique: false }
        ]
    },
    change: {
        title: '企业目录同步变更',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', Status: '同步状态', Kind: '目录类型',
            SourceId: '企业记录', TargetId: '原系统记录', PayloadJson: '映射引用', PolicyRevision: '提交纳管版本',
            AttemptCount: '尝试次数', LeaseOwner: '当前执行者', LeaseUntil: '执行租约到期', LastError: '失败原因',
            RequestId: '幂等请求', ActorId: '发起人', ExpectedTargetHash: '提交目标摘要'
        },
        indexes: [
            { columns: ['TargetOsClient', 'Status', 'CreateTime'], unique: false },
            { columns: ['RequestId', 'TargetOsClient'], unique: false }
        ]
    },
    job_grant: {
        title: '企业岗位应用授权',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', SourceJobId: '企业岗位',
            RoleIdsJson: '应用角色', Enabled: '启用授权'
        },
        indexes: [{ columns: ['TargetOsClient', 'SourceJobId'], unique: true }]
    },
    audit: {
        title: '企业目录操作回执',
        fields: {
            TargetOsClient: '目标系统', DomainKey: '企业目录标识', Action: '操作类型', ActorId: '操作人',
            SubjectId: '操作对象', ResultJson: '脱敏结果', RequestId: '幂等请求'
        },
        indexes: [
            { columns: ['TargetOsClient', 'CreateTime'], unique: false },
            { columns: ['RequestId'], unique: false }
        ]
    }
};

const integerFields = new Set(['PolicyEpoch', 'PolicyRevision', 'AttemptCount', 'Enabled', 'AdoptedCredentialRevision', 'IndependentCredentialRevision']);
const digestFields = new Set(['SourceHash', 'TargetHash', 'PlanHash', 'ExpectedTargetHash', 'ExitPlanHash', 'ResolutionHash']);
const timeFields = new Set(['LastSyncTime', 'ExpiresTime', 'LeaseUntil', 'ExitStartedTime']);

export function enterpriseDirectoryManifest() {
    return {
        name: '企业统一目录协议资源',
        tables: Object.entries(enterpriseDirectoryTables).map(([kind, definition]) => ({
            name: `mci_enterprise_directory_${kind}`,
            description: definition.title,
            readPrimary: 1,
            formBanner: { enabled: false },
            tabs: [{ Id: 'protocol', Name: '协议状态', Sort: 10 }, { Id: 'details', Name: '执行与恢复', Sort: 20 }],
            fields: [
                { name: 'Revision', label: '记录版本', type: 'bigint', component: 'NumberText', tab: 'protocol', visible: 0, appVisible: 0 },
                { name: 'RuntimeType', label: '运行类型', type: 'varchar(100)', component: 'Text', tab: 'protocol', visible: 0, appVisible: 0 },
                { name: 'RuntimeNetwork', label: '运行网络', type: 'varchar(100)', component: 'Text', tab: 'protocol', visible: 0, appVisible: 0 },
                ...Object.entries(definition.fields).filter(([name]) => !['RuntimeType', 'RuntimeNetwork'].includes(name)).map(([name, label], index) => ({
                    name, label,
                    type: integerFields.has(name) ? 'bigint' : timeFields.has(name) ? 'varchar(25)' : ['SnapshotJson','SummaryJson','ResolutionJson','MappingJson'].includes(name)
                        ? 'longtext' : name.endsWith('Json') || name === 'LastError' ? 'mediumtext' : digestFields.has(name) ? 'varchar(64)' : 'varchar(100)',
                    component: integerFields.has(name) ? 'NumberText' : timeFields.has(name) ? 'DateTime' : name.endsWith('Json') || name === 'LastError' ? 'Textarea' : 'Text',
                    ...(name.endsWith('Json') || name === 'LastError' ? { formWidth: 24 } : {}),
                    tab: index < 7 ? 'protocol' : 'details',
                    visible: 0, appVisible: 0, sort: (index + 1) * 10
                }))
            ],
            indexes: definition.indexes.map((item, index) => ({
                name: `ix_ed_${kind}_${index}`,
                columns: [...new Set(['RuntimeType', 'RuntimeNetwork', ...item.columns])],
                unique: item.unique,
                purpose: item.unique ? '受控目录身份唯一，重复纳管和重试不能产生多重映射' : '目录同步、权限核对和审计的实际查询'
            }))
        })),
        modules: [],
        engines: [],
        permissions: []
    };
}

export function enterpriseDirectoryStableId(value) {
    return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

if (process.argv.includes('--manifest'))
    process.stdout.write(JSON.stringify({ manifest: enterpriseDirectoryManifest(), detail: 'summary' }));
