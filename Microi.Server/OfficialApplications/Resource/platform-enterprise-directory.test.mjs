import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const code = readFileSync(new URL('./platform-enterprise-directory.js', import.meta.url), 'utf8');
const execute = new Function('V8', code);
const clone = value => value == null ? value : structuredClone(value);
const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
};
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

test('directory lifecycle resolves the editable tenant and keeps local patches local', () => {
    const api = fixture();
    api.actor.LifecycleVersion = 2;
    assert.equal(api.request('Adopt', { Target: 'A' }).Code, 1);
    const local = api.request('ReadForEdit', { Target: 'A', Kind: 'User', Id: 'same-local-user-id' }).Data;
    assert.equal(local.Scope, 'Local');
    assert.equal(api.request('SaveLocal', { Target: 'A', Kind: 'User', Id: local.Row.Id,
        ExpectedHash: local.Hash, Patch: { Name: 'Local name' } }).Code, 1);
    assert.equal(api.directories.get('A').User[0].Name, 'Local name');
    assert.notEqual(api.directories.get('main').User[0].Name, 'Local name');
    const assignment = api.request('AddMember', { Target: 'A', SourceUserId: 'person-main', RoleIds: ['role-A'] });
    assert.equal(assignment.Code, 1);
    const member = assignment.Data.Member;
    const edit = api.request('ReadForEdit', { Target: 'A', Kind: 'User', Id: member.TargetUserId }).Data;
    assert.equal(edit.Scope, 'Source');
    assert.equal(edit.Row.Id, 'person-main');
    assert.equal(edit.Target, 'main');
    assert.equal(api.request('RemoveMember', { Target: 'A', Id: member.Id, ExpectedRevision: member.Revision }).Code, 1);
    assert.deepEqual(api.request('Members', { Target: 'A' }).Data, []);
    assert.equal(api.request('SaveMember', { Target: 'A', Id: member.Id, ExpectedRevision: member.Revision + 1,
        Enabled: true, RoleIds: ['role-A'] }).Code, 0);
});

test('automatic system exit resumes the original plan without per-member confirmation', () => {
    const api = fixture();
    api.actor.LifecycleVersion = 2;
    assert.equal(api.request('Adopt', { Target: 'A' }).Code, 1);
    const plan = api.request('DetachPlan', { Target: 'A' }).Data;
    const request = { Target: 'A', ExpectedRevision: plan.Revision, ExpectedHash: plan.ExitHash, RequestId: randomUUID(), AutoPrepare: true };
    assert.equal(api.request('Detach', { ...request, ExpectedHash: 'stale' }).Code, 0);
    assert.deepEqual(api.request('Detach', request).Data, { Completed: false, Remaining: 1 });
    const resumed = api.request('DetachPlan', { Target: 'A' }).Data;
    assert.equal(resumed.ExitHash, plan.ExitHash);
    assert.equal(resumed.ExitRequestId, request.RequestId);
    assert.equal(api.request('Detach', request).Data.Completed, true);
});

function executeMembershipChange(api, sql, parameters) {
    if (api.failure?.({ Action: 'MembershipArchive', ...parameters })) throw new Error('InjectedFailure');
    const database = new DatabaseSync(':memory:');
    const scope = 'Id,Revision,TargetOsClient,RuntimeType,RuntimeNetwork,IsDeleted';
    const columns = {
        membership: `${scope},TargetUserId,SourceUserId,AuthorizationSource,UpdateTime`,
        tenant: `${scope},Mode`,
        link: `${scope},TargetId,SourceId,Kind,State`
    };
    try {
        for (const [kind, fields] of Object.entries(columns)) {
            const names = fields.split(',');
            const table = `mci_enterprise_directory_${kind}`;
            database.exec(`CREATE TABLE ${table} (${names.join(',')})`);
            const insert = database.prepare(`INSERT INTO ${table} VALUES (${names.map(() => '?').join(',')})`);
            for (const row of api.stores.get(kind)?.values() ?? []) {
                insert.run(...names.map(name => row[name] ?? null));
            }
        }
        const changed = database.prepare(sql).run(parameters).changes;
        if (changed === 1) {
            const row = api.stores.get('membership').get(parameters.id);
            Object.assign(row, { IsDeleted: parameters.deleted, Revision: row.Revision + 1 });
        }
        return changed;
    } finally {
        database.close();
    }
}

