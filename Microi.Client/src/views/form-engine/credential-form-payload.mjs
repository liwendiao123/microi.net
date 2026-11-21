const nativeAccountFields = new Set([
  'pwdencode',
  'pwdrevision',
  'pwdchangerequired',
  'enterprisedirectoryonly'
]);

// A browser form may display server state but never writes it. The server independently rejects forged CRUD.
// Project the last transport copy so late record-activity drafts cannot accidentally reintroduce these fields.
export function projectCredentialFormPayload(tableName, row) {
  if (typeof tableName !== 'string' || tableName.trim().toLowerCase() !== 'sys_user'
      || row === null || typeof row !== 'object' || Array.isArray(row)) return row;
  return Object.fromEntries(Object.entries(row).filter(([key]) => !nativeAccountFields.has(key.toLowerCase())));
}
