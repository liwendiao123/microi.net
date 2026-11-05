/** Persisted diy_table properties. DataFilterV8 is only a historical alias of ServerDataV8. */
export const TABLE_V8_EVENT_FIELDS = [
  'InFormV8', 'SubmitFormV8', 'OutFormV8', 'SubmitBeforeServerV8', 'SubmitAfterServerV8', 'ServerDataV8',
  'DataLogBeforeClientV8', 'DataLogBeforeServerV8', 'DataLogAfterServerV8', 'DataLogAfterClientV8',
  'DataCommentBeforeClientV8', 'DataCommentBeforeServerV8', 'DataCommentAfterServerV8', 'DataCommentAfterClientV8',
  'DataVersionBeforeClientV8', 'DataVersionBeforeServerV8', 'DataVersionAfterServerV8', 'DataVersionAfterClientV8',
] as const;
export const TABLE_V8_EVENT_TYPES = [...TABLE_V8_EVENT_FIELDS, 'DataFilterV8'] as const;
export const ACTIVITY_V8_EVENT_FIELDS = TABLE_V8_EVENT_FIELDS.filter(name => /^Data(?:Log|Comment|Version)/.test(name));
export const ACTIVITY_EVENT_CONTRACT = 'Log/Comment/Version: BeforeClient -> BeforeServer -> activity write -> AfterServer -> commit -> AfterClient. The new atomic path applies only when the kind is enabled and at least one of its four events is nonempty; empty configuration retains legacy behavior. EventName is the field name without V8. Form is an allowlisted activity-row patch, OldForm is the applicable prior activity or empty, Activity={Kind,Action,ParentTableId,ParentTableName,ParentRecordId,RequestId}; Param only contains copied Activity and Form. Server TableModel and CurrentUser are authoritative; DbTrans is the parent transaction; mismatched writers reject the new path rather than claiming cross-database atomicity. Server failure rolls back. Client _ActivityData permits only DataLog.Title and DataVersion.Remark; Version.Data is rebuilt from the real server row. DataAppend.RecordActivities contains only actually written metadata/Ids; no-op and idempotent replay do not trigger AfterClient. Client-after receives a local allowed draft plus metadata/result, not an authoritative database snapshot, and cannot undo a committed write. Nonbrowser calls run only the server stages; reads/counts/previews do not trigger. Never expose server event code to normal clients or trust client-supplied TableModel/flags.';

export function normalizeTableV8Event(value: unknown): typeof TABLE_V8_EVENT_FIELDS[number] {
  if (typeof value !== 'string' || !TABLE_V8_EVENT_TYPES.includes(value as typeof TABLE_V8_EVENT_TYPES[number]))
    throw new Error(`Unsupported table event: ${String(value)}. Use microi_list_events and the declared event catalog.`);
  return value === 'DataFilterV8' ? 'ServerDataV8' : value as typeof TABLE_V8_EVENT_FIELDS[number];
}

export function tableV8Snapshot(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(TABLE_V8_EVENT_FIELDS.map(name => [name, row[name] ?? '']));
}
