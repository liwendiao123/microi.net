import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Resource remains the sole editable source in the full platform workspace.
// Published standalone source uses the byte-identical, provenance-checked fixture.
export function loadRuntimeSource() {
  const canonical = new URL('../../Resource/platform-vision-runtime.js', import.meta.url);
  const fixture = new URL('../tests/fixtures/platform-vision-runtime.js', import.meta.url);
  const provenance = JSON.parse(readFileSync(new URL('../tests/fixtures/provenance.json', import.meta.url), 'utf8'));
  const rows = provenance.filter(row => row.file === 'platform-vision-runtime.js');
  if (rows.length !== 1 || rows[0].source !== 'Microi.Server/OfficialApplications/Resource/platform-vision-runtime.js') {
    throw new Error('Visual runtime source provenance is missing or ambiguous');
  }
  const expected = rows[0];
  const verify = bytes => {
    if (bytes.length !== expected.bytes || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
      throw new Error('Visual runtime source changed; refresh the owned fixture and provenance from canonical Resource');
    }
    return bytes;
  };
  const packaged = verify(readFileSync(fixture));
  if (!existsSync(canonical)) return packaged.toString('utf8');
  const current = verify(readFileSync(canonical));
  if (!current.equals(packaged)) throw new Error('Canonical and packaged visual runtime bytes differ');
  return current.toString('utf8');
}
