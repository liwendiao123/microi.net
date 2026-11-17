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