function fixture() {
    const stores = new Map();
    const directories = new Map();
    const changes = [];
    const actor = { Owner: 'main', ActorId: 'admin-id', IsMaster: true, Administrator: true, Installed: true,
        RuntimeType: 'Product', RuntimeNetwork: 'Internet' };
    const makeDirectory = target => ({
        Department: [{ Id: `department-${target}`, Name: '采购部', ParentId: '', Code: 'PURCHASE', Sort: 10, State: 1, IsDeleted: 0 }],
        Job: [{ Id: `job-${target}`, JobName: '采购主管', JobLevel: 5, Depts: JSON.stringify([`department-${target}`]), IsDeleted: 0 }],
        User: [{ Id: 'same-local-user-id', Account: 'employee', Name: '张三', Email: 'employee@example.test', Phone: '',
            State: 1, DeptId: `department-${target}`, DeptName: '采购部', DeptIds: JSON.stringify([`department-${target}`]),
            Jobs: JSON.stringify([`job-${target}`]), RoleIds: JSON.stringify([`role-${target}`]), Level: 1, IsDeleted: 0 }],
        Role: [{ Id: `role-${target}`, Name: '采购管理', Level: 1, DeptIds: '[]', IsDeleted: 0 }]
    });
    const main = makeDirectory('main');
    main.User[0].Id = 'person-main';
    directories.set('main', main);
    for (const target of 'ABCDEFGHIJ') directories.set(target, makeDirectory(target));
    const api = {
        stores, directories, changes, actor,
        failure: null, adoptionIssues: [],
        call(parameters) {
            if (api.failure?.(parameters)) throw new Error('InjectedFailure');
            const table = kind => {
                if (!stores.has(kind)) stores.set(kind, new Map());
                return stores.get(kind);
            };
            const action = parameters.Action;
            let data;
            if (action === 'Actor') data = actor;
            else if (action === 'Hash') data = hash(parameters.Value);
            else if (action === 'EnsureWorker') data = { TaskId: 'fixture-worker', Existing: true };
            else if (action === 'ExitReadiness') data = { Ready: true, Pending: [] };
            else if (action === 'AdoptionReadiness') {
                const pending = [...api.adoptionIssues];
                for (const member of table('membership').values()) {
                    if (member.TargetOsClient !== parameters.Target || member.IsDeleted || member.Enabled !== 1) continue;
                    const person = main.User.find(user => user.Id === member.SourceUserId);
                    if (person?.EnterpriseDirectoryOnly === 1 && person.PwdRevision <= 1) {
                        pending.push({ SourceUserId: member.SourceUserId, TargetUserId: member.TargetUserId, Reason: '请先设置企业统一密码' });
                    }
                }
                data = { Ready: !pending.length, Pending: pending };
            }
            else if (action === 'RevokeManagedSessions') data = {};
            else if (action === 'Tenants') data = [...directories.keys()].filter(target => target !== 'main').map(OsClient => ({ OsClient }));
            else if (action === 'ReadStore') data = table(parameters.Kind).get(parameters.Id) || null;
            else if (action === 'ListStore') {
                data = [...table(parameters.Kind).values()].filter(row => !row.IsDeleted &&
                    Object.entries(parameters.Filters || {}).every(([key, value]) => row[key] === value));
                data.sort((left, right) => left.Id.localeCompare(right.Id));
                data = data.slice(((parameters.Page || 1) - 1) * 100, (parameters.Page || 1) * 100);
            } else if (action === 'CasStore') {
                const current = table(parameters.Kind).get(parameters.Id);
                if ((current?.Revision || 0) !== parameters.ExpectedRevision) throw new Error('CAS conflict');
                data = { RuntimeType: actor.RuntimeType, RuntimeNetwork: actor.RuntimeNetwork, IsDeleted: 0,
                    ...current, ...clone(parameters.Values), Id: parameters.Id, Revision: parameters.ExpectedRevision + 1 };
                table(parameters.Kind).set(data.Id, data);
            } else if (action === 'ReadRows') {
                const rows = directories.get(parameters.Target)[parameters.Kind];
                data = rows.slice((parameters.Page - 1) * parameters.Take, parameters.Page * parameters.Take);
            } else if (action === 'ReadRow') {
                data = directories.get(parameters.Target)[parameters.Kind].find(row => row.Id === parameters.Id) || null;
            } else if (action === 'ReadForEdit') {
                const link = [...table('link').values()].find(link => link.TargetOsClient === parameters.Target
                    && link.Kind === parameters.Kind && link.TargetId === parameters.Id && link.State === 'Active');
                const target = link ? 'main' : parameters.Target;
                const row = directories.get(target)[parameters.Kind].find(row => row.Id === (link?.SourceId || parameters.Id));
                data = { Target: target, Scope: target === 'main' ? 'Source' : 'Local', Row: row, Hash: hash(row) };
            } else if (action === 'RemoveMember') {
                const member = table('membership').get(parameters.MemberId);
                if (!member || member.TargetOsClient !== parameters.Target || member.Revision !== parameters.ExpectedRevision)
                    throw new Error('成员授权已变化');
                Object.assign(member, { AuthorizationSource: 'Released', Enabled: 0, Revision: member.Revision + 1 });
                data = { Removed: true, AccountRetained: true };
            } else if (action === 'ProcessExitBatch') {
                const policy = table('tenant').get(parameters.PolicyId);
                if (policy.Mode !== 'Detaching' || policy.ExitPlanHash !== parameters.ExpectedHash) throw new Error('退出已变化');
                if (!api.exitBatchProcessed) {
                    api.exitBatchProcessed = true;
                    data = { Completed: false, Remaining: 1 };
                } else {
                    Object.assign(policy, { Mode: 'Independent', PolicyEpoch: policy.PolicyEpoch + 1, Revision: policy.Revision + 1 });
                    data = { Completed: true, Summary: { ExitPrepared: 1, ExitReset: 0, ExitInactive: 0 } };
                }
            } else if (action === 'RoleCatalog') {
                data = { Menus: [{ Id: `menu-${parameters.Target}`, Name: '采购', ParentId: '' }],
                    Roles: directories.get(parameters.Target).Role, Limits: [] };
            } else if (action === 'ApplyRow' || action === 'ApplyMembership') {
                const rows = directories.get(parameters.Target)[parameters.Kind];
                const position = rows.findIndex(row => row.Id === parameters.Id);
                const current = rows[position];
                if ((current ? hash(current) : '') !== parameters.ExpectedHash) throw new Error('目标数据已变化');
                if (parameters.Target !== 'main') {
                    const policy = table('tenant').get(parameters.PolicyId);
                    if (policy.Mode !== 'Managed' || policy.PolicyEpoch !== parameters.PolicyRevision) throw new Error('旧任务失效');
                }
                const next = { ...current, ...clone(parameters.Patch), Id: parameters.Id };
                if (!current && parameters.Kind === 'User') { next.EnterpriseDirectoryOnly = 1; next.PwdRevision = 1; next.Level = 1; next.RoleIds = '[]'; }
                if (action === 'ApplyMembership') next.RoleIds = JSON.stringify(parameters.RoleIds);
                if (position < 0) rows.push(next);
                else rows[position] = next;
                changes.push({ Target: parameters.Target, Kind: parameters.Kind, Id: parameters.Id });
                data = { Id: next.Id, Row: next, Hash: hash(next) };
            } else throw new Error(`Unknown native action ${action}`);
            return { Code: 1, Data: clone(data) };
        },
        run(input) {
            return execute({ Param: clone(input), Db: {
                FromSql(sql) {
                    const parameters = {};
                    const query = {
                        AddInParameter(name, value) { parameters[name] = value; return query; },
                        ExecuteNonQuery() { return executeMembershipChange(api, sql, parameters); }
                    };
                    return query;
                }
            }, Method: {
                EnterpriseDirectoryAtom: parameters => api.call(JSON.parse(parameters)),
                NewGuid: () => randomUUID()
            } });
        },
        request(Action, parameters = {}) {
            return api.run({ Action, RequestId: randomUUID(), ...parameters });
        }
    };
    return api;
}

