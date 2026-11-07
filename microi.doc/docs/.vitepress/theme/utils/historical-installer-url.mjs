// This whitelist comes from committed V3 version rows, not filename version inference.
// Unlisted historical downloads retain their original exact URL until separately admitted.
const archives = [
  ['v1.4.8', 'f4c93476c9c75d527009988882f63c3fdf37cca0da5750f100bea943c50c99bd', 'mciav-fa36366e58687d6b734ffac8f3d5f5', 'Microi-Agent-1.4.6-windows-x64-setup.exe', 'f6cd14cab19cf8c12343005b3cb2dc5f3188cc1eac1991d7fae532a8a5f8904a'],
  ['v1.4.6', '945d1bfb6ed83ebff98f6013b1872cd4bcc354ae5967d4b7aea8be9a4cf95e50', 'mciav-d8a77f237db1240c759d1dff70048b', 'Microi-Agent-1.4.5-windows-x64-setup.exe', '4ec16e559e3b7e3f4d4a24839fccb456d1c3e2dd241188dd4aba4b82a951348c'],
  ['v1.3.6', '5f22ed5595421f9c10db4bb5930d7df17b33dc6ba6ba54a70c366c374f00f247', 'mciav-20bf1c74b5087be25fe846c959541f', 'Microi-Agent-1.3.6-mac-universal.zip', 'fa450561060efee3bc5ff660cd89397c1c8a508b892ede0776e1fec1f8d43831'],

  ['v1.4.3', '44f80b44c49aee765542dfd70fec9e427aed8990cb8c05898e0d9d8bd0619e55', 'mciav-121aefdcd4d23caf6034ff59415634', 'Microi-Agent-1.4.2-windows-x64-setup.exe', 'e0bb17a31d453e3c496cc0168be07bec5bbb81b329d01530ea22fa4af2a222de'],
  ['v1.3.6', '5f22ed5595421f9c10db4bb5930d7df17b33dc6ba6ba54a70c366c374f00f247', 'mciav-20bf1c74b5087be25fe846c959541f', 'Microi-Agent-1.3.6-mac-universal.dmg', '5d1e38ae2e4ddadf460a880daf0f2b61f352779d9943e4f584cba6f07c6fc76c'],
  ['v1.3.4', '36d7514bcc6974cc16784b436931668d866a26bc41aef185093c074d8dd04cdc', 'mciav-e8c9c88b84133738d9f55db1bb3f60', 'Microi-Agent-1.3.4-mac-universal.zip', '967739c2e8f72e81f6dfe6478c9a7f8dfff8dfa857e25caf22c0312ac4048f74'],
];
export function historicalInstallerUrl(release) {
  const original = release?.url || '';
  const row = archives.find(([version, request, , file, sha]) => release.sha256 === sha && original ===
    `https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-code-downloads/releases/${version}/requests/${request}/assets/${file}`);
  if (!row) return original;
  const params = new URLSearchParams({ OsClient: 'iTdos', SourceTenant: 'iTdos', AppKey: 'microi-code-downloads', VersionId: row[2], AssetPath: row[3] });
  return `https://api.microi.net/apiengine/mci-file-resource-archive-download?${params}`;
}

// Channel pages know only a URL. Admit only the exact committed record above;
// a future version stays on its original channel URL until independently verified.
export function historicalInstallerRedirectForUrl(original) {
  const row = archives.find(([version, request, , file]) => original ===
    `https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-code-downloads/releases/${version}/requests/${request}/assets/${file}`);
  return row ? historicalInstallerUrl({url:original,sha256:row[4]}) : original;
}
