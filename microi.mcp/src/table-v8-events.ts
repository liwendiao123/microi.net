/** Persisted diy_table properties. DataFilterV8 is only a historical alias of ServerDataV8. */
export const TABLE_V8_EVENT_FIELDS = [
  'InFormV8', 'SubmitFormV8', 'OutFormV8', 'SubmitBeforeServerV8', 'SubmitAfterServerV8', 'ServerDataV8',
  'DataLogBeforeClientV8', 'DataLogBeforeServerV8', 'DataLogAfterServerV8', 'DataLogAfterClientV8',
  'DataCommentBeforeClientV8', 'DataCommentBeforeServerV8', 'DataCommentAfterServerV8', 'DataCommentAfterClientV8',
  'DataVersionBeforeClientV8', 'DataVersionBeforeServerV8', 'DataVersionAfterServerV8', 'DataVersionAfterClientV8',
] as const;
export const TABLE_V8_EVENT_TYPES = [...TABLE_V8_EVENT_FIELDS, 'DataFilterV8'] as const;
export const ACTIVITY_V8_EVENT_FIELDS = TABLE_V8_EVENT_FIELDS.filter(name => /^Data(?:Log|Comment|Version)/.test(name));
export const ACTIVITY_EVENT_CONTRACT = [
  'Log/Comment/Version events run when configured for an enabled kind. Order is BeforeClient -> BeforeServer -> activity write -> AfterServer -> commit -> AfterClient.',
  'EnableDataLog records FormEngine changes even without event scripts. The server ignores _DataLog from HTTP and V8 callers and compares the original and persisted values of updated columns within the same transaction.',
  'UptFormData, UptTableData and UptFormDataByWhere use the same rule. Batch changes are logged in chunks unless log events require per-row handling. Direct SQL bypasses FormEngine logging.',
  'EventName is the field name without V8. Form is an allowlisted activity-row patch. OldForm is the applicable prior activity or empty. Activity={Kind,Action,ParentTableId,ParentTableName,ParentRecordId,RequestId}. Param only contains copied Activity and Form.',
  'Server TableModel and CurrentUser are authoritative. DbTrans is the parent transaction. Mismatched writers reject the event path. Server failure rolls back.',
  'Client _ActivityData carries only DataVersion.Remark. The server ignores _ActivityData.DataLog, generates the log title and content, and rebuilds Version.Data from the persisted row.',
  'DataAppend.RecordActivities contains only actually written metadata/Ids. No-op and idempotent replay do not trigger AfterClient. AfterClient receives a local allowed draft plus metadata/result and cannot undo a committed write.',
  'Nonbrowser calls run only the server stages. Reads/counts/previews do not trigger. Never expose server event code to normal clients or trust client-supplied TableModel/flags.',
].join(' ');

export function normalizeTableV8Event(value: unknown): typeof TABLE_V8_EVENT_FIELDS[number] {
  if (typeof value !== 'string' || !TABLE_V8_EVENT_TYPES.includes(value as typeof TABLE_V8_EVENT_TYPES[number]))
    throw new Error(`Unsupported table event: ${String(value)}. Use microi_list_events and the declared event catalog.`);
  return value === 'DataFilterV8' ? 'ServerDataV8' : value as typeof TABLE_V8_EVENT_FIELDS[number];
}

export function tableV8Snapshot(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(TABLE_V8_EVENT_FIELDS.map(name => [name, row[name] ?? '']));
}
