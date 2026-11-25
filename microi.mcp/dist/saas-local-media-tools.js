import { z } from 'zod';
// $ 可接受末尾换行之前的位置；独立拒绝控制字符，避免 MCP 与后端对同一身份的校验分歧。
const controlFree = (value) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value);
const hash = z.string().length(64).regex(/^[a-f0-9]{64}$/).refine(controlFree);
const profileKey = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).refine(controlFree);
const profileVersion = z.string().regex(/^[1-9][0-9]{0,8}$/).refine(controlFree);
const imageReferenceBindings = ['Reference0', 'Reference1', 'Reference2', 'Reference3', 'Reference4',
    'Reference5', 'Reference6', 'Reference7', 'Reference8'];
const profileBinding = z.object({
    Node: profileKey, Input: profileKey,
    Value: z.enum(['Prompt', 'NegativePrompt', 'Width', 'Height', 'Frames', 'Seed', ...imageReferenceBindings,
        'VoiceId', 'Language', 'StylePreset', 'AudioReference', 'DrivingVideoReference', 'ReferenceAudioFromVideo',
        'SubjectPositivePoints', 'SubjectNegativePoints']),
}).strict();
export const localMediaProfileSchema = z.object({
    Key: profileKey, Name: z.string().min(1).max(128).refine(s => s.trim().length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(s)),
    Kind: z.enum(['image', 'video', 'audio']), Version: profileVersion, Enabled: z.boolean(),
    GraphFile: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}\.json$/).refine(controlFree), GraphSha256: hash,
    Width: z.number().int().min(0).max(2048), Height: z.number().int().min(0).max(2048),
    Frames: z.number().int().min(0).max(400), ReferenceCount: z.number().int().min(0).max(imageReferenceBindings.length),
    AudioReferenceCount: z.number().int().min(0).max(1).optional(),
    AudioDurationLimitMs: z.number().int().min(0).max(5000).optional(),
    DrivingVideoReferenceCount: z.number().int().min(0).max(1).optional(),
    ReferenceAudioFromVideoCount: z.number().int().min(0).max(1).optional(),
    SubjectMaskPoints: z.boolean().optional(),
    MinimumFreeVramMiB: z.number().int().min(8192).max(1024 * 1024),
    OutputNode: profileKey, OutputKey: z.enum(['images', 'videos', 'gifs', 'audio']),
    Bindings: z.array(profileBinding).min(1).max(64),
}).strict().superRefine((p, context) => {
    const audio = p.AudioReferenceCount ?? 0, audioMs = p.AudioDurationLimitMs ?? 0;
    const driving = p.DrivingVideoReferenceCount ?? 0, fromVideo = p.ReferenceAudioFromVideoCount ?? 0;
    const subjectMask = p.SubjectMaskPoints === true;
    // 三至九图只用于已审核的纯图片视频档；图像、音频和既有混合参考档沿用原合同。
    const multiImageVideo = p.ReferenceCount > 2;
    const invalid = p.Kind === 'audio'
        ? p.Width !== 0 || p.Height !== 0 || p.Frames !== 0 || p.ReferenceCount !== 0 || audio !== 0 || audioMs !== 0
            || driving !== 0 || fromVideo !== 0 || p.OutputKey !== 'audio'
        : p.Width < 64 || p.Height < 64 || p.Frames < 1 || p.OutputKey === 'audio'
            || (p.Kind === 'image' && (p.Frames !== 1 || audio !== 0 || audioMs !== 0 || driving !== 0 || fromVideo !== 0 || p.OutputKey !== 'images'))
            || (multiImageVideo && (p.Kind !== 'video' || audio !== 0 || driving !== 0 || fromVideo !== 0))
            || (audio === 0 && audioMs !== 0) || (audio === 1 && audioMs < 1);
    // ComfyUI SaveVideo 在部分版本的历史回执中把 MP4 放在 images。实际媒体种类仍由后端按已审核图和产物验证。
    if (invalid)
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Profile dimensions, references and output must match its media kind' });
    if (subjectMask && (p.Kind !== 'video' || driving !== 1 || p.ReferenceCount !== 1 || audio !== 0 || fromVideo !== 0))
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Subject mask requires exactly one owned video and one reference image', path: ['SubjectMaskPoints'] });
    const allowed = new Set(['Prompt', 'Seed']);
    if (p.Kind === 'audio')
        for (const value of ['VoiceId', 'Language', 'StylePreset'])
            allowed.add(value);
    else {
        for (const value of ['NegativePrompt', 'Width', 'Height', 'Frames'])
            allowed.add(value);
        for (let i = 0; i < p.ReferenceCount; i++)
            allowed.add(`Reference${i}`);
        if (audio)
            allowed.add('AudioReference');
        if (driving)
            allowed.add('DrivingVideoReference');
        if (fromVideo)
            allowed.add('ReferenceAudioFromVideo');
        if (subjectMask)
            for (const value of ['SubjectPositivePoints', 'SubjectNegativePoints'])
                allowed.add(value);
    }
    const targets = new Set(), values = new Set();
    for (const [index, binding] of p.Bindings.entries()) {
        const target = `${binding.Node}\n${binding.Input}`;
        if (targets.has(target) || !allowed.has(binding.Value))
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'Bindings must use unique scalar targets and declared request values', path: ['Bindings', index] });
        targets.add(target);
        values.add(binding.Value);
    }
    if (!values.has('Prompt') || Array.from({ length: p.ReferenceCount }, (_, i) => `Reference${i}`).some(v => !values.has(v))
        || (audio === 1 && !values.has('AudioReference')) || (driving === 1 && !values.has('DrivingVideoReference'))
        || (fromVideo === 1 && !values.has('ReferenceAudioFromVideo')))
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Every declared reference and prompt requires a binding', path: ['Bindings'] });
    if (multiImageVideo) {
        const referenceValues = new Set(imageReferenceBindings.slice(0, p.ReferenceCount));
        const images = p.Bindings.filter(binding => referenceValues.has(binding.Value));
        if (images.length !== p.ReferenceCount || new Set(images.map(binding => binding.Node)).size !== p.ReferenceCount
            || images.some(binding => binding.Input !== 'image'))
            context.addIssue({ code: z.ZodIssueCode.custom,
                message: 'Each multi-image video reference requires a distinct scalar image loader binding', path: ['Bindings'] });
    }
    if (subjectMask) {
        // 与服务端清单验证一致，应用运行时仍须核对真实图节点和输入类型。
        const positive = p.Bindings.filter(binding => binding.Value === 'SubjectPositivePoints');
        const negative = p.Bindings.filter(binding => binding.Value === 'SubjectNegativePoints');
        const video = p.Bindings.filter(binding => binding.Value === 'DrivingVideoReference');
        if (positive.length !== 1 || negative.length !== 1 || video.length !== 1 ||
            positive[0]?.Node !== negative[0]?.Node || positive[0]?.Input !== 'coordinates' ||
            negative[0]?.Input !== 'neg_coordinates' || video[0]?.Input !== 'file')
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'Subject mask bindings must use the exact scalar point fields and video file', path: ['Bindings'] });
    }
});
// 窄切换只适用于已有 Key；新增完整档位及身份不可变规则由权威后端再次核验。
export const localMediaProfilePatchSchema = z.union([
    z.object({ Key: profileKey, Enabled: z.boolean() }).strict(), localMediaProfileSchema,
]);
const profilePatches = z.array(localMediaProfilePatchSchema).min(1).max(32).superRefine((profiles, context) => {
    if (new Set(profiles.map(p => p.Key)).size !== profiles.length)
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Profile keys must be unique within the patch' });
});
// 与可信 Core 的固定身份及配置边界一致；提高逻辑上限不会生成测量批准或授予物理资源。
const maximumImageWorkers = 10, maximumVideoWorkers = 2;
const maximumPoolWorkers = maximumImageWorkers + maximumVideoWorkers;
const poolWorkerIds = [...Array.from({ length: maximumImageWorkers }, (_, index) => `image-${index + 1}`),
    ...Array.from({ length: maximumVideoWorkers }, (_, index) => `video-${index + 1}`)];