function resolutions(api, plan, disposition = 'Bind') {
    const candidates = JSON.parse(plan.SummaryJson).Candidates;
    return candidates.filter(candidate => !candidate.Protected).map(candidate => ({
        Kind: candidate.Kind, TargetId: candidate.TargetId, Disposition: disposition,
        SourceId: candidate.CandidateSourceIds[0]?.Id
    }));
}

function prepareImportedMember(api) {
    Object.assign(api.directories.get('A').User[0], { DeptId: '', DeptName: '', DeptIds: '[]', Jobs: '[]' });
    const planned = api.request('Plan', { Target: 'A' });
    const selected = resolutions(api, planned.Data, 'KeepLocal').map(resolution =>
        resolution.Kind === 'User' ? { ...resolution, Disposition: 'Import', NewAccount: 'imported-employee' } : resolution);
    const prepared = api.request('Prepare', { PlanId: planned.Data.Id, Resolutions: selected });
    assert.equal(prepared.Code, 1, prepared.Msg);
    return prepared.Data;
}

test('latest keep-local plan ignores abandoned prepared members and keeps original user access', () => {
    const api = fixture();
    prepareImportedMember(api);
    const plan = api.request('Plan', { Target: 'A' }).Data;
    const prepared = api.request('Prepare', { PlanId: plan.Id, Resolutions: resolutions(api, plan, 'KeepLocal') });
    assert.equal(prepared.Code, 1, prepared.Msg);
    const original = clone(api.directories.get('A'));
    const adopted = api.request('Adopt', { Target: 'A' });
    assert.equal(adopted.Code, 1, adopted.Msg);
    assert.equal(adopted.Data.Ready, true);
    assert.equal(adopted.Data.Policy.Mode, 'Managed');
    assert.deepEqual(api.directories.get('A'), original);
    assert.deepEqual(JSON.parse(adopted.Data.Policy.PolicyJson).LocalObjects.User, ['same-local-user-id']);
    assert.deepEqual(api.request('Members', { Target: 'A' }).Data, []);
    const member = [...api.stores.get('membership').values()][0];
    assert.equal(member.IsDeleted, 1);
    assert.equal(member.TargetUserId, 'same-local-user-id');
    assert.equal(api.request('StageIndependentCredential', { Target: 'A', Id: member.Id }).Code, 0);
    assert.equal(api.request('Adopt', { Target: 'A' }).Data.Existing, true);
});

