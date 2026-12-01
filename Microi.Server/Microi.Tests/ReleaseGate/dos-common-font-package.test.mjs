import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const common = fileURLToPath(new URL('../../Dos.Common/', import.meta.url));
const font = 'NotoSansCJKsc-Regular.otf';
const license = 'NotoSansCJK-LICENSE.txt';
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const xml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

test('Dos.Common 的真实 NuGet 通过中间类库发布一份离线中文字体和 OFL', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-font-package-'));
    const feed = path.join(dir, 'feed');
    const sdk = (args, env = process.env) => execFileSync('dotnet', args, {
        cwd: dir, env, windowsHide: true, encoding: 'utf8', timeout: 180_000, stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
        sdk(['pack', path.join(common, 'Dos.Common.csproj'), '-c', 'Release', '--artifacts-path', path.join(dir, 'artifacts'),
            '-o', feed, '-p:PackageVersion=0.0.0-fontcheck', '-p:GeneratePackageOnBuild=false', '-p:NuGetAudit=false', '-v:q']);
        const lib = path.join(dir, 'Lib'), app = path.join(dir, 'App');
        fs.mkdirSync(lib); fs.mkdirSync(app);
        // 消费者只还原刚打的包。依赖从 SDK 已还原的缓存获取，测试版本不进入用户的全局包目录。
        const cache = process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget', 'packages');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'), `<configuration><packageSources><clear/><add key="fixture" value="${xml(feed)}"/></packageSources><fallbackPackageFolders><clear/><add key="existing" value="${xml(cache)}"/></fallbackPackageFolders></configuration>`);
        fs.writeFileSync(path.join(lib, 'Lib.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.1</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Dos.Common" Version="0.0.0-fontcheck"/></ItemGroup></Project>');
        fs.writeFileSync(path.join(lib, 'Library.cs'), 'public static class Drawing { public static System.Reflection.Assembly Assembly => typeof(Dos.Common.ImageHelper).Assembly; }');
        fs.writeFileSync(path.join(app, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType></PropertyGroup><ItemGroup><ProjectReference Include="../Lib/Lib.csproj"/></ItemGroup></Project>');
        fs.writeFileSync(path.join(app, 'Program.cs'), `using System; using System.IO; using System.Linq; using SkiaSharp;
var fonts = Path.Combine(AppContext.BaseDirectory, "Dos.Common.Fonts");
using var face = SKTypeface.FromFile(Path.Combine(fonts, "${font}"));
if (face == null || !face.ContainsGlyphs("吾码中文123") || !File.Exists(Path.Combine(fonts, "${license}")) || Drawing.Assembly.GetManifestResourceNames().Any(n => n.EndsWith(".otf"))) return 1;
return 0;`);
        const packages = path.join(dir, 'packages'), published = path.join(dir, 'published');
        const env = { ...process.env, NUGET_PACKAGES: packages };
        sdk(['restore', path.join(app, 'App.csproj'), '--configfile', path.join(dir, 'NuGet.Config'), '-p:NuGetAudit=false'], env);
        sdk(['publish', path.join(app, 'App.csproj'), '-c', 'Release', '--no-restore', '-o', published], env);
        sdk([path.join(published, 'App.dll')], env);
        const installed = path.join(packages, 'dos.common', '0.0.0-fontcheck');
        for (const file of [font, license]) {
            assert.equal(sha(path.join(installed, 'assets/fonts', file)), sha(path.join(common, 'Resource', file)));
            assert.equal(sha(path.join(published, 'Dos.Common.Fonts', file)), sha(path.join(common, 'Resource', file)));
        }
        assert.equal(fs.readdirSync(installed, { recursive: true }).filter(file => String(file).endsWith('.otf')).length, 1);
        for (const tfm of ['netstandard2.1', 'net11.0']) {
            assert.ok(fs.statSync(path.join(installed, 'lib', tfm, 'Dos.Common.dll')).size < fs.statSync(path.join(common, 'Resource', font)).size);
        }
    } finally {
        fs.rmSync(dir, { recursive: true });
    }
});
