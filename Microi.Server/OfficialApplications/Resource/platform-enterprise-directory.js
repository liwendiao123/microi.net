/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：系统账号
 * ApiEngineKey：platform-enterprise-directory
 * 从可信吾码官方应用源安装、更新或重新安装“系统账号”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-enterprise-directory
 * Version: v1.0.9
 * Function:
 * - 企业统一目录、选择性纳管、可靠同步及本人系统切换。官方系统账号应用Managed核心，升级恢复官方代码；个性化使用独立租户接口。
 */

var input = JSON.parse(JSON.stringify(V8.Param || {}));
var mutationFence = null;
var preparationBudget = false, preparationWrites = 0;
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function fail(message) { throw new Error(message); }
function atom(parameters) {
    if (mutationFence && (parameters.Action === 'ApplyRow' || parameters.Action === 'ApplyMembership')) {
        parameters.ChangeId = mutationFence.ChangeId;
        parameters.LeaseOwner = mutationFence.LeaseOwner;
        parameters.LeaseRevision = mutationFence.LeaseRevision;
    }
    var result = plain(V8.Method.EnterpriseDirectoryAtom(JSON.stringify(parameters)));
    if (!result || result.Code !== 1) fail(result && result.Msg || '企业目录操作未完成。');
    if (preparationBudget && actor && actor.BackgroundTaskId
        && ['ApplyRow','CasStore'].indexOf(parameters.Action) >= 0 && ++preparationWrites >= 100) {
        var continuation = new Error('接入准备继续');
        continuation.DirectoryContinuation = true;
        throw continuation;
    }
    return result.Data;
}
function hash(value) { return atom({ Action: 'Hash', Value: value }); }
function identity(value) { return hash([actor.RuntimeType, actor.RuntimeNetwork, value]).slice(0, 32); }
function read(kind, id) { return atom({ Action: 'ReadStore', Kind: kind, Id: id }); }
function save(kind, id, revision, values, admission) {
    if (preparationBudget) {
        var current = read(kind, id);
        if (current && Object.keys(values).every(function (field) { return JSON.stringify(current[field]) === JSON.stringify(values[field]); }))
            return current;
    }
    return atom({ Action: 'CasStore', Kind: kind, Id: id, ExpectedRevision: revision || 0, Values: values, Admission: mutationFence || admission });
}
function managedAdmission(policy) { return { PolicyId: policy.Id, PolicyEpoch: policy.PolicyEpoch }; }
function list(kind, filters) {
    var rows = [];
    for (var page = 1; page <= 200; page++) {
        var batch = atom({ Action: 'ListStore', Kind: kind, Filters: filters || {}, Page: page, Take: 100 });
        rows = rows.concat(batch);
        if (batch.length < 100) return rows;
    }
    return fail('目录记录超过本次处理上限，请按系统分片处理。');
}
function linkedMembers(target) {
    return list('membership', { TargetOsClient: target }).filter(function (member) {
        return member.AuthorizationSource !== 'Released';
    });
}
function lifecycleRequired() {
    if (Number(actor.LifecycleVersion || 0) < 2) fail('当前 API 尚不支持此操作，请先更新吾码 API。');
}
function text(value) { return value === null || value === undefined ? '' : String(value); }
function parse(value, fallback) {
    if (!value) return fallback;
    try { return typeof value === 'string' ? JSON.parse(value) : plain(value); }
    catch (error) { return fail('目录持久记录格式损坏，已停止处理。'); }
}
function ids(value) {
    var values = parse(value, []);
    if (!Array.isArray(values)) fail('目录关联列表格式无效。');
    return values.map(function (item) {
        if (typeof item === 'string') return item;
        if (item && typeof item.Id === 'string') return item.Id;
        return fail('关联记录缺少稳定Id，不能按名称猜测。');
    });
}
function index(rows, key) {
    var result = {};
    for (var position = 0; position < rows.length; position++) result[text(rows[position][key || 'Id'])] = rows[position];
    return result;
}
function builtInAdmin(row) { return text(row.Account).trim().toLowerCase() === 'admin'; }
function protectedUser(row) { return builtInAdmin(row) || Number(row.Level || 0) >= 9999; }
function label(kind, row) { return text(kind === 'Job' ? row.JobName : kind === 'User' ? row.Name || row.Account : row.Name); }
function row(target, kind, id) { return atom({ Action: 'ReadRow', Target: target, Kind: kind, Id: id }); }
function snapshot(target, includeRoles) {
    var result = {};
    var kinds = includeRoles === false ? ['Department', 'Job', 'User'] : ['Department', 'Job', 'User', 'Role'];
    for (var kindIndex = 0; kindIndex < kinds.length; kindIndex++) {
        var kind = kinds[kindIndex], records = [];
        for (var page = 1; page <= 200; page++) {
            var batch = atom({ Action: 'ReadRows', Target: target, Kind: kind, Page: page, Take: 100 });
            records = records.concat(batch);
            if (batch.length < 100) break;
            if (page === 200) return fail('目标目录超过单计划安全上限，请使用分片接入。');
        }
        result[kind] = records;
    }
    result.Role = result.Role || [];
    if (includeRoles !== false) result.RoleCatalog = atom({ Action: 'RoleCatalog', Target: target });
    return result;
}
function policyId(target) { return identity([actor.Owner, actor.RuntimeType, actor.RuntimeNetwork, target]); }
function audit(action, target, subject, result, requestId) {
    var id = identity([action, target, subject, requestId]);
    if (!read('audit', id)) save('audit', id, 0, {
        TargetOsClient: target, DomainKey: input.DomainKey || actor.Owner, Action: action,
        ActorId: actor.ActorId, SubjectId: subject || '', ResultJson: JSON.stringify(result),
        RequestId: requestId
    });
}
function requestId() {
    var value = text(input.RequestId);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{7,99}$/.test(value)) fail('请提供稳定的RequestId，重试时保持不变。');
    return value;
}
function assertTarget(target) {
    if (!target || target.toLowerCase() === actor.Owner.toLowerCase()) fail('不能把主租户接入为自己的子系统。');
    var targets = atom({ Action: 'Tenants' });
    if (!targets.some(function (item) { return item.OsClient === target; })) fail('目标系统不在当前分区。');
}
function makePatch(kind, record) {
    var names = {
        User: ['Account', 'Name', 'Email', 'Phone', 'Avatar', 'HeadImgUrl', 'State', 'DeptId', 'DeptName', 'DeptIds', 'Jobs'],
        Department: ['Name', 'ParentId', 'Code', 'Sort', 'State'],
        Job: ['JobName', 'JobLevel', 'Depts'],
        Role: ['Name', 'Remark', 'BaseLimit']
    }[kind];
    if (!names) fail('目录类型无效。');
    var result = {};
    names.forEach(function (name) { if (Object.prototype.hasOwnProperty.call(record, name)) result[name] = record[name]; });
    return result;
}
function translate(value, mapping, allowEmpty) {
    if (value === null || value === undefined || value === '') return value;
    var parsed = value;
    var serialized = typeof value === 'string' && /^[\[{]/.test(value);
    if (serialized) parsed = parse(value, []);
    function visit(item) {
        if (item === null || item === '' || item === '00000000-0000-0000-0000-000000000000') return item;
        if (Array.isArray(item)) return item.map(visit);
        if (item && typeof item === 'object' && typeof item.Id === 'string') return visit(item.Id);
        if (typeof item !== 'string') fail('关联字段包含未知结构，不能猜测身份映射。');
        if (Object.prototype.hasOwnProperty.call(mapping, item)) return mapping[item];
        if (allowEmpty) return '';
        return fail('关联记录尚未建立映射：' + item);
    }
    var output = visit(parsed);
    return serialized ? JSON.stringify(output) : output;
}
function localObjects(directory) {
    var result = {};
    ['Department', 'Job', 'User'].forEach(function (kind) {
        result[kind] = directory[kind].map(function (record) { return record.Id; });
    });
    return result;
}
function setPreparedMembershipArchived(policy, link, member, archived) {
    // 只改变当前准备计划中的关系可见性。计划或映射已被另一请求更新时，保留原记录并重新核对。
    var affected = V8.Db.FromSql(
        'UPDATE mci_enterprise_directory_membership SET IsDeleted=@deleted,Revision=Revision+1,UpdateTime=CURRENT_TIMESTAMP'
        + ' WHERE Id=@id AND Revision=@revision AND TargetOsClient=@target AND TargetUserId=@user'
        + ' AND SourceUserId=@source AND RuntimeType=@type AND RuntimeNetwork=@network'
        + ' AND AuthorizationSource=@authorization AND COALESCE(IsDeleted,0)=@previous'
        + ' AND EXISTS (SELECT 1 FROM mci_enterprise_directory_tenant WHERE Id=@policy AND Revision=@policyRevision'
        + " AND Mode='Prepared' AND TargetOsClient=@target AND RuntimeType=@type AND RuntimeNetwork=@network AND COALESCE(IsDeleted,0)=0)"
        + ' AND EXISTS (SELECT 1 FROM mci_enterprise_directory_link WHERE Id=@link AND Revision=@linkRevision'
        + " AND TargetOsClient=@target AND TargetId=@user AND SourceId=@source AND Kind='User'"
        + ' AND State=@linkState AND RuntimeType=@type AND RuntimeNetwork=@network AND COALESCE(IsDeleted,0)=0)')
        .AddInParameter('deleted', archived ? 1 : 0)
        .AddInParameter('id', member.Id).AddInParameter('revision', member.Revision)
        .AddInParameter('target', policy.TargetOsClient).AddInParameter('user', member.TargetUserId)
        .AddInParameter('source', member.SourceUserId).AddInParameter('type', actor.RuntimeType)
        .AddInParameter('network', actor.RuntimeNetwork).AddInParameter('authorization', 'AdoptedExisting')
        .AddInParameter('previous', archived ? 0 : 1)
        .AddInParameter('policy', policy.Id).AddInParameter('policyRevision', policy.Revision)
        .AddInParameter('link', link.Id).AddInParameter('linkRevision', link.Revision)
        .AddInParameter('linkState', archived ? 'RetainedLocal' : 'Prepared').ExecuteNonQuery();
    if (affected !== 1) fail('接入准备记录已变化，请刷新后继续。');
}
function prepare(plan, resolutions, key, keepLocalByDefault) {
    if (['Planned','Preparing'].indexOf(plan.Status) < 0) fail('此计划已经处理，请刷新接入状态。');
    if (plan.Status === 'Preparing' && plan.ResolutionHash !== hash(resolutions)) fail('处置清单与已冻结任务不一致。');
    if (Date.parse(plan.ExpiresTime) <= Date.now()) fail('接入计划已过期，请重新预检。');
    var savedSnapshot = parse(plan.SnapshotJson, {});
    if (!keepLocalByDefault && hash(snapshot(plan.TargetOsClient)) !== plan.PlanHash)
        fail('子系统目录或权限已变化，请重新预检。');
    var root = resolutions.some(function (resolution) { return resolution.Disposition !== 'KeepLocal'; })
        ? snapshot(actor.Owner, false) : { Department: [], Job: [], User: [] };
    var sourceMaps = {}, resolutionMap = {};
    resolutions.forEach(function (resolution) {
        var identity = resolution.Kind + ':' + resolution.TargetId;
        if (resolutionMap[identity]) fail('同一目标记录不能重复处置。');
        resolutionMap[identity] = resolution;
    });
    var mapping = [], keepLocal = { User: [], Department: [], Job: [] };
    ['Department', 'Job', 'User'].forEach(function (kind) {
        sourceMaps[kind] = index(root[kind]);
        savedSnapshot[kind].forEach(function (record) {
            var resolution = resolutionMap[kind + ':' + record.Id];
            if (keepLocalByDefault || (kind === 'User' && protectedUser(record))) {
                keepLocal[kind].push(record.Id);
                return;
            }
            if (!resolution || ['Bind', 'Import', 'KeepLocal'].indexOf(resolution.Disposition) < 0)
                fail('还有未处理的' + ({ User: '人员', Department: '组织', Job: '岗位' }[kind]) + '：' + label(kind, record));
            if (resolution.Disposition === 'KeepLocal') { keepLocal[kind].push(record.Id); return; }
            var sourceId = resolution.Disposition === 'Bind' ? text(resolution.SourceId)
                : hash(['import', plan.Id, kind, record.Id]).slice(0, 32);
            if (resolution.Disposition === 'Bind' && !sourceMaps[kind][sourceId]) fail('选择的主租户记录已不存在。');
            if (kind === 'User' && sourceMaps.User[sourceId] && protectedUser(sourceMaps.User[sourceId]))
                fail('不能将普通子系统人员绑定到主租户管理员。');
            mapping.push({ Kind: kind, SourceId: sourceId, TargetId: record.Id,
                Disposition: resolution.Disposition, SourceHash: sourceMaps[kind][sourceId] ? hash(sourceMaps[kind][sourceId]) : '',
                TargetHash: hash(record), Row: record, NewAccount: text(resolution.NewAccount) });
        });
    });
    var localToSource = { Department: {}, Job: {}, User: {} };
    var seenPeople = {};
    mapping.filter(function (item) { return item.Kind === 'User'; }).forEach(function (item) {
        if (seenPeople[item.SourceId]) fail('同一人在目标系统存在多个旧账号，请先确定主账号，其余明确保留本地。');
        seenPeople[item.SourceId] = true;
    });
    mapping.forEach(function (item) { localToSource[item.Kind][item.TargetId] = item.SourceId; });
    var imports = mapping.filter(function (item) { return item.Disposition === 'Import'; });
    imports.sort(function (left, right) {
        return ['Department', 'Job', 'User'].indexOf(left.Kind) - ['Department', 'Job', 'User'].indexOf(right.Kind);
    });
    var pending = imports.slice(), completed = {};
    preparationBudget = true;
    for (var round = 0; pending.length && round < 100; round++) {
        var next = [], progressed = false;
        pending.forEach(function (item) {
            var patch = makePatch(item.Kind, item.Row);
            if (item.Kind === 'Department' && patch.ParentId && localToSource.Department[patch.ParentId]
                && !completed['Department:' + patch.ParentId]
                && imports.some(function (candidate) { return candidate.Kind === 'Department' && candidate.TargetId === patch.ParentId; })) {
                next.push(item); return;
            }
            if (item.Kind === 'Department') patch.ParentId = translate(patch.ParentId, localToSource.Department, true);
            if (item.Kind === 'Job') patch.Depts = translate(patch.Depts, localToSource.Department, false);
            if (item.Kind === 'User') {
                if (item.NewAccount) patch.Account = item.NewAccount;
                patch.DeptId = translate(patch.DeptId, localToSource.Department, false);
                patch.DeptIds = translate(patch.DeptIds, localToSource.Department, false);
                patch.Jobs = translate(patch.Jobs, localToSource.Job, false);
            }
            var priorImport = sourceMaps[item.Kind][item.SourceId], imported;
            if (priorImport) {
                if (!Object.keys(patch).every(function (field) { return JSON.stringify(patch[field]) === JSON.stringify(priorImport[field]); }))
                    fail('此前导入的记录已变化，请核对后恢复接入。');
                imported = { Row: priorImport, Hash: hash(priorImport) };
            } else imported = atom({ Action: 'ApplyRow', Target: actor.Owner, Kind: item.Kind,
                Id: item.SourceId, ExpectedHash: '', Patch: patch, RequestId: key });
            sourceMaps[item.Kind][item.SourceId] = imported.Row;
            item.SourceHash = imported.Hash;
            completed[item.Kind + ':' + item.TargetId] = true;
            progressed = true;
        });
        if (!progressed && next.length) fail('组织结构存在循环或父级未处理。');
        pending = next;
    }
    if (pending.length) fail('组织层级超过安全上限。');
    preparationBudget = false;
    var currentPolicy = read('tenant', policyId(plan.TargetOsClient));
    if (currentPolicy && ['Independent', 'Observed', 'Prepared'].indexOf(currentPolicy.Mode) < 0)
        fail('目标已经纳管或正在退出，不能重复接入。');
    if (keepLocalByDefault && currentPolicy && currentPolicy.Mode === 'Prepared'
        && parse(currentPolicy.PolicyJson, {}).PlanId !== plan.Id)
        fail('系统已有接入准备，请刷新后继续原计划。');
    var policy = currentPolicy && currentPolicy.Mode === 'Prepared' && parse(currentPolicy.PolicyJson, {}).PlanId === plan.Id ? currentPolicy
        : save('tenant', policyId(plan.TargetOsClient), currentPolicy ? currentPolicy.Revision : 0, {
        TargetOsClient: plan.TargetOsClient, DomainKey: plan.DomainKey, Mode: 'Prepared',
        PolicyEpoch: Number(currentPolicy && currentPolicy.PolicyEpoch || 0) + 1,
        PolicyJson: JSON.stringify({ LocalObjects: keepLocal, PlanId: plan.Id }),
        MappingJson: JSON.stringify(mapping.map(function (item) {
            return { Kind: item.Kind, SourceId: item.SourceId, TargetId: item.TargetId };
        })), LastError: '', RuntimeType: actor.RuntimeType, RuntimeNetwork: actor.RuntimeNetwork
    });
    preparationBudget = true;
    mapping.forEach(function (item) {
        var id = identity([actor.Owner, plan.TargetOsClient, item.Kind, item.TargetId]);
        var existing = read('link', id);
        var preparedLink = save('link', id, existing ? existing.Revision : 0, {
            TargetOsClient: plan.TargetOsClient, DomainKey: plan.DomainKey, Kind: item.Kind,
            SourceId: item.SourceId, TargetId: item.TargetId, State: 'Prepared',
            SourceHash: item.SourceHash, TargetHash: item.TargetHash,
            ManagedFieldsJson: JSON.stringify(Object.keys(makePatch(item.Kind, item.Row)))
        });
        if (item.Kind === 'User') {
            var memberId = identity([actor.Owner, plan.TargetOsClient, item.TargetId]);
            var member = read('membership', memberId);
            var preparedMember = save('membership', memberId, member ? member.Revision : 0, {
                TargetOsClient: plan.TargetOsClient, DomainKey: plan.DomainKey, SourceUserId: item.SourceId,
                TargetUserId: item.TargetId, Enabled: Number(item.Row.State) === 1 ? 1 : 0,
                RoleIdsJson: JSON.stringify(ids(item.Row.RoleIds)),
                JobIdsJson: JSON.stringify(ids(item.Row.Jobs)),
                DepartmentIdsJson: JSON.stringify(parse(item.Row.DeptIds, [])),
                AuthorizationSource: 'AdoptedExisting', ExpiresTime: null,
                AdoptedCredentialRevision: Number(item.Row.PwdRevision || 0), IndependentCredentialRevision: 0
            });
            if (Number(preparedMember.IsDeleted) === 1) setPreparedMembershipArchived(policy, preparedLink, preparedMember, false);
        }
    });
    preparationBudget = false;
    var prepared = save('plan', plan.Id, plan.Revision, {
        Status: 'Prepared', ResolutionJson: JSON.stringify(mapping.map(function (item) {
            return { Kind: item.Kind, SourceId: item.SourceId, TargetId: item.TargetId, Disposition: item.Disposition,
                SourceProfileHash: hash(makePatch(item.Kind, sourceMaps[item.Kind][item.SourceId])) };
        }))
    });
    audit('Prepare', plan.TargetOsClient, plan.Id, { PolicyId: policy.Id, MappingCount: mapping.length }, key);
    return prepared;
}
function activationMemberships(policy, mappings, links, currentLinks, readiness) {
    var members = linkedMembers(policy.TargetOsClient);
    var selectedUsers = index(mappings.filter(function (mapping) { return mapping.Kind === 'User'; }), 'TargetId');
    var userLinks = index(links.filter(function (link) { return link.Kind === 'User'; }), 'TargetId');
    var retained = [];
    var pending = readiness.Pending || [];
    var handled = [];
    var adopted = index(members, 'TargetUserId');
    currentLinks.forEach(function (link) {
        if (link.Kind === 'User' && link.State !== 'RetainedLocal' && adopted[link.TargetId]?.SourceUserId !== link.SourceId)
            fail('接入计划缺少对应的系统成员，请重新核对存量。');
    });
    members.forEach(function (member) {
        var link = userLinks[member.TargetUserId];
        var mapping = selectedUsers[member.TargetUserId];
        var issues = pending.filter(function (issue) { return issue.SourceUserId === member.SourceUserId
            && (!issue.TargetUserId || issue.TargetUserId === member.TargetUserId); });
        var needsPassword = issues.some(function (issue) { return issue.Reason === '请先设置企业统一密码'; });
        if (mapping && link?.State !== 'RetainedLocal' && !needsPassword) return;
        if (!link || link.SourceId !== member.SourceUserId || member.AuthorizationSource !== 'AdoptedExisting'
            || member.DomainKey !== policy.DomainKey || link.DomainKey !== policy.DomainKey
            || link.LastSyncTime || ['Prepared', 'RetainedLocal'].indexOf(link.State) < 0) {
            if (!mapping) fail('旧接入计划存在待核对的人员绑定。');
            return;
        }
        retained.push({ Link: link, Member: member });
        handled = handled.concat(mapping ? issues.filter(function (issue) { return issue.Reason === '请先设置企业统一密码'; }) : issues);
    });
    return { Retained: retained, Blocking: pending.filter(function (issue) { return handled.indexOf(issue) < 0; }) };
}
function activate(plan, key, allowLocalRefresh) {
    if (plan.Status !== 'Prepared') fail('请先完成预检和身份对应。');
    var policy = read('tenant', policyId(plan.TargetOsClient));
    var policySettings = parse(policy && policy.PolicyJson, {});
    if (policySettings.PlanId !== plan.Id) fail('此计划已不是当前接入计划，请刷新后继续。');
    if (policy.Mode === 'Managed') {
        queueChanges(plan.TargetOsClient, key);
        atom({ Action: 'EnsureWorker' });
        save('plan', plan.Id, plan.Revision, { Status: 'Activated' });
        return { Ready: true, Policy: policy, Recovered: true };
    }
    if (policy.Mode !== 'Prepared') fail('纳管配置已变化。');
    var mappings = parse(plan.ResolutionJson, []);
    var refreshLocal = allowLocalRefresh && !mappings.length && !parse(policy.MappingJson, []).length;
    var live = snapshot(plan.TargetOsClient, !refreshLocal);
    if (!refreshLocal && hash(live) !== plan.PlanHash) fail('准备期间目标数据已变化，请重新核对存量。');
    if (mappings.length) {
        var root = snapshot(actor.Owner, false);
        var rootIndexes = { User: index(root.User), Department: index(root.Department), Job: index(root.Job) };
        mappings.forEach(function (mapping) {
            var source = rootIndexes[mapping.Kind][mapping.SourceId];
            if (!source || mapping.SourceProfileHash && hash(makePatch(mapping.Kind, source)) !== mapping.SourceProfileHash)
                fail('企业目录的受管资料在核对后已变化，请重新核对存量。');
        });
    }
    var plannedLinks = index(mappings.map(function (item) {
        return { Id: item.Kind + ':' + item.TargetId, SourceId: item.SourceId };
    }));
    var links = list('link', { TargetOsClient: plan.TargetOsClient });
    var currentLinks = links.filter(function (item) {
        return plannedLinks[item.Kind + ':' + item.TargetId]?.SourceId === item.SourceId
            && (['Prepared', 'Active'].indexOf(item.State) >= 0 || item.Kind === 'User' && item.State === 'RetainedLocal');
    });
    if (currentLinks.length !== mappings.length
        || links.some(function (item) { return item.State === 'Active' && currentLinks.indexOf(item) < 0; }))
        fail('目标系统存在与当前计划不一致的身份映射，请核对存量。');
    var readiness = atom({ Action: 'AdoptionReadiness', Target: plan.TargetOsClient });
    var adoption = activationMemberships(policy, mappings, links, currentLinks, readiness);
    if (adoption.Blocking.length || !readiness.Ready && !(readiness.Pending || []).length)
        return { Ready: false, PendingCredentials: adoption.Blocking,
            Message: adoption.Blocking.map(function (item) { return item.Reason; }).slice(0, 3).join('；') || '接入条件尚未满足。' };
    var retainedIds = currentLinks.filter(function (item) { return item.State === 'RetainedLocal'; })
        .map(function (item) { return item.TargetId; });
    adoption.Retained.forEach(function (item) {
        var link = item.Link;
        if (link.State === 'Prepared') link = save('link', link.Id, link.Revision, { State: 'RetainedLocal' });
        setPreparedMembershipArchived(policy, link, item.Member, true);
        retainedIds.push(link.TargetId);
    });
    if (adoption.Retained.length) {
        readiness = atom({ Action: 'AdoptionReadiness', Target: plan.TargetOsClient });
        if (!readiness.Ready) return { Ready: false, PendingCredentials: readiness.Pending,
            Message: readiness.Pending.map(function (item) { return item.Reason; }).slice(0, 3).join('；') || '接入条件尚未满足。' };
    }
    if (refreshLocal) policySettings.LocalObjects = localObjects(live);
    policySettings.LocalObjects.User = Array.from(new Set(policySettings.LocalObjects.User.concat(retainedIds.filter(function (id) {
        return live.User.some(function (person) { return person.Id === id; });
    }))));
    var finalMappings = parse(policy.MappingJson, []).filter(function (mapping) {
        return mapping.Kind !== 'User' || retainedIds.indexOf(mapping.TargetId) < 0;
    });
    currentLinks.forEach(function (item) {
        if (item.State === 'Prepared' && (item.Kind !== 'User' || retainedIds.indexOf(item.TargetId) < 0))
            save('link', item.Id, item.Revision, { State: 'Active' });
    });
    policy = save('tenant', policy.Id, policy.Revision, { Mode: 'Managed', PolicyEpoch: Number(policy.PolicyEpoch) + 1,
        PolicyJson: JSON.stringify(policySettings), MappingJson: JSON.stringify(finalMappings), LastError: '' });
    audit('Activate', plan.TargetOsClient, plan.Id, { PolicyRevision: policy.Revision, PreviousPermissionsPreserved: true,
        RetainedLocalUsers: new Set(retainedIds).size }, key);
    queueChanges(plan.TargetOsClient, key);
    atom({ Action: 'EnsureWorker' });
    save('plan', plan.Id, plan.Revision, { Status: 'Activated' });
    return { Ready: true, Policy: policy };
}
function createPlan(target, key, suggestMappings) {
    var planId = identity(['plan', target, key]), existing = read('plan', planId);
    if (existing) return existing;
    var captured = snapshot(target, suggestMappings), candidates = [];
    if (suggestMappings) {
        var root = snapshot(actor.Owner, false);
        ['Department', 'Job', 'User'].forEach(function (kind) {
            var lookup = Object.create(null);
            function candidateKey(record) { return kind === 'User' ? text(record.Account) : label(kind, record); }
            root[kind].forEach(function (source) {
                var candidate = candidateKey(source);
                if (!lookup[candidate]) lookup[candidate] = [];
                lookup[candidate].push({ Id: source.Id, Label: label(kind, source) });
            });
            captured[kind].forEach(function (record) {
                candidates.push({ Kind: kind, TargetId: record.Id, Label: label(kind, record),
                    Protected: kind === 'User' && protectedUser(record), CandidateSourceIds: lookup[candidateKey(record)] || [] });
            });
        });
    }
    return save('plan', planId, 0, {
        TargetOsClient: target, DomainKey: input.DomainKey || actor.Owner, Status: 'Planned',
        PlanHash: hash(captured), SnapshotJson: JSON.stringify(captured), ResolutionJson: '[]',
        SummaryJson: JSON.stringify({ DefaultKeepLocal: !suggestMappings, Candidates: candidates, Counts: {
            User: captured.User.length, Department: captured.Department.length, Job: captured.Job.length, Role: captured.Role.length
        }}), ActorId: actor.ActorId, ExpiresTime: new Date(Date.now() + 86400000).toISOString()
    });
}
function adopt(target, key) {
    assertTarget(target);
    var policy = read('tenant', policyId(target));
    var planId = parse(policy && policy.PolicyJson, {}).PlanId;
    var currentPlan = planId && read('plan', planId);
    if (currentPlan && currentPlan.TargetOsClient !== target) fail('当前接入计划与所选系统不一致。');
    if (policy && policy.Mode === 'Managed')
        return currentPlan && currentPlan.Status === 'Prepared' ? activate(currentPlan, key, true)
            : { Ready: true, Policy: policy, Existing: true };
    if (policy && policy.Mode === 'Detaching') fail('正在退出纳管，请先完成退出或恢复纳管。');
    if (currentPlan && currentPlan.Status === 'Prepared' && policy.Mode === 'Prepared')
        return activate(currentPlan, key, true);
    var preparing = list('plan', { TargetOsClient: target, Status: 'Preparing' });
    if (preparing.length) return { Ready: false, TaskId: preparing[0].PreparationTaskId,
        Message: '该系统已有准备任务，请在任务中心查看进度，完成后继续纳管。' };
    if (policy && policy.Mode === 'Prepared' && (!currentPlan
        || currentPlan.Status !== 'Planned' || !parse(currentPlan.SummaryJson, {}).DefaultKeepLocal))
        fail('该系统已有未完成的存量核对，请先继续原接入计划。');
    var plan = policy && policy.Mode === 'Prepared' ? currentPlan : createPlan(target, key, false);
    return activate(prepare(plan, [], key, true), key, true);
}
function syncSourceHash(kind, source, member, grants) {
    if (kind !== 'User') return hash(source);
    var jobs = ids(source.Jobs), derived = [];
    (grants || []).forEach(function (grant) {
        if (Number(grant.Enabled) === 1 && jobs.indexOf(grant.SourceJobId) >= 0)
            derived = derived.concat(ids(grant.RoleIdsJson));
    });
    return hash({ Source: source, MemberRevision: member && member.Revision || 0,
        Expired: !!(member && member.ExpiresTime && Date.parse(member.ExpiresTime) <= Date.now()),
        DerivedRoles: derived.sort() });
}
function queueChanges(target, key, changedOnly, rootSnapshot, selectedSource) {
    var policy = read('tenant', policyId(target));
    if (!policy || policy.Mode !== 'Managed') fail('目标系统尚未纳管。');
    // 单条变更将范围下推到存储，避免每添加一个成员就重扫整套系统的历史队列。
    var scope = selectedSource ? { Kind: selectedSource.Kind, SourceId: selectedSource.SourceId } : {};
    var links = list('link', Object.assign({ TargetOsClient: target, State: 'Active' }, scope));
    var outstanding = [];
    ['Pending', 'Running', 'Failed', 'Conflict'].forEach(function (status) {
        outstanding = outstanding.concat(list('change', Object.assign({ TargetOsClient: target, Status: status }, scope)));
    });
    var activeLinks = {};
    outstanding.forEach(function (change) {
        if (Number(change.PolicyRevision) === Number(policy.PolicyEpoch)) activeLinks[parse(change.PayloadJson, {}).LinkId] = true;
    });
    var sourceIndexes = {};
    var memberships = changedOnly ? index(list('membership', { TargetOsClient: target }), 'TargetUserId') : {};
    var jobGrants = changedOnly ? list('job_grant', { TargetOsClient: target, Enabled: 1 }) : [];
    if (changedOnly) {
        var root = rootSnapshot || snapshot(actor.Owner, false);
        ['Department', 'Job', 'User'].forEach(function (kind) { sourceIndexes[kind] = index(root[kind]); });
    }
    links.forEach(function (link) {
        if (activeLinks[link.Id]) return;
        var currentSource = changedOnly && sourceIndexes[link.Kind][link.SourceId];
        if (changedOnly && !currentSource && link.Kind === 'User') currentSource = { Id: link.SourceId, State: 2, IsDeleted: 1 };
        var sourceHash = changedOnly && currentSource ? syncSourceHash(link.Kind, currentSource, memberships[link.TargetId], jobGrants) : '';
        if (changedOnly && sourceHash === link.SourceHash) return;
        var id = identity([changedOnly ? sourceHash : key, link.Id, policy.PolicyEpoch]);
        if (!read('change', id)) save('change', id, 0, {
            TargetOsClient: target, DomainKey: policy.DomainKey, Status: 'Pending', Kind: link.Kind,
            SourceId: link.SourceId, TargetId: link.TargetId, PayloadJson: JSON.stringify({ LinkId: link.Id }),
            PolicyRevision: policy.PolicyEpoch, AttemptCount: 0, LeaseOwner: '', LeaseUntil: null,
            LastError: '', RequestId: key, ActorId: actor.ActorId, ExpectedTargetHash: link.TargetHash
        });
    });
    return { Queued: links.length };
}
function executeChanges(target, key, rootSnapshot) {
    var policy = read('tenant', policyId(target));
    if (!policy || policy.Mode !== 'Managed') fail('目标系统尚未纳管。');
    var activeChanges = [];
    ['Pending', 'Failed', 'Running'].forEach(function (status) {
        activeChanges = activeChanges.concat(list('change', { TargetOsClient: target, Status: status }));
    });
    var changes = activeChanges.filter(function (change) {
        return change.Status === 'Pending' || change.Status === 'Failed' ||
            (change.Status === 'Running' && Date.parse(change.LeaseUntil) <= Date.now());
    }).slice(0, 100);
    // 空闲扫描只看待执行队列，避免每轮为每套系统再读取主、子两份完整目录。
    if (!changes.length) return { Succeeded: 0, Failed: 0, Conflicts: 0, HasMore: false };
    var links = list('link', { TargetOsClient: target, State: 'Active' });
    var root = rootSnapshot || snapshot(actor.Owner, false), local = snapshot(target, false), maps = { Department: {}, Job: {}, User: {} };
    var roots = {}, locals = {};
    ['Department', 'Job', 'User', 'Role'].forEach(function (kind) { roots[kind] = index(root[kind]); locals[kind] = index(local[kind]); });
    links.forEach(function (link) { if (maps[link.Kind]) maps[link.Kind][link.SourceId] = link.TargetId; });
    var members = list('membership', { TargetOsClient: target }), memberMap = index(members, 'TargetUserId');
    var grants = list('job_grant', { TargetOsClient: target, Enabled: 1 });
    var references = addMember(target, null, null, key, true, { policy: policy, root: root, roots: roots, links: links, maps: maps });
    var succeeded = 0, failed = 0, conflicts = 0;
    changes.forEach(function (change) {
        var owner = V8.Method.NewGuid(), running;
        try {
            if (Number(change.PolicyRevision) !== Number(policy.PolicyEpoch)) {
                save('change', change.Id, change.Revision, { Status: 'Superseded', LastError: '纳管版本已更新，旧任务不再执行。', LeaseOwner: '', LeaseUntil: null });
                return;
            }
            running = save('change', change.Id, change.Revision, {
                Status: 'Running', LeaseOwner: owner, LeaseUntil: new Date(Date.now() + 30000).toISOString(),
                AttemptCount: Number(change.AttemptCount || 0) + 1
            });
            mutationFence = { PolicyId: policy.Id, PolicyEpoch: policy.PolicyEpoch,
                ChangeId: change.Id, LeaseOwner: owner, LeaseRevision: running.Revision };
            if (Number(change.PolicyRevision) !== Number(policy.PolicyEpoch)) fail('纳管版本已变化，旧任务已经失效。');
            var source = roots[change.Kind][change.SourceId], targetRow = locals[change.Kind][change.TargetId];
            if (!source && change.Kind === 'User') {
                var retiredSource = row(actor.Owner, 'User', change.SourceId);
                source = { Id: change.SourceId, State: 2, IsDeleted: retiredSource ? Number(retiredSource.IsDeleted || 0) : 1 };
            }
            if (!source) fail('源记录缺失，请处理目录冲突。');
            var latestLink = read('link', parse(change.PayloadJson, {}).LinkId);
            if (!latestLink || latestLink.State !== 'Active') {
                save('change', change.Id, running.Revision, { Status: 'Superseded', LastError: '', LeaseOwner: '', LeaseUntil: null });
                return;
            }
            if (!targetRow) fail('目标记录缺失，请处理目录冲突。');
            var targetDrift = hash(targetRow) !== change.ExpectedTargetHash && hash(targetRow) !== latestLink.TargetHash;
            var patch = makePatch(change.Kind, source);
            function ensureReference(value, kind) {
                if (value === null || value === undefined || value === '') return;
                var parsed = typeof value === 'string' && /^[\[{]/.test(value) ? parse(value, []) : value;
                function visit(item) {
                    if (Array.isArray(item)) { item.forEach(visit); return; }
                    if (item && typeof item === 'object' && item.Id) { visit(item.Id); return; }
                    if (item) references.ensure(kind, item);
                }
                visit(parsed);
            }
            if (change.Kind === 'Department') ensureReference(patch.ParentId, 'Department');
            if (change.Kind === 'Job') ensureReference(patch.Depts, 'Department');
            if (change.Kind === 'User') {
                ensureReference(patch.DeptId, 'Department');
                ensureReference(patch.DeptIds, 'Department');
                ensureReference(patch.Jobs, 'Job');
            }
            if (change.Kind === 'Department') patch.ParentId = translate(patch.ParentId, maps.Department, true);
            if (change.Kind === 'Job') patch.Depts = translate(patch.Depts, maps.Department, false);
            if (change.Kind === 'User') {
                patch.DeptId = translate(patch.DeptId, maps.Department, false);
                patch.DeptIds = translate(patch.DeptIds, maps.Department, false);
                patch.Jobs = translate(patch.Jobs, maps.Job, false);
            }
            var command = {
                Action: 'ApplyRow', Target: target, Kind: change.Kind, Id: change.TargetId,
                Patch: patch, ExpectedHash: hash(targetRow), PolicyId: policy.Id,
                PolicyRevision: policy.PolicyEpoch, ChangeId: change.Id, LeaseOwner: owner,
                LeaseRevision: running.Revision, RequestId: change.RequestId
            };
            if (change.Kind === 'User') {
                var member = memberMap[change.TargetId];
                if (!member) fail('系统成员关系不存在。');
                var roleIds = ids(member.RoleIdsJson), userJobs = ids(source.Jobs);
                grants.forEach(function (grant) {
                    if (userJobs.indexOf(grant.SourceJobId) >= 0) roleIds = roleIds.concat(parse(grant.RoleIdsJson, []));
                });
                var seen = {};
                command.RoleIds = roleIds.filter(function (id) { if (seen[id]) return false; seen[id] = true; return true; });
                command.Action = 'ApplyMembership';
                if (Number(member.Enabled) !== 1 || source.IsDeleted === 1
                    || member.ExpiresTime && Date.parse(member.ExpiresTime) <= Date.now()) patch.State = 2;
            }
            var unchanged = Object.keys(patch).every(function (field) {
                return JSON.stringify(patch[field]) === JSON.stringify(targetRow[field]);
            }) && (command.Action !== 'ApplyMembership'
                || JSON.stringify(command.RoleIds.slice().sort()) === JSON.stringify(ids(targetRow.RoleIds).slice().sort()));
            if (targetDrift && !(unchanged && Number(change.AttemptCount || 0) > 0))
                fail('目标记录出现本地变化，请处理目录冲突。');
            if (unchanged) {
                if (targetDrift) { command.ConfirmOnly = true; atom(command); }
                var unchangedLink = read('link', parse(change.PayloadJson, {}).LinkId);
                save('link', unchangedLink.Id, unchangedLink.Revision, {
                    SourceHash: syncSourceHash(change.Kind, source, memberMap[change.TargetId], grants),
                    TargetHash: hash(targetRow), LastSyncTime: new Date().toISOString()
                });
                save('change', change.Id, running.Revision, { Status: 'Succeeded', LastError: '', LeaseOwner: '', LeaseUntil: null });
                succeeded++;
                return;
            }
            var applied = atom(command);
            var link = read('link', parse(change.PayloadJson, {}).LinkId);
            save('link', link.Id, link.Revision, { SourceHash: syncSourceHash(change.Kind, source, memberMap[change.TargetId], grants),
                TargetHash: applied.Hash, LastSyncTime: new Date().toISOString() });
            locals[change.Kind][change.TargetId] = applied.Row;
            save('change', change.Id, running.Revision, { Status: 'Succeeded', LastError: '', LeaseOwner: '', LeaseUntil: null });
            succeeded++;
        } catch (error) {
            failed++;
            if (/变化|冲突|失效/.test(error.message)) conflicts++;
            if (running) {
                try { save('change', change.Id, running.Revision, {
                    Status: /变化|冲突|失效/.test(error.message) || Number(running.AttemptCount) >= 5 ? 'Conflict' : 'Failed',
                    LastError: text(error.message).slice(0, 1000), LeaseOwner: '', LeaseUntil: null
                }); }
                catch (ignored) {}
            }
        } finally {
            mutationFence = null;
        }
    });
    save('tenant', policy.Id, policy.Revision, {
        LastSyncTime: new Date().toISOString(), LastError: failed ? failed + '条记录待处理' : ''
    });
    var result = { Succeeded: succeeded, Failed: failed, Conflicts: conflicts, HasMore: changes.length === 100 };
    audit('Sync', target, '', result, key);
    return result;
}
function assignmentContext(target) {
    var policy = read('tenant', policyId(target));
    if (!policy || policy.Mode !== 'Managed') fail('请选择已经纳管的系统。');
    function dictionaries() { return { User: Object.create(null), Department: Object.create(null), Job: Object.create(null) }; }
    return { policy: policy, created: 0, maps: dictionaries(), roots: dictionaries() };
}
function addMember(target, sourceUserId, roleIds, key, referencesOnly, context) {
    var policy = context && context.policy || read('tenant', policyId(target));
    if (!policy || policy.Mode !== 'Managed') fail('请选择已经纳管的系统。');
    var members = referencesOnly ? [] : list('membership', { TargetOsClient: target, SourceUserId: sourceUserId });
    var prior = members.filter(function (member) { return member.SourceUserId === sourceUserId; });
    if (prior.length > 1) fail('企业人员存在重复系统成员关系，请先处理冲突。');
    if (prior.length && prior[0].AuthorizationSource !== 'Released') return { Existing: true, Member: prior[0] };
    var roots = context && context.roots || { User: Object.create(null), Department: Object.create(null), Job: Object.create(null) };
    function sourceRow(kind, id) {
        if (!roots[kind][id]) roots[kind][id] = row(actor.Owner, kind, id);
        var current = roots[kind][id];
        return current && Number(current.IsDeleted) !== 1 ? current : null;
    }
    var person = referencesOnly ? null : sourceRow('User', sourceUserId);
    if (!referencesOnly) {
        if (!person || builtInAdmin(person)) fail('企业人员不存在或属于内置管理员。');
        if (Number(person.State) !== 1) fail('企业人员已停用。');
        if (protectedUser(person) && !roleIds.length) fail('请为主租户管理员选择目标系统角色。');
        if (Number(person.EnterpriseDirectoryOnly) === 1 && Number(person.PwdRevision || 0) < 1)
            fail('请先为企业人员设置统一登录口令。');
    }
    var maps = context && context.maps || { Department: Object.create(null), Job: Object.create(null), User: Object.create(null) };
    var visiting = Object.create(null);
    function ensure(kind, sourceId) {
        if (!sourceId || sourceId === '00000000-0000-0000-0000-000000000000') return sourceId || '';
        if (maps[kind][sourceId]) return maps[kind][sourceId];
        if (!context || !context.links) {
            var active = list('link', { TargetOsClient: target, Kind: kind, SourceId: sourceId, State: 'Active' });
            if (active.length > 1) fail('存在多个活动目录映射，请先核对。');
            if (active.length) return maps[kind][sourceId] = active[0].TargetId;
        }
        var identityKey = kind + ':' + sourceId;
        if (visiting[identityKey]) fail('组织关联存在循环，不能创建系统成员。');
        visiting[identityKey] = true;
        var source = sourceRow(kind, sourceId);
        if (!source) fail('企业关联目录不存在：' + sourceId);
        var patch = makePatch(kind, source);
        function mapReference(value) {
            if (value === null || value === undefined || value === '') return value;
            var serialized = typeof value === 'string' && /^[\[{]/.test(value);
            var parsed = serialized ? parse(value, []) : value;
            function visit(item) {
                if (Array.isArray(item)) return item.map(visit);
                if (item && typeof item === 'object' && item.Id) return visit(item.Id);
                return ensure('Department', item);
            }
            var mapped = visit(parsed);
            return serialized ? JSON.stringify(mapped) : mapped;
        }
        if (kind === 'Department') patch.ParentId = ensure('Department', patch.ParentId);
        if (kind === 'Job') patch.Depts = mapReference(patch.Depts);
        if (kind === 'User') {
            patch.DeptId = ensure('Department', patch.DeptId);
            patch.DeptIds = mapReference(patch.DeptIds);
            var jobs = ids(source.Jobs).map(function (id) { return ensure('Job', id); });
            patch.Jobs = JSON.stringify(jobs);
        }
        var targetId = identity(['member-object', target, kind, sourceId]);
        var existing = row(target, kind, targetId);
        if (existing && !Object.keys(patch).every(function (field) {
            return JSON.stringify(patch[field]) === JSON.stringify(existing[field]);
        })) fail('此前创建的系统目录已变化，请先核对。');
        var applied = existing ? { Row: existing, Hash: hash(existing) }
            : atom({ Action: 'ApplyRow', Target: target, Kind: kind, Id: targetId, Patch: patch,
                ExpectedHash: '', PolicyId: policy.Id, PolicyRevision: policy.PolicyEpoch, RequestId: key });
        var linkId = identity([actor.Owner, target, kind, targetId]), link = read('link', linkId);
        save('link', linkId, link ? link.Revision : 0, {
            TargetOsClient: target, DomainKey: policy.DomainKey, Kind: kind, SourceId: sourceId, TargetId: targetId,
            State: 'Active', SourceHash: hash(source), TargetHash: applied.Hash, ManagedFieldsJson: JSON.stringify(Object.keys(patch))
        });
        if (context && kind === 'Department') context.created = (context.created || 0) + 1;
        maps[kind][sourceId] = targetId;
        delete visiting[identityKey];
        return targetId;
    }
    if (referencesOnly) return { ensure: ensure };
    var released = prior[0];
    var targetUserId = released ? released.TargetUserId : ensure('User', sourceUserId);
    if (released) {
        var retained = list('link', { TargetOsClient: target, Kind: 'User', SourceId: sourceUserId }).find(function (link) { return link.Kind === 'User' && link.TargetId === targetUserId && link.SourceId === sourceUserId; });
        var local = row(target, 'User', targetUserId);
        if (!retained || ['RetainedLocal', 'Active'].indexOf(retained.State) < 0
            || !local || protectedUser(local) || Number(local.IsDeleted) === 1 || hash(local) !== retained.TargetHash)
            fail('原本地帐号已变化，请先核对身份，避免用企业身份覆盖本地帐号。');
        if (retained.State !== 'Active') save('link', retained.Id, retained.Revision, { State: 'Active' }, managedAdmission(policy));
    }
    var membershipId = released ? released.Id : identity([actor.Owner, target, targetUserId]);
    var member = save('membership', membershipId, released ? released.Revision : 0, {
        TargetOsClient: target, DomainKey: policy.DomainKey, SourceUserId: sourceUserId, TargetUserId: targetUserId,
        Enabled: 1, RoleIdsJson: JSON.stringify(roleIds), JobIdsJson: JSON.stringify(ids(person.Jobs)),
        DepartmentIdsJson: JSON.stringify(parse(person.DeptIds, [])), AuthorizationSource: 'ExplicitAssignment',
        ExpiresTime: null, AdoptedCredentialRevision: released ? released.IndependentCredentialRevision : 0, IndependentCredentialRevision: 0
    }, managedAdmission(policy));
    queueChanges(target, key, false, null, { Kind: 'User', SourceId: sourceUserId });
    audit('AddMember', target, sourceUserId, { TargetUserId: targetUserId, RoleIds: roleIds }, key);
    return { Existing: false, Member: member };
}
try {
    var actor = atom({ Action: 'Actor' });
    if (input.Action === 'Bootstrap') {
        if (!actor.IsMaster || !actor.Administrator) return { Code: 1, Data: { Actor: actor, Tenants: [], Policies: [] } };
        return { Code: 1, Data: { Actor: actor, Tenants: atom({ Action: 'Tenants' }),
            LifecycleVersion: Number(actor.LifecycleVersion || 0) >= 2 ? 2 : 1,
            DirectoryPaging: Number(actor.DirectoryPaging || 0),
            Policies: actor.Installed ? list('tenant', {}).map(function (policy) {
                if (input.Compact) { delete policy.MappingJson; delete policy.PolicyJson; }
                return policy;
            }) : [] } };
    }
    if (!actor.IsMaster || !actor.Administrator) fail('请由主租户已授权管理员办理。');
    if (!actor.Installed) fail('请先安装企业目录责任应用资源。');
    var action = text(input.Action);
    if (action === 'Browse') {
        var kinds = { members: 'membership', jobs: 'job_grant', changes: 'change' };
        if (!Object.prototype.hasOwnProperty.call(kinds, input.Section)) fail('请选择目录列表。');
        return { Code: 1, Data: atom({ Action: 'Browse', Kind: kinds[input.Section], Target: input.Target,
            Page: input.Page || 1, Search: text(input.Search) }) };
    }
    if (action === 'Read') {
        var target = input.Target || actor.Owner;
        return { Code: 1, Data: { Rows: atom({ Action: 'ReadRows', Target: target, Kind: input.Kind, Page: input.Page || 1, Take: 100, Search: text(input.Search),
            Picker: input.Picker === true, Departments: input.Departments || [] }),
            RoleCatalog: input.Kind === 'Role' && !input.Picker ? atom({ Action: 'RoleCatalog', Target: target }) : null } };
    }
    if (action === 'Plans' && input.PreparingOnly && input.Target) return { Code: 1, Data: list('plan', { TargetOsClient: input.Target, Status: 'Preparing' }) };
    if (action === 'Plans') return { Code: 1, Data: list('plan', input.Target ? { TargetOsClient: input.Target } : {}) };
    if (action === 'Links') return { Code: 1, Data: list('link', { TargetOsClient: input.Target }) };
    if (action === 'Members') return { Code: 1, Data: linkedMembers(input.Target) };
    if (action === 'Changes') return { Code: 1, Data: list('change', input.Target ? { TargetOsClient: input.Target } : {}) };
    if (action === 'JobGrants') return { Code: 1, Data: list('job_grant', input.Target ? { TargetOsClient: input.Target } : {}) };
    if (action === 'ReadOne') return { Code: 1, Data: row(input.Target || actor.Owner, input.Kind, input.Id) };
    if (action === 'ReadForEdit') {
        lifecycleRequired();
        return { Code: 1, Data: atom({ Action: 'ReadForEdit', Target: input.Target || actor.Owner, Kind: input.Kind, Id: input.Id }) };
    }
    if (action === 'ResumeWorker') return { Code: 1, Data: atom({ Action: 'EnsureWorker' }) };
    if (action === 'ConflictPreview') {
        var change = read('change', input.Id);
        if (!change || ['Failed','Conflict'].indexOf(change.Status) < 0) fail('同步任务已变化。');
        var policy = read('tenant', policyId(change.TargetOsClient));
        if (!policy || policy.Mode !== 'Managed' || Number(policy.PolicyEpoch) !== Number(change.PolicyRevision))
            fail('旧纳管版本的任务不能重试，请重新核对目录。');
        var targetRow = row(change.TargetOsClient, change.Kind, change.TargetId);
        var sourceRow = row(actor.Owner, change.Kind, change.SourceId);
        return { Code: 1, Data: {
            Hash: hash({ Revision: change.Revision, Target: targetRow, Source: sourceRow, PolicyEpoch: policy.PolicyEpoch }),
            Message: '已重新读取目标“' + label(change.Kind, targetRow || {}) + '”和企业目录中的最新资料。'
        } };
    }
    var stableRequestId = requestId();
    if (action === 'Sweep') {
        if (!actor.BackgroundTaskId) fail('自动扫描只能在真实持久后台上下文中执行。');
        var policies = list('tenant', { Mode: 'Managed' });
        if (!policies.length) return { Code: 1, Data: { BackgroundTask: { HasMore: false, Msg: '当前没有需要同步的纳管系统。' } } };
        var checkpoint = input.Checkpoint || {}, nextTarget = Number(checkpoint.NextTarget || 0) % policies.length;
        var sourceSnapshot = snapshot(actor.Owner, false), summaries = [];
        for (var step = 0; step < Math.min(2, policies.length); step++) {
            var selected = policies[(nextTarget + step) % policies.length];
            var sweepRequestId = identity([actor.BackgroundTaskId, Number(checkpoint.Cycle || 0), selected.Id]);
            try {
                queueChanges(selected.TargetOsClient, sweepRequestId, true, sourceSnapshot);
                summaries.push({ Target: selected.TargetOsClient, Result: executeChanges(selected.TargetOsClient, sweepRequestId, sourceSnapshot) });
            } catch (error) {
                var currentPolicy = read('tenant', selected.Id);
                save('tenant', selected.Id, currentPolicy.Revision, { LastError: text(error.message).slice(0, 1000) });
                summaries.push({ Target: selected.TargetOsClient, Result: { Failed: 1, Message: text(error.message) } });
            }
        }
        return { Code: 1, Data: {
            Results: summaries, BackgroundTask: { HasMore: true, NextDelaySeconds: 10,
                Msg: '企业目录自动核对与恢复',
                Checkpoint: { NextTarget: (nextTarget + Math.min(2, policies.length)) % policies.length,
                    Cycle: Number(checkpoint.Cycle || 0) + 1 } }
        } };
    }
    if (action === 'Plan') {
        assertTarget(input.Target);
        return { Code: 1, Data: createPlan(input.Target, stableRequestId, true) };
    }
    if (action === 'Adopt') return { Code: 1, Data: adopt(input.Target, stableRequestId) };
    if (action === 'RetryConflict') {
        var change = read('change', input.Id);
        if (!change || change.Revision !== input.ExpectedRevision || ['Failed','Conflict'].indexOf(change.Status) < 0) fail('同步任务已变化。');
        var policy = read('tenant', policyId(change.TargetOsClient));
        if (!policy || policy.Mode !== 'Managed' || Number(policy.PolicyEpoch) !== Number(change.PolicyRevision))
            fail('旧版本任务不能重试。');
        var targetRow = row(change.TargetOsClient, change.Kind, change.TargetId);
        var sourceRow = row(actor.Owner, change.Kind, change.SourceId);
        if (hash({ Revision: change.Revision, Target: targetRow, Source: sourceRow, PolicyEpoch: policy.PolicyEpoch }) !== input.ExpectedHash)
            fail('冲突预览已经变化，请重新核对。');
        var retried = save('change', change.Id, change.Revision, {
            Status: 'Pending', ExpectedTargetHash: hash(targetRow), AttemptCount: 0, LastError: '', LeaseOwner: '', LeaseUntil: null
        });
        audit('RetryConflict', change.TargetOsClient, change.TargetId,
            { PreviousAttempts: change.AttemptCount, PreviousError: change.LastError }, stableRequestId);
        atom({ Action: 'EnsureWorker' });
        return { Code: 1, Data: retried };
    }
    if (action === 'Prepare') {
        var plan = read('plan', input.PlanId);
        if (!plan) fail('接入计划不存在。');
        if (!actor.BackgroundTaskId && (input.Resolutions || []).length > 200)
            return { Code: 1, Data: atom({ Action: 'QueuePreparation', PlanId: plan.Id, Resolutions: input.Resolutions, RequestId: stableRequestId }) };
        return { Code: 1, Data: prepare(plan, input.Resolutions || [], stableRequestId) };
    }
    if (action === 'Activate') {
        var plan = read('plan', input.PlanId);
        if (!plan) fail('接入计划不存在。');
        return { Code: 1, Data: activate(plan, stableRequestId) };
    }
    if (action === 'QueueSync') return { Code: 1, Data: queueChanges(input.Target, stableRequestId) };
    if (action === 'RunSync') return { Code: 1, Data: executeChanges(input.Target, stableRequestId) };
    if (action === 'SaveSource') {
        if (!input.Id) input.Id = identity(['source-create', input.Kind, stableRequestId]);
        var updated = atom({ Action: 'ApplyRow', Target: actor.Owner, Kind: input.Kind,
            Id: input.Id, Patch: input.Patch, ExpectedHash: input.ExpectedHash, RequestId: stableRequestId });
        var affected = list('link', { Kind: input.Kind, SourceId: input.Id, State: 'Active' }), targets = {};
        affected.forEach(function (link) { targets[link.TargetOsClient] = true; });
        Object.keys(targets).forEach(function (target) {
            queueChanges(target, stableRequestId, false, null,
                { Kind: input.Kind, SourceId: input.Id });
        });
        audit('SaveSource', actor.Owner, input.Id, { Kind: input.Kind, Hash: updated.Hash }, stableRequestId);
        return { Code: 1, Data: updated };
    }
    if (action === 'SaveLocal') {
        lifecycleRequired();
        assertTarget(input.Target);
        var localPolicy = read('tenant', policyId(input.Target));
        if (!localPolicy || localPolicy.Mode !== 'Managed') fail('目标系统已变更纳管状态，请重新打开目录。');
        var localUpdated = atom({ Action: 'ApplyRow', LocalOnly: true, Target: input.Target, Kind: input.Kind,
            Id: input.Id, Patch: input.Patch, ExpectedHash: input.ExpectedHash, PolicyId: localPolicy.Id, PolicyRevision: localPolicy.PolicyEpoch });
        audit('SaveLocal', input.Target, input.Id, { Kind: input.Kind, Hash: localUpdated.Hash }, stableRequestId);
        return { Code: 1, Data: localUpdated };
    }
    if (action === 'SyncDepartments') {
        assertTarget(input.Target);
        var organizationContext = assignmentContext(input.Target);
        var departments = atom({ Action: 'ReadRows', Target: actor.Owner, Kind: 'Department', Page: input.Page || 1, Take: 100 });
        organizationContext.roots.Department = index(departments);
        // 仅开放 Department，递归补齐跨页祖先。已建立的映射继续走带版本与冲突校验的工作器。
        var references = addMember(input.Target, null, null, stableRequestId, true, organizationContext);
        departments.forEach(function (department) { references.ensure('Department', department.Id); });
        var summary = { Created: organizationContext.created, HasMore: departments.length === 100 };
        audit(action, input.Target, 'Department', summary, stableRequestId);
        return { Code: 1, Data: summary };
    }
    if (action === 'AddMembers' || action === 'AddMember') {
        var roles = Object.create(null);
        if (!Array.isArray(input.RoleIds) || input.RoleIds.length > 100) fail('请选择目标系统角色。');
        input.RoleIds.forEach(function (id) {
            var role = row(input.Target, 'Role', id);
            if (role && Number(role.IsDeleted) !== 1) roles[id] = role;
        });
        input.RoleIds.forEach(function (id) { if (!roles[id] || Number(roles[id].Level) >= 9999) fail('应用角色无效或包含管理员权限。'); });
        if (action === 'AddMember') return { Code: 1, Data: addMember(input.Target, input.SourceUserId, input.RoleIds, stableRequestId) };
        if (!Array.isArray(input.SourceUserIds) || !input.SourceUserIds.length || input.SourceUserIds.length > 50)
            fail('每批请选择 1 至 50 名人员。');
        var batch = assignmentContext(input.Target);
        var people = input.SourceUserIds.filter(function (id, i, values) { return values.indexOf(id) === i; });
        return { Code: 1, Data: people.map(function (id) {
            try {
                var outcome = addMember(input.Target, id, input.RoleIds, identity([stableRequestId, id]), false, batch);
                return { SourceUserId: id, Status: Number(outcome.Member.Enabled) !== 1 ? 'disabled' : outcome.Existing ? 'existing' : 'added' };
            } catch (error) {
                return { SourceUserId: id, Status: 'failed', Message: text(error.message).slice(0, 240) };
            }
        }) };
    }
    if (action === 'ReadAssignments') {
        if (!Array.isArray(input.SourceUserIds) || input.SourceUserIds.length > 50) fail('成员核对数量无效。');
        return { Code: 1, Data: input.SourceUserIds.map(function (id) {
            var matches = list('membership', { TargetOsClient: input.Target, SourceUserId: id });
            var member = matches.length === 1 && matches[0].AuthorizationSource !== 'Released' ? matches[0] : null;
            return { SourceUserId: id, Status: !member ? 'unknown' : Number(member.Enabled) === 1 ? 'existing' : 'disabled' };
        }) };
    }
    if (action === 'SaveRole') {
        var policy = read('tenant', policyId(input.Target));
        if (!policy || policy.Mode !== 'Managed') fail('请选择已经纳管的系统。');
        if (Object.prototype.hasOwnProperty.call(input.Patch || {}, 'IsDeleted')) fail('请通过角色退役操作处理授权回收。');
        if (!input.Id) input.Id = identity(['role-create', input.Target, stableRequestId]);
        var updated = atom({ Action: 'ApplyRow', Target: input.Target, Kind: 'Role', Id: input.Id,
            Patch: input.Patch, ExpectedHash: input.ExpectedHash, PolicyId: policy.Id, PolicyRevision: policy.PolicyEpoch,
            RoleDetails: input.RoleDetails || null, ExpectedPermissionHash: input.ExpectedPermissionHash || '', RequestId: stableRequestId });
        audit('SaveRole', input.Target, input.Id, { Hash: updated.Hash, PermissionBranches: Object.keys(input.RoleDetails || {}) }, stableRequestId);
        return { Code: 1, Data: updated };
    }
    if (action === 'RetireRole') {
        var rolePolicy = read('tenant', policyId(input.Target));
        if (!rolePolicy || rolePolicy.Mode !== 'Managed') fail('请选择已经纳管的系统。');
        var reviewedRole = Number(actor.LifecycleVersion || 0) >= 2
            ? atom({ Action: 'ReadForEdit', Target: input.Target, Kind: 'Role', Id: input.Id }) : null;
        var retiringRole = reviewedRole ? reviewedRole.Row : row(input.Target, 'Role', input.Id);
        if (!retiringRole || Number(retiringRole.Level) >= 9999 || (reviewedRole ? reviewedRole.Hash : hash(retiringRole)) !== input.ExpectedHash)
            fail('角色已变化或受系统保护，请刷新后重试。');
        // 先收回企业授权来源。中断时旧会话已由成员版本/实时角色集合门禁拒绝，可重新执行收敛。
        list('membership', { TargetOsClient: input.Target }).forEach(function (member) {
            var explicitRoles = ids(member.RoleIdsJson);
            if (explicitRoles.indexOf(input.Id) >= 0) save('membership', member.Id, member.Revision, {
                RoleIdsJson: JSON.stringify(explicitRoles.filter(function (id) { return id !== input.Id; }))
            });
        });
        list('job_grant', { TargetOsClient: input.Target }).forEach(function (grant) {
            var roleIds = ids(grant.RoleIdsJson);
            if (roleIds.indexOf(input.Id) >= 0) save('job_grant', grant.Id, grant.Revision, {
                RoleIdsJson: JSON.stringify(roleIds.filter(function (id) { return id !== input.Id; }))
            });
        });
        var retired = atom({ Action: 'ApplyRow', Target: input.Target, Kind: 'Role', Id: input.Id,
            Patch: { IsDeleted: 1 }, ExpectedHash: input.ExpectedHash, PolicyId: rolePolicy.Id,
            PolicyRevision: rolePolicy.PolicyEpoch, RequestId: stableRequestId });
        queueChanges(input.Target, stableRequestId);
        audit('RetireRole', input.Target, input.Id, { HistoricalRoleIdPreserved: true }, stableRequestId);
        return { Code: 1, Data: retired };
    }
    if (action === 'SaveMember') {
        var member = read('membership', input.Id);
        var memberPolicy = read('tenant', policyId(input.Target));
        if (!member || member.AuthorizationSource === 'Released' || Number(member.IsDeleted) === 1
            || member.TargetOsClient !== input.Target || memberPolicy?.Mode !== 'Managed') fail('系统成员关系不存在或已冻结，请刷新。');
        if (!Array.isArray(input.RoleIds)) fail('请选择本系统角色。');
        var roleCatalog = atom({ Action: 'RoleCatalog', Target: input.Target });
        var roles = index(roleCatalog.Roles);
        input.RoleIds.forEach(function (id) { if (!roles[id] || Number(roles[id].Level) >= 9999) fail('角色无效或包含平台管理权限。'); });
        var savedMember = save('membership', member.Id, input.ExpectedRevision, {
            Enabled: input.Enabled ? 1 : 0, RoleIdsJson: JSON.stringify(input.RoleIds),
            AuthorizationSource: 'ExplicitAssignment', ExpiresTime: input.ExpiresTime || null
        }, managedAdmission(memberPolicy));
        queueChanges(input.Target, stableRequestId, false, null, { Kind: 'User', SourceId: member.SourceUserId });
        audit('SaveMember', input.Target, member.SourceUserId, { Enabled: !!input.Enabled, Roles: input.RoleIds }, stableRequestId);
        return { Code: 1, Data: savedMember };
    }
    if (action === 'RemoveMember') {
        lifecycleRequired();
        assertTarget(input.Target);
        var removal = atom({ Action: 'RemoveMember', Target: input.Target, PolicyId: policyId(input.Target),
            MemberId: input.Id, ExpectedRevision: input.ExpectedRevision });
        audit('RemoveMember', input.Target, input.Id, { AccountRetained: removal.AccountRetained === true }, stableRequestId);
        return { Code: 1, Data: removal };
    }
    if (action === 'SaveJobGrant') {
        assertTarget(input.Target);
        var managedPolicy = read('tenant', policyId(input.Target));
        if (!managedPolicy || managedPolicy.Mode !== 'Managed') fail('请选择已经纳管的系统。');
        if (!row(actor.Owner, 'Job', input.SourceJobId)) fail('岗位不存在。');
        var availableRoles = index(atom({ Action: 'RoleCatalog', Target: input.Target }).Roles);
        if (!Array.isArray(input.RoleIds)) fail('请选择本系统角色。');
        input.RoleIds.forEach(function (id) { if (!availableRoles[id] || Number(availableRoles[id].Level) >= 9999)
            fail('岗位角色无效或包含管理员权限。'); });
        var grantId = identity([input.Target, input.SourceJobId]), oldGrant = read('job_grant', grantId);
        var savedGrant = save('job_grant', grantId, oldGrant ? input.ExpectedRevision : 0, {
            TargetOsClient: input.Target, DomainKey: input.DomainKey || actor.Owner,
            SourceJobId: input.SourceJobId, RoleIdsJson: JSON.stringify(input.RoleIds || []), Enabled: input.Enabled ? 1 : 0
        }, managedAdmission(managedPolicy));
        queueChanges(input.Target, stableRequestId);
        audit('SaveJobGrant', input.Target, input.SourceJobId, { Enabled: !!input.Enabled }, stableRequestId);
        return { Code: 1, Data: savedGrant };
    }
    if (action === 'StageIndependentCredential') {
        var memberToStage = read('membership', input.Id);
        if (!memberToStage || memberToStage.AuthorizationSource === 'Released'
            || Number(memberToStage.IsDeleted) === 1 || memberToStage.TargetOsClient !== input.Target)
            fail('系统成员关系不存在。');
        var staged = atom({ Action: 'StageIndependentCredential', Target: input.Target, MemberId: input.Id,
            ExpectedRevision: input.ExpectedRevision, ExpectedHash: input.ExpectedHash, Password: input.Password });
        audit('StageIndependentCredential', input.Target, input.Id, { IndependentCredentialReady: true }, stableRequestId);
        return { Code: 1, Data: staged };
    }
    if (action === 'DetachPlan') {
        var policy = read('tenant', policyId(input.Target));
        if (!policy || ['Managed', 'Detaching'].indexOf(policy.Mode) < 0) fail('系统尚未纳管。');
        if (Number(actor.LifecycleVersion || 0) >= 2) {
            var remainingMembers = linkedMembers(input.Target);
            var canAbort = !remainingMembers.some(function (member) { return /^Exit/.test(member.AuthorizationSource || ''); });
            return { Code: 1, Data: { PolicyId: policy.Id, Revision: policy.Revision, LifecycleVersion: 2,
                ExitHash: policy.Mode === 'Detaching' ? policy.ExitPlanHash : hash([policy.Id, policy.Revision, policy.PolicyEpoch]),
                ExitRequestId: policy.ExitRequestId, TotalMembers: remainingMembers.length, CanAbort: canAbort } };
        }
        var savedSnapshot = snapshot(input.Target), members = list('membership', { TargetOsClient: input.Target });
        var readiness = atom({ Action: 'ExitReadiness', Target: input.Target });
        return { Code: 1, Data: { PolicyId: policy.Id, Revision: policy.Revision,
            ExitHash: policy.Mode === 'Detaching' ? policy.ExitPlanHash : hash({ Policy: policy, Snapshot: savedSnapshot, Members: members }),
            Members: members, Readiness: readiness, RequiresIndependentLoginVerification: true } };
    }
    if (action === 'Detach') {
        var policy = read('tenant', policyId(input.Target));
        if (Number(actor.LifecycleVersion || 0) >= 2 && input.AutoPrepare === true) {
            if (!policy) fail('系统尚未纳管。');
            if (policy.Mode === 'Managed') {
                if (policy.Revision !== input.ExpectedRevision
                    || hash([policy.Id, policy.Revision, policy.PolicyEpoch]) !== input.ExpectedHash)
                    fail('退出预检已变化，请重新打开后确认。');
                policy = save('tenant', policy.Id, policy.Revision, {
                    Mode: 'Detaching', PolicyEpoch: Number(policy.PolicyEpoch) + 1, ExitPlanHash: input.ExpectedHash,
                    ExitRequestId: stableRequestId, ExitStartedTime: new Date().toISOString()
                });
            }
            var receipt = atom({ Action: 'ProcessExitBatch', Target: input.Target, PolicyId: policy.Id, ExpectedHash: input.ExpectedHash });
            if (receipt.Completed) audit('Detach', input.Target, policy.Id, receipt.Summary, policy.ExitRequestId || stableRequestId);
            return { Code: 1, Data: receipt };
        }
        if (!policy || ['Managed', 'Detaching'].indexOf(policy.Mode) < 0 || policy.Revision !== input.ExpectedRevision) fail('纳管配置已变化。');
        var exitHash = policy.Mode === 'Detaching' ? policy.ExitPlanHash : hash({ Policy: policy, Snapshot: snapshot(input.Target),
            Members: list('membership', { TargetOsClient: input.Target }) });
        if (exitHash !== input.ExpectedHash || input.IndependentLoginVerified !== true)
            fail('退出预检已变化，或尚未验证独立登录方式。');
        var readiness = atom({ Action: 'ExitReadiness', Target: input.Target });
        if (!readiness.Ready) fail('仍有成员尚未完成独立登录准备，请先处理后再退出。');
        var detaching = policy.Mode === 'Detaching' ? policy : save('tenant', policy.Id, policy.Revision, {
            Mode: 'Detaching', PolicyEpoch: Number(policy.PolicyEpoch) + 1, ExitPlanHash: exitHash,
            ExitRequestId: stableRequestId, ExitStartedTime: new Date().toISOString()
        });
        atom({ Action: 'RevokeManagedSessions', Target: input.Target });
        var detached = save('tenant', policy.Id, detaching.Revision, { Mode: 'Independent',
            PolicyEpoch: Number(detaching.PolicyEpoch) + 1, LastError: '', ExitPlanHash: '', ExitRequestId: '' });
        audit('Detach', input.Target, policy.Id, { BusinessRowsPreserved: true, OldWorkersFenced: true }, stableRequestId);
        return { Code: 1, Data: detached };
    }
    if (action === 'AbortDetach') {
        var policy = read('tenant', policyId(input.Target));
        if (!policy || policy.Mode !== 'Detaching' || policy.Revision !== input.ExpectedRevision) fail('退出状态已变化。');
        if (Number(actor.LifecycleVersion || 0) >= 2
            && linkedMembers(input.Target).some(function (member) { return /^Exit/.test(member.AuthorizationSource || ''); }))
            fail('已有帐号完成独立登录交接，请继续退出。');
        var restored = save('tenant', policy.Id, policy.Revision, {
            Mode: 'Managed', PolicyEpoch: Number(policy.PolicyEpoch) + 1, ExitPlanHash: '', ExitRequestId: '', LastError: ''
        });
        queueChanges(input.Target, stableRequestId);
        atom({ Action: 'EnsureWorker' });
        audit('AbortDetach', input.Target, policy.Id, { OldWorkersFenced: true }, stableRequestId);
        return { Code: 1, Data: restored };
    }
    return { Code: 0, Msg: '不支持的企业目录动作。' };
} catch (error) {
    if (error.DirectoryContinuation) return { Code: 1, Data: { BackgroundTask: {
        HasMore: true, NextDelaySeconds: 0, Msg: '接入准备已保存检查点，继续处理剩余记录。',
        Checkpoint: { PersistedWrites: Number(input._BackgroundTaskCheckpoint && input._BackgroundTaskCheckpoint.PersistedWrites || 0) + preparationWrites }
    } } };
    return { Code: 0, Msg: text(error.message || '企业目录操作未完成。') };
}