test('a pending imported login stays local and the same prepared plan can resume after a failed write', () => {
    const api = fixture();
    const plan = prepareImportedMember(api);
    const original = clone(api.directories.get('A'));
    api.failure = request => request.Action === 'MembershipArchive';
    assert.equal(api.request('Activate', { PlanId: plan.Id, LoginVerified: true }).Code, 0);
    assert.equal(api.request('Bootstrap').Data.Policies[0].Mode, 'Prepared');
    api.failure = null;
    const activated = api.request('Activate', { PlanId: plan.Id, LoginVerified: true });
    assert.equal(activated.Code, 1, activated.Msg);
    assert.equal(activated.Data.Ready, true);
    assert.deepEqual(JSON.parse(activated.Data.Policy.MappingJson), []);
    assert.deepEqual(JSON.parse(activated.Data.Policy.PolicyJson).LocalObjects.User, ['same-local-user-id']);
    assert.deepEqual(api.directories.get('A'), original);
    assert.deepEqual(api.request('Members', { Target: 'A' }).Data, []);
});

test('a missing target session dependency still blocks adoption before archiving any members', () => {
    const api = fixture();
    const plan = prepareImportedMember(api);
    api.adoptionIssues = [{ Reason: '请先在目标系统更新系统账号应用，补齐密码状态与统一会话接口。' }];
    const result = api.request('Activate', { PlanId: plan.Id, LoginVerified: true });
    assert.equal(result.Code, 1, result.Msg);
    assert.equal(result.Data.Ready, false);
    assert.deepEqual(result.Data.PendingCredentials, api.adoptionIssues);
    assert.equal(api.request('Members', { Target: 'A' }).Data.length, 1);
    assert.equal(api.request('Links', { Target: 'A' }).Data[0].State, 'Prepared');
});

test('an imported person with a usable enterprise credential still becomes a managed member', () => {
    const api = fixture();
    const plan = prepareImportedMember(api);
    api.directories.get('main').User.find(person => person.Account === 'imported-employee').PwdRevision = 2;
    const result = api.request('Activate', { PlanId: plan.Id, LoginVerified: true });
    assert.equal(result.Code, 1, result.Msg);
    assert.equal(result.Data.Ready, true);
    assert.deepEqual(JSON.parse(result.Data.Policy.PolicyJson).LocalObjects.User, []);
    assert.equal(api.request('Members', { Target: 'A' }).Data[0].Enabled, 1);
    assert.equal(api.request('Links', { Target: 'A' }).Data[0].State, 'Active');
});

function adopt(api, target) {
    const plan = api.request('Plan', { Target: target });
    assert.equal(plan.Code, 1, plan.Msg);
    const prepared = api.request('Prepare', { PlanId: plan.Data.Id, Resolutions: resolutions(api, plan.Data) });
    assert.equal(prepared.Code, 1, prepared.Msg);
    const activated = api.request('Activate', { PlanId: plan.Data.Id, LoginVerified: true });
    assert.equal(activated.Code, 1, activated.Msg);
    assert.equal(activated.Data.Ready, true);
    return activated.Data.Policy;
}

test('seven existing systems adopt without changing local IDs, existing roles, or three independent systems', () => {
    const api = fixture();
    const independent = hash([...api.directories].filter(([name]) => 'HIJ'.includes(name)));
    for (const target of 'ABCDEFG') adopt(api, target);
    assert.equal(api.stores.get('tenant').size, 7);
    assert.equal(api.stores.get('membership').size, 7);
    for (const target of 'ABCDEFG') {
        const member = [...api.stores.get('membership').values()].find(item => item.TargetOsClient === target);
        assert.equal(member.SourceUserId, 'person-main');
        assert.equal(member.TargetUserId, 'same-local-user-id');
        assert.deepEqual(JSON.parse(member.RoleIdsJson), [`role-${target}`]);
    }
    assert.equal(hash([...api.directories].filter(([name]) => 'HIJ'.includes(name))), independent);
    assert.deepEqual(api.changes, []);
});

test('matching names and accounts only produce suggestions and never implicitly merge identities', () => {
    const api = fixture();
    const plan = api.request('Plan', { Target: 'A' });
    assert.equal(plan.Code, 1);
    assert.equal(api.stores.get('link')?.size || 0, 0);
    const rejected = api.request('Prepare', { PlanId: plan.Data.Id, Resolutions: [] });
    assert.equal(rejected.Code, 0);
    assert.match(rejected.Msg, /未处理/);
    assert.deepEqual(api.changes, []);
});

