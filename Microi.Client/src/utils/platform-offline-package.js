import sha256 from "crypto-js/sha256.js";
import { OFFICIAL_STORE_API_BASE, OFFICIAL_STORE_OSCLIENT } from "./official-app-notice.js";

export const PLATFORM_OFFLINE_MAX_BYTES = 50 * 1024 * 1024;

function packageIdentity(model) {
    const info = model?.PackageInfo;
    const id = info?.AppId || info?.AppKey;
    if (info?.ApplicationType !== "Platform" || !/^app\.microi\.[a-z0-9_.-]+$/i.test(id || "")
        || !/^v?\d+\.\d+\.\d+$/i.test(info?.Version || "")) {
        throw new Error("文件缺少有效的官方平台应用标识或版本。");
    }
    const bundles = [...(model.ApplicationBundles || []), ...(model.ApplicationBundle ? [model.ApplicationBundle] : [])];
    for (const bundle of bundles) {
        const storage = bundle?.PackageAssets;
        const remoteAsset = [storage?.BuildZip, storage?.SourceZip].some(asset => asset && !asset.FileByteBase64);
        const externalFiles = [...(bundle?.BuildAssets || []), ...(bundle?.SourceFiles || [])]
            .some(asset => !asset.FileByteBase64 && (asset.Url || asset.FilePath || asset.HdfsPath));
        // 外链需要在线解析，只有内嵌运行资源或纯元数据包才能在断网环境完整导入。
        if (bundle?.SharedPublicRuntime || bundle?.SharedRuntime || remoteAsset || externalFiles) {
            throw new Error(`${id} 的当前版本含有外部运行资源，无法导出为独立离线包。`);
        }
    }
    return { id, version: info.Version, name: info.Name || info.AppName || id };
}

export function readPlatformOfflinePackage(text) {
    if (new TextEncoder().encode(text).byteLength > PLATFORM_OFFLINE_MAX_BYTES) {
        throw new Error("单个应用离线包不能超过 50 MiB。");
    }
    const model = JSON.parse(text);
    return { ...packageIdentity(model), model, sha256: sha256(text).toString() };
}

export async function fetchPlatformOfflinePackage(entry, request = globalThis.fetch) {
    const response = await request(`${OFFICIAL_STORE_API_BASE}/apiengine/get-microi-store-model?OsClient=${OFFICIAL_STORE_OSCLIENT}`, {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            Id: entry.StoreId,
            ExpectedAppVersion: entry.AppVersion,
            PinCurrentVersion: true,
            IncludePackage: true
        })
    });
    if (!response.ok) throw new Error(`读取平台应用失败（HTTP ${response.status}）。`);
    const reply = await response.json();
    const row = reply?.Data;
    if (Number(reply?.Code) !== 1 || row?.Visibility !== "Public"
        || row.StoreVersionId == null || row.Id !== entry.StoreId
        || row.ApplicationType !== "Platform" || typeof row.AppPakcet !== "string") {
        throw new Error(reply?.Msg || "官方商城没有返回授权的固定版本安装包。");
    }
    const result = readPlatformOfflinePackage(row.AppPakcet);
    if (result.id !== entry.AppId || result.version !== entry.AppVersion
        || (row.PackageSha256 && result.sha256 !== row.PackageSha256.toLowerCase())
        || (Number(row.PackageSize) > 0 && new TextEncoder().encode(row.AppPakcet).byteLength !== Number(row.PackageSize))) {
        throw new Error("安装包的应用、版本或摘要与官方商城回读不一致。");
    }
    return { ...result, text: row.AppPakcet };
}
