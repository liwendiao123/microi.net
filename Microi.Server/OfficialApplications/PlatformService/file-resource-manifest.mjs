// Owned by app.microi.sys-log. Native state authorizes routing; table rows are projections.
const field = (name, label, type = 'varchar(160)', component = 'Text', extra = {}) => ({ name, label, type, component, ...extra });
const table = (name, description, fields, indexes) => ({
  name, description, readPrimary: 1, v8Limit: false,
  fields: [field('Tenant', '租户', 'varchar(50)', 'Text', { readonly: true }), ...fields], indexes,
});
const fact = (name, label, type = 'varchar(64)', component = 'Text') => field(name, label, type, component, { readonly: true });

export const policyFields = [
  field('FileServerBakThresholdGiB', '备用分流阈值（GiB）', 'decimal(18,6)', 'NumberText', {
    defaultValue: '', description: '首次达到完整北京时间自然日可信响应字节下界后，持久保留NAS优先偏好；后续低流量不取消。1 GiB=1073741824字节。显式停用、权限和每个新版本副本校验仍有效。',
  }),
  field('FileServerBakWindowHours', '备用分流统计窗口（小时）', 'int', 'NumberText', {
    defaultValue: '24', description: '当前原生热点分流仅支持24小时完整北京时间自然日。历史榜单和不完整窗口不能冒充当前流量；备用绑定、阈值、原生副本与消费路径分别验收。',
  }),
  field('FileServerBakSizeMiB', '大文件分流阈值（MiB）', 'decimal(18,6)', 'NumberText', {
    defaultValue: '', description: '单文件严格超过此大小即进入NAS复制，无需等待流量；与完整日下载量阈值为或关系。100 MiB=104857600字节。留空或0关闭新的大小晋级；既有同源偏好持续，副本/ACL/版本校验及显式停用仍有效。需原生PublicResourceSizeQualification/1。',
  }),
];

