export const DEFAULT_PAGE_SIZES = Object.freeze([15, 20, 30, 50, 100]);

export function normalizePageSizes(values) {
    return [...new Set(values.map(Number).filter(size => Number.isSafeInteger(size) && size > 0))]
        .sort((a, b) => a - b);
}

export function resolvePageSizeConfig(config) {
    let values = config?.PageSizes;
    if (typeof values === "string") {
        try {
            values = JSON.parse(values);
        } catch {
            values = null;
        }
    }
    const configured = normalizePageSizes(Array.isArray(values) ? values : []);
    const requestedDefault = Number(config?.DefaultPageSize);
    const hasDefault = Number.isSafeInteger(requestedDefault) && requestedDefault > 0;
    const pageSizes = configured.length
        ? configured
        : normalizePageSizes(hasDefault ? [...DEFAULT_PAGE_SIZES, requestedDefault] : DEFAULT_PAGE_SIZES);
    return {
        pageSizes,
        defaultPageSize: pageSizes.includes(requestedDefault) ? requestedDefault : pageSizes[0]
    };
}
