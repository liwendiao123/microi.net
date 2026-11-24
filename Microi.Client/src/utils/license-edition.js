export function hasPaidLicense(state) {
    return state?.IsLicensed === true
        && (state.ProductType === "Personal" || state.ProductType === "Enterprise");
}

export function licenseEditionLabel(productType) {
    if (productType === "Enterprise") return "企业版 Enterprise";
    if (productType === "Personal") return "个人版 Personal";
    if (!productType || productType === "OpenSource") return "开源版 OpenSource";
    return "未知授权类型";
}

export const permanentLicenseExpiration = "9999-12-31T23:59:59Z";

export function formatLicenseExpiration(value, fallback = "未登记") {
    return /^9999-12-31[ T]23:59:59(?:\.\d{1,7})?Z?$/.test(value)
        ? "永久有效"
        : value || fallback;
}