test('one-step adoption preserves local identities and is stable across repeated submissions', () => {
    const api = fixture();
    const original = clone(api.directories.get('A'));
    const first = api.request('Adopt', { Target: 'A' });
    assert.equal(first.Code, 1, first.Msg);
    assert.equal(first.Data.Ready, true);
    assert.equal(first.Data.Policy.Mode, 'Managed');
    assert.deepEqual(JSON.parse(first.Data.Policy.PolicyJson).LocalObjects.User, ['same-local-user-id']);
    assert.deepEqual(api.directories.get('A'), original);
    assert.equal(api.stores.get('membership')?.size || 0, 0);
    assert.equal(api.stores.get('link')?.size || 0, 0);
    const again = api.request('Adopt', { Target: 'A' });
    assert.equal(again.Code, 1, again.Msg);
    assert.equal(again.Data.Policy.PolicyEpoch, first.Data.Policy.PolicyEpoch);
    assert.equal(api.stores.get('plan').size, 1);
});

test('one-step adoption resumes the prepared plan named by the current policy', () => {
    const api = fixture();
    const planned = api.request('Plan', { Target: 'A' }).Data;
    const prepared = api.request('Prepare', { PlanId: planned.Id, Resolutions: resolutions(api, planned, 'KeepLocal') });
    assert.equal(prepared.Code, 1, prepared.Msg);
    api.directories.get('A').User.push({ Id: 'new-local-user', Account: 'new-local', State: 1, Level: 1 });
    const unrelatedPlan = api.request('Plan', { Target: 'A' }).Data;
    const activated = api.request('Adopt', { Target: 'A' });
    assert.equal(activated.Code, 1, activated.Msg);
    assert.equal(activated.Data.Ready, true);
    assert.equal(JSON.parse(activated.Data.Policy.PolicyJson).PlanId, planned.Id);
    assert.deepEqual(JSON.parse(activated.Data.Policy.PolicyJson).LocalObjects.User, ['same-local-user-id', 'new-local-user']);
    assert.equal(api.stores.get('plan').get(unrelatedPlan.Id).Status, 'Planned');
    assert.deepEqual(api.changes, []);
});

test('one-step adoption retains readiness checks and rejects adoption of the master', () => {
    const api = fixture();
    const originalCall = api.call;
    api.call = parameters => parameters.Action === 'AdoptionReadiness'
        ? { Code: 1, Data: { Ready: false, Pending: [{ Reason: '请先更新系统账号应用。' }] } }
        : originalCall(parameters);
    const result = api.request('Adopt', { Target: 'A' });
    assert.equal(result.Code, 1, result.Msg);
    assert.equal(result.Data.Ready, false);
    assert.equal([...api.stores.get('tenant').values()][0].Mode, 'Prepared');
    assert.equal(api.request('Adopt', { Target: 'main' }).Code, 0);
});

test('a named master administrator can join with target roles, while the built-in account remains protected', () => {
    const api = fixture();
    const person = api.directories.get('main').User[0];
    person.Level = 9999;
    person.RoleIds = '["master-admin-role"]';
    api.directories.get('main').User.push({ Id: 'reserved-account', Account: 'admin', State: 1, Level: 1 });
    assert.equal(api.request('Adopt', { Target: 'A' }).Code, 1);
    api.directories.get('A').User[0].Account = 'existing-local';
    const assign = (SourceUserId, RoleIds) => api.request('AddMember', { Target: 'A', SourceUserId, RoleIds });
    assert.equal(assign('reserved-account', ['role-A']).Code, 0);
    assert.equal(assign(person.Id, []).Code, 0);
    assert.equal(assign(person.Id, ['master-admin-role']).Code, 0);
    const added = assign(person.Id, ['role-A']);
    assert.equal(added.Code, 1, added.Msg);
    assert.equal(api.request('RunSync', { Target: 'A' }).Data.Failed, 0);
    const projected = api.directories.get('A').User.find(row => row.Id === added.Data.Member.TargetUserId);
    assert.equal(projected.Level, 1);
    assert.deepEqual(JSON.parse(projected.RoleIds), ['role-A']);
    assert.equal(person.Level, 9999);
});

test('membership expiry is detected by reconciliation even when the source profile is unchanged', () => {
    const api = fixture();
    adopt(api, 'A');
    api.request('RunSync', { Target: 'A' });
    const member = [...api.stores.get('membership').values()][0];
    member.ExpiresTime = new Date(Date.now() - 1000).toISOString();
    api.actor.BackgroundTaskId = 'expiry-worker';
    assert.equal(api.request('Sweep', { Checkpoint: {} }).Code, 1);
    assert.equal(api.directories.get('A').User[0].State, 2);
    const writes = api.changes.length;
    api.request('Sweep', { Checkpoint: { Cycle: 1 } });
    assert.equal(api.changes.length, writes);
});

