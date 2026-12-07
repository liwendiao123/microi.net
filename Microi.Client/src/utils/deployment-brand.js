export function normalizePowerBy(value) {
    return value === "cswork" ? "cswork" : "";
}

export function deploymentBrandName(value) {
    return normalizePowerBy(value) ? "CSWork" : "Microi 吾码";
}