export default {
  ownerAppId: 'app.microi.sys-log', protocol: 'ManagedFileResource/1',
  minimumNativeServerVersion: '8.7.12', historicalPublicObjectAction: 'PinHistoricalPublicObject',
  publicObjectVerifiedByteProof: ['VerifiedSha256', 'VerifiedSize'],
  runtimeRoutingEnabled: false, trustedCollectorsEnabled: false, replicaWorkersEnabled: false,
  nativeRuntimeProtocol: 'GenericPublicResourceRoutes/1', nativeCapabilityProbeRequired: true,
  publicAliasUrlProtocol: 'PublicSourceUrlRoutes/1', publicAliasDiscoveryIsAuthority: false,
  tables: [
    table('mci_file_offload_state', '原生热点分流签名持久状态（禁止普通目录代写）', [
      fact('Owner', '存储主租户', 'varchar(64)'), fact('StateKey', '原生状态键', 'varchar(512)'),
      fact('Revision', '原生并发修订', 'varchar(32)'), fact('Receipt', '原生签名回执', 'longtext', 'Textarea'),
    ], [{ name: 'ux_file_offload_state', columns: ['Owner', 'StateKey'], unique: true }]),
    table('mci_file_resource', '受管热点公开资源目录', [
      fact('ResourceKey', '稳定资源标识', 'varchar(120)'), field('Name', '资源名称'),
      fact('Kind', '资源类型', 'varchar(32)'), fact('AppId', '应用Id', 'varchar(36)'),
      fact('SourceFileId', '发布文件Id', 'varchar(36)'), fact('SourceTenant', '源租户', 'varchar(50)'), fact('SourceProvider', '主存储提供商', 'varchar(20)'),
      fact('ObjectKey', '公有对象键', 'varchar(1000)'), fact('ContentHash', '源SHA256'),
      fact('Size', '源字节数', 'bigint', 'NumberText'), fact('ContentType', '内容类型', 'varchar(128)'),
      fact('SourceRevision', '源版本摘要'), fact('AuthorityState', '源声明状态', 'varchar(24)'),
      fact('Visibility', '可见范围', 'varchar(12)'), field('Enabled', '纳入目录', 'int', 'Switch', { defaultValue: '1' }),
      fact('RowVersion', '并发版本', 'int', 'NumberText'),
    ], [{ name: 'ux_file_resource_key', columns: ['Tenant', 'ResourceKey'], unique: true }]),
    table('mci_file_traffic_window', '资源流量观测投影（不作为切流授权）', [
      fact('ResourceId', '资源Id', 'varchar(36)'), fact('VersionHash', '资源版本摘要'),
      fact('WindowStartUtc', '窗口起点UTC秒', 'bigint', 'NumberText'), fact('WindowEndUtc', '窗口终点UTC秒', 'bigint', 'NumberText'),
      fact('Metric', '计量口径', 'varchar(32)'), fact('Bytes', '实际字节（未知为空）', 'bigint', 'NumberText'),
      fact('Requests', '请求数（未知为空）', 'bigint', 'NumberText'), fact('DataSource', '数据来源', 'varchar(40)'),
      fact('CoverageScope', '覆盖范围', 'varchar(80)'), fact('CoverageComplete', '覆盖完整', 'int', 'Switch'),
      fact('EvidenceState', '证据状态', 'varchar(24)'), fact('ObservedThroughUtc', '覆盖到UTC秒', 'bigint', 'NumberText'),
      fact('CollectedAtUtc', '采集UTC秒', 'bigint', 'NumberText'), fact('FreshUntilUtc', '有效到UTC秒', 'bigint', 'NumberText'),
      fact('EvidenceHash', '证据摘要'), fact('RequestKey', '采集幂等键', 'varchar(100)'),
    ], [
      { name: 'ux_file_traffic_request', columns: ['Tenant', 'RequestKey'], unique: true },
      { name: 'ix_file_traffic_window', columns: ['Tenant', 'ResourceId', 'WindowEndUtc'] },
    ]),
    table('mci_file_replica', '热点资源备用副本投影（原生签名回执授权）', [
      fact('ResourceId', '资源Id', 'varchar(36)'), fact('SourceRevision', '源版本摘要'),
      fact('TargetConfigHash', '目标配置摘要'), fact('TargetObjectKey', '目标对象键', 'varchar(1000)'),
      fact('State', '副本状态', 'varchar(24)'), fact('VerifiedSize', '回读字节（未知为空）', 'bigint', 'NumberText'),
      fact('VerifiedSha256', '回读SHA256'), fact('VerifiedAtUtc', '验证UTC秒', 'bigint', 'NumberText'),
      fact('LastErrorCode', '错误代码', 'varchar(80)'), fact('RequestKey', '复制幂等键', 'varchar(100)'),
      fact('JobId', '持久任务Id', 'varchar(36)'), fact('LeaseOwner', '租约持有者', 'varchar(64)'),
      fact('FencingToken', '租约栅栏', 'bigint', 'NumberText'), fact('RowVersion', '并发版本', 'int', 'NumberText'),
    ], [
      { name: 'ux_file_replica_request', columns: ['Tenant', 'RequestKey'], unique: true },
      { name: 'ix_file_replica_resource', columns: ['Tenant', 'ResourceId', 'SourceRevision'] },
    ]),
  ],
  engines: [
    { key: 'mci-file-resource-manager', name: '受管热点公开资源管理', ownership: 'Managed', allowAnonymous: false },
    { key: 'mci-file-resource-runtime', name: '热点资源可信运行管理', ownership: 'Managed', allowAnonymous: false },
    { key: 'mci-file-resource-public-url', name: '热点公开资源只读路由', ownership: 'Managed', allowAnonymous: true },
    { key: 'mci-file-resource-archive-download', name: '历史安装包公开下载', ownership: 'Managed', allowAnonymous: true, responseType: 'HTTP', timeout: 15 },
    { key: 'mci-file-resource-scheduler', name: '热点资源原生任务入口', ownership: 'Managed', allowAnonymous: false },
  ],
  modules: [], scheduleJobs: [], dataSets: [],
};