test('deleted source user is disabled locally while retaining original IDs and business references', () => {
    const api = fixture();
    adopt(api, 'A');
    api.request('RunSync', { Target: 'A' });
    api.directories.get('main').User.length = 0;
    api.actor.BackgroundTaskId = 'retirement-worker';
    const reply = api.request('Sweep', { Checkpoint: {} });
    assert.equal(reply.Code, 1, reply.Msg);
    assert.equal(api.directories.get('A').User[0].State, 2);
    assert.equal(api.directories.get('A').User[0].Id, 'same-local-user-id');
});

test('application role retirement removes explicit and position-derived grants and retains role history', () => {
    const api = fixture();
    adopt(api, 'A');
    const job = api.directories.get('main').Job[0];
    assert.equal(api.request('SaveJobGrant', { Target: 'A', SourceJobId: job.Id, RoleIds: ['role-A'], Enabled: true }).Code, 1);
    const role = api.directories.get('A').Role[0];
    const reply = api.request('RetireRole', { Target: 'A', Id: role.Id, ExpectedHash: hash(role) });
    assert.equal(reply.Code, 1, reply.Msg);
    assert.equal(api.directories.get('A').Role[0].Id, 'role-A');
    assert.equal(api.directories.get('A').Role[0].IsDeleted, 1);
    assert.deepEqual(JSON.parse([...api.stores.get('membership').values()][0].RoleIdsJson), []);
    assert.deepEqual(JSON.parse([...api.stores.get('job_grant').values()][0].RoleIdsJson), []);
});

test('large preparation resumes from actual persistent writes without duplicating imported identities', () => {
    const api = fixture();
    const template = api.directories.get('A').User[0];
    api.directories.get('A').User = Array.from({ length: 220 }, (_, position) => ({
        ...clone(template), Id: `legacy-person-${position}`, Account: `staff-${position}`
    }));
    const plan = api.request('Plan', { Target: 'A' }).Data;
    const mapping = resolutions(api, plan, 'Import');
    api.actor.BackgroundTaskId = 'preparation-worker';
    let result;
    for (let step = 0; step < 20; step++) {
        result = api.request('Prepare', { PlanId: plan.Id, Resolutions: mapping });
        assert.equal(result.Code, 1, result.Msg);
        if (result.Data.Status === 'Prepared') break;
        assert.equal(result.Data.BackgroundTask.HasMore, true);
    }
    assert.equal(result.Data.Status, 'Prepared');
    assert.equal(api.stores.get('membership').size, 220);
    assert.equal(new Set([...api.stores.get('membership').values()].map(member => member.SourceUserId)).size, 220);
    assert.equal(api.directories.get('main').User.length, 221);
    assert.equal(api.directories.get('A').User.length, 220);
});

test('target mutation during review invalidates the complete adoption snapshot before any import', () => {
    const api = fixture();
    const plan = api.request('Plan', { Target: 'A' }).Data;
    api.directories.get('A').Role[0].Name = '本地修改';
    const rejected = api.request('Prepare', { PlanId: plan.Id, Resolutions: resolutions(api, plan) });
    assert.equal(rejected.Code, 0);
    assert.match(rejected.Msg, /变化/);
    assert.equal(api.stores.get('link')?.size || 0, 0);
});

test('same request ID replays the immutable discovery plan', () => {
    const api = fixture();
    const RequestId = randomUUID();
    const first = api.run({ Action: 'Plan', Target: 'A', RequestId });
    api.directories.get('A').User[0].Name = '稍后修改';
    const second = api.run({ Action: 'Plan', Target: 'A', RequestId });
    assert.deepEqual(first, second);
    assert.equal(api.stores.get('plan').size, 1);
});

test('source profile changes after identity review require a fresh plan while credential revision changes remain allowed', () => {
    const api = fixture();
    const plan = api.request('Plan', { Target: 'A' }).Data;
    assert.equal(api.request('Prepare', { PlanId: plan.Id, Resolutions: resolutions(api, plan) }).Code, 1);
    api.directories.get('main').User[0].Name = '核对后变化';
    assert.equal(api.request('Activate', { PlanId: plan.Id }).Code, 0);
    api.directories.get('main').User[0].Name = '张三';
    api.directories.get('main').User[0].PwdRevision = 12;
    const activated = api.request('Activate', { PlanId: plan.Id });
    assert.equal(activated.Code, 1, activated.Msg);
    assert.equal(activated.Data.Ready, true);
});

test('activation interrupted after the policy commit resumes the same prepared plan', () => {
    const api = fixture();
    const plan = api.request('Plan', { Target: 'A' }).Data;
    assert.equal(api.request('Prepare', { PlanId: plan.Id, Resolutions: resolutions(api, plan) }).Code, 1);
    let once = true;
    api.failure = parameters => parameters.Action === 'CasStore' && parameters.Kind === 'plan'
        && parameters.Values.Status === 'Activated' && once && (once = false, true);
    assert.equal(api.request('Activate', { PlanId: plan.Id }).Code, 0);
    const recovered = api.request('Activate', { PlanId: plan.Id });
    assert.equal(recovered.Code, 1, recovered.Msg);
    assert.equal(recovered.Data.Recovered, true);
    assert.equal(api.stores.get('tenant').size, 1);
});