const worker = z.object({
    Id: z.enum(poolWorkerIds),
    Kind: z.enum(['image', 'video']), Enabled: z.boolean(),
    InstanceId: hash, Endpoint: z.string().min(1).max(500), RuntimeFingerprint: hash,
}).strict();
const approval = z.object({
    ProfileKey: profileKey, ProfileVersion: profileVersion,
    Kind: z.enum(['image', 'video']), GraphSha256: hash, RuntimeFingerprint: hash, MeasurementSha256: hash,
    ReservedVramMiB: z.number().int().min(1).max(1024 * 1024),
    ReservedRamBytes: z.number().int().min(1024 * 1024).max(2 ** 50),
    MeasuredImageConcurrency: z.number().int().min(0).max(maximumImageWorkers),
    MeasuredVideoConcurrency: z.number().int().min(0).max(maximumVideoWorkers),
}).strict();
export const localMediaPoolSchema = z.object({
    Protocol: z.literal('AiLocalMediaPool/2'), PolicyRevision: hash.optional(), ResourceFingerprint: hash,
    ImageConcurrency: z.number().int().min(0).max(maximumImageWorkers),
    VideoConcurrency: z.number().int().min(0).max(maximumVideoWorkers),
    MaximumReservedVramMiB: z.number().int().min(1).max(1024 * 1024),
    MaximumReservedRamBytes: z.number().int().min(1024 * 1024).max(2 ** 50),
    MinimumUnreservedVramMiB: z.number().int().min(0).max(1024 * 1024),
    MinimumUnreservedRamBytes: z.number().int().min(0).max(2 ** 50),
    HostGrowthReserveBytes: z.number().int().min(0).max(2 ** 50), HostGrowthMeasurementSha256: hash,
    MaximumObservationAgeMs: z.number().int().min(100).max(5000),
    Workers: z.array(worker).min(1).max(maximumPoolWorkers), Approvals: z.array(approval).min(1).max(32),
}).strict().superRefine((pool, context) => {
    const ids = new Set(), endpoints = new Set(), profiles = new Set();
    for (const [index, row] of pool.Workers.entries()) {
        if (ids.has(row.Id) || endpoints.has(row.Endpoint.toLowerCase()) || row.Kind !== row.Id.split('-')[0])
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'Worker identities, kinds and endpoints must be unique and consistent', path: ['Workers', index] });
        ids.add(row.Id);
        endpoints.add(row.Endpoint.toLowerCase());
        try {
            const url = new URL(row.Endpoint);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/'
                || row.Endpoint !== row.Endpoint.trim() || /[\u0000-\u001f\u007f]/.test(row.Endpoint))
                throw Error();
        }
        catch {
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'A worker endpoint must be an exact HTTP origin without credentials or query', path: ['Workers', index, 'Endpoint'] });
        }
    }
    if (pool.Workers.filter(row => row.Enabled && row.Kind === 'image').length < pool.ImageConcurrency
        || pool.Workers.filter(row => row.Enabled && row.Kind === 'video').length < pool.VideoConcurrency)
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Enabled workers cannot be fewer than configured category ceilings', path: ['Workers'] });
    for (const [index, row] of pool.Approvals.entries()) {
        if (profiles.has(row.ProfileKey) || row.ReservedVramMiB > pool.MaximumReservedVramMiB
            || row.ReservedRamBytes > pool.MaximumReservedRamBytes || (row.Kind === 'image' ? row.MeasuredImageConcurrency : row.MeasuredVideoConcurrency) < 1
            || !pool.Workers.some(item => item.Kind === row.Kind && item.RuntimeFingerprint === row.RuntimeFingerprint))
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'Approval must bind a unique profile, compatible runtime and bounded measured resources', path: ['Approvals', index] });
        profiles.add(row.ProfileKey);
    }
});
// 首次实测前只能登记显式关闭的 V2 拓扑；保留生产 Schema 的非空审批及全部细化校验。
const stagedLocalMediaPoolSchema = localMediaPoolSchema.safeExtend({
    Approvals: z.array(approval).max(32),
});
const idleFreeVramMiB = z.number().int().min(8192).max(1024 * 1024);
const localMediaTimeouts = z.object({
    ImageBaselineSeconds: z.number().int().min(10).max(600),
    VideoBaselineSeconds: z.number().int().min(30).max(600),
    ImageQueueTimeoutSeconds: z.number().int().min(60).max(86400),
    VideoQueueTimeoutSeconds: z.number().int().min(60).max(86400),
}).strict();
const localMediaTimeoutProjection = localMediaTimeouts.extend({
    ImageExecutionTimeoutSeconds: z.number().int().min(20).max(1200),
    VideoExecutionTimeoutSeconds: z.number().int().min(60).max(1200),
}).strip().refine(value => value.ImageExecutionTimeoutSeconds === value.ImageBaselineSeconds * 2
    && value.VideoExecutionTimeoutSeconds === value.VideoBaselineSeconds * 2);
