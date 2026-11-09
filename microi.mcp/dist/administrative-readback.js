/** Project an already server-redacted row; this never changes the authoritative request. */
export function projectAdministrativeReadback(value, fields) {
    if (!fields?.length || !value || typeof value !== 'object' || Array.isArray(value))
        return value;
    const envelope = value;
    const selected = new Set(['Id', ...fields]);
    const project = (row) => row && typeof row === 'object' && !Array.isArray(row)
        ? Object.fromEntries(Object.entries(row).filter(([key]) => selected.has(key)))
        : row;
    // Keep operation, counts, warnings and redaction metadata verbatim. Only rows are projected.
    if (!Object.hasOwn(envelope, 'Data'))
        return value;
    return { ...envelope, Data: Array.isArray(envelope.Data) ? envelope.Data.map(project) : project(envelope.Data),
        ReadbackFields: [...selected] };
}
//# sourceMappingURL=administrative-readback.js.map