test('explicit source update propagates to the seven authorized systems and keeps their original IDs', () => {
    const api = fixture();
    for (const target of 'ABCDEFG') adopt(api, target);
    const original = api.directories.get('main').User[0];
    const saved = api.request('SaveSource', { Kind: 'User', Id: original.Id,
        ExpectedHash: hash(original), Patch: { Name: '张三新姓名', Phone: '' } });
    assert.equal(saved.Code, 1, saved.Msg);
    for (const target of 'ABCDEFG') {
        const synced = api.request('RunSync', { Target: target });
        assert.equal(synced.Code, 1, synced.Msg);
        assert.equal(synced.Data.Failed, 0);
        assert.equal(api.directories.get(target).User[0].Name, '张三新姓名');
        assert.equal(api.directories.get(target).User[0].Id, 'same-local-user-id');
    }
    for (const target of 'HIJ') assert.equal(api.directories.get(target).User[0].Name, '张三');
});

test('scheduled reconciliation covers linked users and departments while preserving local records in the same managed system', () => {
    const api = fixture();
    adopt(api, 'A');
    const localAccount = { ...api.directories.get('A').User[0], Id: 'local-account', Account: 'local-only', Name: '本地帐号' };
    api.directories.get('A').User.push(localAccount);
    api.directories.get('main').User[0].Name = '统一姓名';
    api.directories.get('main').Department[0].Name = '统一采购部';
    api.actor.BackgroundTaskId = 'directory-test-worker';
    const result = api.request('Sweep');
    assert.equal(result.Code, 1, result.Msg);
    assert.equal(result.Data.Results[0].Result.Failed, 0);
    assert.equal(api.directories.get('A').User.find(user => user.Id === 'same-local-user-id').Name, '统一姓名');
    assert.equal(api.directories.get('A').Department[0].Name, '统一采购部');
    assert.deepEqual(api.directories.get('A').User.find(user => user.Id === localAccount.Id), localAccount);
});

test('unchanged synchronization does not write rows or repeatedly revoke sessions', () => {
    const api = fixture();
    adopt(api, 'A');
    assert.equal(api.request('QueueSync', { Target: 'A' }).Code, 1);
    const result = api.request('RunSync', { Target: 'A' });
    assert.equal(result.Data.Failed, 0);
    assert.deepEqual(api.changes, []);
});

test('two queued source revisions converge to the latest source without treating our own receipt as local drift', () => {
    const api = fixture();
    adopt(api, 'A');
    for (const name of ['第一项变更', '最后一项变更']) {
        const current = api.directories.get('main').User[0];
        assert.equal(api.request('SaveSource', { Kind: 'User', Id: current.Id,
            ExpectedHash: hash(current), Patch: { Name: name } }).Code, 1);
    }
    const result = api.request('RunSync', { Target: 'A' });
    assert.equal(result.Data.Failed, 0);
    assert.equal(api.directories.get('A').User[0].Name, '最后一项变更');
});

test('target drift fails visibly and preserves both the local row and recoverable task', () => {
    const api = fixture();
    adopt(api, 'A');
    api.request('QueueSync', { Target: 'A' });
    api.directories.get('A').User[0].Name = '未经同步的本地修改';
    const result = api.request('RunSync', { Target: 'A' });
    assert.equal(result.Code, 1);
    assert.equal(result.Data.Failed, 1);
    assert.equal(result.Data.Conflicts, 1);
    assert.equal(api.directories.get('A').User[0].Name, '未经同步的本地修改');
    const conflict = [...api.stores.get('change').values()].find(change => change.Status === 'Conflict');
    assert.ok(conflict);
    const preview = api.request('ConflictPreview', { Id: conflict.Id });
    assert.equal(preview.Code, 1, preview.Msg);
    const confirmed = api.request('RetryConflict', {
        Id: conflict.Id, ExpectedRevision: conflict.Revision, ExpectedHash: preview.Data.Hash
    });
    assert.equal(confirmed.Code, 1, confirmed.Msg);
    assert.equal(api.request('RunSync', { Target: 'A' }).Data.Failed, 0);
    assert.equal(api.directories.get('A').User[0].Name, api.directories.get('main').User[0].Name);
});

test('unexpired running tasks are not stolen by another worker', () => {
    const api = fixture();
    adopt(api, 'A');
    api.request('QueueSync', { Target: 'A' });
    for (const change of api.stores.get('change').values()) {
        change.Status = 'Running';
        change.LeaseUntil = new Date(Date.now() + 30000).toISOString();
    }
    const result = api.request('RunSync', { Target: 'A' });
    assert.equal(result.Data.Succeeded, 0);
    assert.equal(result.Data.Failed, 0);
});