const localMediaConfigurationSchema = z.union([
    z.object({ enabled: z.boolean().optional(), schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
        routingPolicy: z.literal('MeasuredPoolWithLegacyExclusive/1').nullable().optional(),
        pool: localMediaPoolSchema.nullable().optional(), profiles: profilePatches.optional() }).strict(),
    z.object({ enabled: z.literal(false), schemaVersion: z.literal(2),
        routingPolicy: z.literal('MeasuredPoolWithLegacyExclusive/1').nullable().optional(),
        pool: stagedLocalMediaPoolSchema.nullable().optional(), profiles: profilePatches.optional() }).strict(),
    z.object({ minimumIdleFreeVramMiB: idleFreeVramMiB }).strict(),
    z.object({ timeouts: localMediaTimeouts.nullable() }).strict(),
]);
export function registerSaasLocalMediaTools(server, client, tenant) {
    server.tool('microi_manage_saas_local_media', 'Inspect, Plan or Save CURRENT main-tenant native media configuration in sys_osclients.AiLocalMediaRuntime. Interactive platform administrator only; child tenants/access keys rejected. Fixed enabled/schemaVersion/pool/profiles/routingPolicy patch or a separate timeouts patch; Use minimumIdleFreeVramMiB as a separate integer patch for the device idle check; drain active claims and tasks before Save, then confirm the exact threshold with Inspect. Timeouts require compatible API on every node. Four integer timeouts fields adjust separate image/video wait limits and two baseline values. Runtime calculates 2× execution thresholds. To prepare rollback to an older API, save timeouts:null and verify CustomTimeoutsConfigured=false; no arbitrary database fields, secrets, SQL or graph body. The optional fixed routingPolicy MeasuredPoolWithLegacyExclusive/1 requires matching backend on every API node: exact measured image/video profiles stay in the pool; other enabled legacy profiles and audio run exclusively under the SAME physical resource gate, never inventing parallel approval. Omit it for strict V2; changing routes requires all old tasks to drain. Business callers cannot choose execution mode, endpoint or resource. Profiles merge by Key, preserve omitted profiles and immutable existing identity; use {Key,Enabled} for existing enable toggles and a new Key for graph/spec changes. Inspect reports MaximumProfileCount when the backend supports the expanded catalog (64 total); older backends are capped at 32 total. Each request may change at most 32 profiles. Compatible H3 Ref2VA video profiles can declare three through nine ordered image references with distinct LoadImage.image bindings; no audio or driving input for this profile family. Other media keep existing reference limits. Disabled candidates remain structurally validated; an empty Approvals array is accepted only with explicit enabled:false and schemaVersion:2 for first capacity measurement. Enabling checks the fixed approved graph hash, scalar bindings and installed loader options without inference. Strict V2 pool profiles require measured approval and established workers. Pool supports at most ten image and two video workers, subject to measured combination/RAM/VRAM admission; an existing two-image approval remains limited to its measured combination. Inspect first; Plan is read-only and never calls provider URLs or loads models; it reports pending enable checks. Save requires expectedRevision and SAVE_LOCAL_MEDIA:<tenant>:<revision>; backend probes before row locks, then rechecks CAS, audits and reads runtime back. Pending exclusive intent cannot be erased by configuration Save; finish or explicitly cancel the original. Legacy pending/running/unknown tasks must drain before enabling V2. Complete API rollout is required before activation; current-node readback does not prove every node. Unknown writes require Inspect, never replay Save blindly.', { action: z.enum(['Inspect', 'Plan', 'Save']), expectedRevision: hash.optional(), confirmExecution: z.string().optional(),
        configuration: localMediaConfigurationSchema.optional() }, async (input) => {
        const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true });
        if (input.action === 'Inspect' && (input.configuration || input.expectedRevision || input.confirmExecution))
            return failure('Inspect 只读，不接受配置或写入参数。');
        if (input.action !== 'Inspect' && (!input.configuration || !Object.keys(input.configuration).length))
            return failure('Plan/Save 必须提供固定 configuration。');
        if (input.action === 'Plan' && input.confirmExecution)
            return failure('Plan 不接受保存确认。');
        if (input.action === 'Save' && (!input.expectedRevision
            || input.confirmExecution?.toLowerCase() !== `SAVE_LOCAL_MEDIA:${tenant}:${input.expectedRevision}`.toLowerCase()))
            return failure('先 Inspect；Save 必须携带 expectedRevision 和 SAVE_LOCAL_MEDIA:<tenant>:<revision>。');
        try {
            const result = await client.manageSaasLocalMedia(input);
            const data = result.Data && typeof result.Data === 'object' ? result.Data : {};
            if (result.Code === 1 && data.Protocol !== 'SaasLocalMediaConfiguration/2')
                return failure('当前后端尚未提供媒体池 V2 可信配置合同。');
            const configuration = input.configuration;
            const timeouts = localMediaTimeoutProjection.safeParse(data.Timeouts);
            if (result.Code === 1 && configuration && 'timeouts' in configuration) {
                const desired = configuration.timeouts;
                const confirmed = timeouts.success && (desired == null
                    ? data.CustomTimeoutsConfigured === false
                    : data.CustomTimeoutsConfigured === true
                        && Object.keys(desired).every(key => timeouts.data[key] === desired[key]));
                if (!confirmed)
                    return failure('当前后端未确认图片或视频的期限配置。请 Inspect 回读原配置。');
            }
            if (result.Code === 1 && configuration && 'profiles' in configuration && configuration.profiles && data.ProfilesContract !== 'SaasLocalMediaProfiles/1')
                return failure('当前后端未确认媒体档位受控合并合同；请 Inspect 回读，不重放保存。');
            if (result.Code === 1 && configuration && 'minimumIdleFreeVramMiB' in configuration
                && data.MinimumIdleFreeVramMiB !== configuration.minimumIdleFreeVramMiB)
                return failure('当前后端未确认本机媒体结束确认阈值；请 Inspect 回读，不重放保存。');
            const safe = {};
            for (const key of ['Protocol', 'Tenant', 'Revision', 'SchemaVersion', 'Enabled', 'SecretValuesReturned', 'CapacityMeaning',
                'MaximumImageConcurrency', 'MaximumVideoConcurrency',
                'ApiNodeCoverage', 'RequiresCompleteApiRolloutBeforeEnable', 'ReadOnly', 'ProviderRequestsMade', 'PlanOnly',
                'ProfilesContract', 'ProfileMergeSemantics', 'ProfileCount', 'MaximumProfileCount', 'ProfileEnableValidationPending',
                'Persisted', 'Idempotent', 'RuntimeReloaded', 'RuntimeVerified', 'RuntimeCurrentNodeOnly', 'ReasonCode', 'CustomTimeoutsConfigured']) {
                const value = data[key];
                if (value === null || ['string', 'boolean', 'number'].includes(typeof value))
                    safe[key] = value;
            }
            if (data.RoutingPolicy === null || data.RoutingPolicy === 'MeasuredPoolWithLegacyExclusive/1')
                safe.RoutingPolicy = data.RoutingPolicy;
            const idleFloor = idleFreeVramMiB.safeParse(data.MinimumIdleFreeVramMiB);
            if (idleFloor.success)
                safe.MinimumIdleFreeVramMiB = idleFloor.data;
            if (timeouts.success)
                safe.Timeouts = timeouts.data;
            if (result.Code !== 1) {
                // 失败只保留后端归一化的两项诊断，再次拒绝控制字符/复合值；不能透传完整 Data 或异常秘密。
                const parsedKey = profileKey.safeParse(data.ProfileKey);
                if (parsedKey.success)
                    safe.ProfileKey = parsedKey.data;
                if (Array.isArray(data.UnsupportedLoaderTypes))
                    safe.UnsupportedLoaderTypes = [...new Set(data.UnsupportedLoaderTypes.filter((value) => typeof value === 'string' && controlFree(value)
                            && /^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(value)))].slice(0, 16);
            }
            if (data.Pool === null)
                safe.Pool = null;
            else {
                // 仅以本次权威回包的显式关闭态选择投影，不能用调用参数或缺失状态降低生产校验。
                const poolSchema = data.Enabled === false && data.SchemaVersion === 2
                    ? stagedLocalMediaPoolSchema : localMediaPoolSchema;
                const parsed = poolSchema.safeParse(data.Pool);
                if (parsed.success)
                    safe.Pool = parsed.data;
            }
            if (Array.isArray(data.Profiles)) {
                // 后端仍按字段白名单投影；MCP 再做一次严格校验，永不透传未知字段、密钥或任意图正文。
                safe.Profiles = data.Profiles.flatMap(value => {
                    const parsed = localMediaProfileSchema.safeParse(value);
                    return parsed.success ? [parsed.data] : [];
                });
            }
            if (data.Activity && typeof data.Activity === 'object' && !Array.isArray(data.Activity)) {
                const activity = data.Activity;
                safe.Activity = Object.fromEntries(['LegacyPendingOrRunning', 'PoolPendingOrRunning', 'ActiveClaims', 'ExclusiveIntent']
                    .filter(key => typeof activity[key] === 'number' && Number.isSafeInteger(activity[key]) && Number(activity[key]) >= 0)
                    .map(key => [key, activity[key]]));
                if (typeof activity.ClaimSchemaReady === 'boolean')
                    safe.Activity.ClaimSchemaReady = activity.ClaimSchemaReady;
            }
            return { content: [{ type: 'text', text: JSON.stringify({ Code: result.Code, Data: safe }, null, 2) }],
                ...(result.Code !== 1 ? { isError: true } : {}) };
        }
        catch {
            return failure('媒体池配置操作未确认完成；请 Inspect 回读。不会重放保存或返回异常、密钥。');
        }
    });
}
//# sourceMappingURL=saas-local-media-tools.js.map