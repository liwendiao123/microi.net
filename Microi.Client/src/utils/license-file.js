export const MAX_LICENSE_FILE_BYTES = 1024 * 1024;

export async function readLicenseFile(file, expectedFileName = "microi.net.lic") {
    if (!file || !Number.isFinite(file.size) || file.size <= 0) {
        throw new Error("请选择非空的 License 文件");
    }
    if (file.size > MAX_LICENSE_FILE_BYTES) {
        throw new Error("License 文件不能超过 1MB");
    }
    const content = (await file.text()).replace(/^\uFEFF/, "");
    let envelope;
    try {
        envelope = JSON.parse(content);
        if (typeof envelope.LicenseData !== "string" || !envelope.LicenseData.trim()
            || typeof envelope.Signature !== "string" || !envelope.Signature.trim()) {
            throw new Error("unsigned");
        }
        const data = JSON.parse(envelope.LicenseData);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("data");
    } catch {
        throw new Error(`文件不是有效的已签名 License，请上传官网下载的 ${expectedFileName} 文件`);
    }
    return content;
}