test('failed tasks survive invocation boundaries and resume after a transient target failure', () => {
    const api = fixture();
    adopt(api, 'A');
    const source = api.directories.get('main').User[0];
    api.request('SaveSource', { Kind: 'User', Id: source.Id, ExpectedHash: hash(source), Patch: { Name: '恢复成功' } });
    api.failure = request => request.Action === 'ApplyMembership';
    assert.equal(api.request('RunSync', { Target: 'A' }).Data.Failed, 1);
    api.failure = null;
    assert.equal(api.request('RunSync', { Target: 'A' }).Data.Failed, 0);
    assert.equal(api.directories.get('A').User[0].Name, '恢复成功');
});

test('detach requires a fresh complete snapshot and verified independent authentication', () => {
    const api = fixture();
    adopt(api, 'A');
    const preview = api.request('DetachPlan', { Target: 'A' }).Data;
    const denied = api.request('Detach', { Target: 'A', ExpectedRevision: preview.Revision, ExpectedHash: preview.ExitHash });
    assert.equal(denied.Code, 0);
    const before = hash(api.directories.get('A'));
    const detached = api.request('Detach', { Target: 'A', ExpectedRevision: preview.Revision,
        ExpectedHash: preview.ExitHash, IndependentLoginVerified: true });
    assert.equal(detached.Code, 1);
    assert.equal(detached.Data.Mode, 'Independent');
    assert.equal(hash(api.directories.get('A')), before);
    assert.equal(api.request('RunSync', { Target: 'A' }).Code, 0);
});

test('child tenant and access without administrator authority cannot invoke management actions', () => {
    const api = fixture();
    api.actor.IsMaster = false;
    assert.equal(api.request('Plan', { Target: 'A' }).Code, 0);
    api.actor.IsMaster = true;
    api.actor.Administrator = false;
    assert.equal(api.request('Plan', { Target: 'A' }).Code, 0);
});

test('master tenant cannot be enrolled as its own child', () => {
    const api = fixture();
    assert.equal(api.request('Plan', { Target: 'main' }).Code, 0);
});

test('legacy role objects retain their effective local role IDs during adoption and synchronization', () => {
    const api = fixture();
    for (const [target, directory] of api.directories) {
        if (target === 'main') continue;
        directory.User[0].RoleIds = JSON.stringify([{ Id: `role-${target}`, Name: '采购管理', Level: 1 }]);
    }
    adopt(api, 'A');
    const member = [...api.stores.get('membership').values()][0];
    assert.deepEqual(JSON.parse(member.RoleIdsJson), ['role-A']);
    api.request('QueueSync', { Target: 'A' });
    assert.equal(api.request('RunSync', { Target: 'A' }).Data.Failed, 0);
    assert.deepEqual(api.changes, []);
});


test('组织独立同步可分批重试，父级先于子级，不复制人员和岗位', () => {
    const api = fixture();
    assert.equal(api.request('Adopt', { Target: 'A' }).Data.Ready, true);
    const main = api.directories.get('main');
    main.Department.unshift({ Id: 'branch', Name: '办事处', ParentId: 'department-main', State: 1 });
    const target = api.directories.get('A');
    const before = clone({ User: target.User, Job: target.Job });
    const sync = () => api.request('SyncDepartments', { Target: 'A', Page: 1 });
    assert.equal(sync().Code, 1);
    assert.equal(sync().Data.Created, 0);
    const child = target.Department.find(row => row.Name === '办事处');
    assert.ok(child.ParentId && child.ParentId !== 'department-main');
    assert.equal(target.Department.length, 3);
    assert.deepEqual({ User: target.User, Job: target.Job }, before);
    assert.deepEqual(api.request('Members', { Target: 'A' }).Data, []);
    assert.equal(api.request('SyncDepartments', { Target: 'B' }).Code, 0);
});

test('批量授权按人回执，过滤停用、内置管理员与跨系统角色，重放保留授权', () => {
    const api = fixture();
    api.request('Adopt', { Target: 'A' });
    api.directories.get('main').User.push({ Id: 'emergency', Account: 'admin', State: 1 }, { Id: 'stopped', Account: 'stopped', State: 0 });
    const submit = (RoleIds, SourceUserIds = ['person-main', 'person-main', 'emergency', 'stopped']) =>
        api.request('AddMembers', { Target: 'A', SourceUserIds, RoleIds });
    assert.equal(submit(['role-B']).Code, 0);
    assert.equal(submit([], Array.from({length: 51}, (_, i) => 'id' + i)).Code, 0);
    const result = submit(['role-A']);
    assert.equal(result.Code, 1, result.Msg);
    assert.deepEqual(result.Data.map(item => item.Status), ['added', 'failed', 'failed']);
    assert.equal(submit([]).Data[0].Status, 'existing');
    const rows = api.request('Members', { Target: 'A' }).Data;
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0].RoleIdsJson), ['role-A']);
});
