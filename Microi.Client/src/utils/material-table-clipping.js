// 玻璃sticky列不加实色挡板：只裁掉普通单元格滚入固定区后的绘制，不改尺寸/滚动/数据。
const TABLE = '.el-table';
const SECTIONS = '.el-table__header-wrapper, .el-table__body-wrapper, .el-table__footer-wrapper';
const activeMaterials = new Set(['glass', 'frosted', 'liquid']);
const isFixed = cell => cell.classList.contains('el-table-fixed-column--left') || cell.classList.contains('el-table-fixed-column--right');
const withoutClip = value => String(value || '').replace(/(?:^|;)\s*clip-path\s*:[^;]*/gi, '').replace(/^;|;$/g, '').trim();

/** 水平几何裁剪；null表示完整可见，交由调用方恢复原clip。完全越界也不能把负inset放大内容。 */
export function computeMaterialTableClip(rect, left, right) {
    const width = Number(rect?.width), start = Number(rect?.left), end = Number(rect?.right);
    if (![width, start, end, left, right].every(Number.isFinite) || width <= 0) return null;
    const visibleStart = Math.max(start, left), visibleEnd = Math.min(end, right);
    if (visibleEnd <= visibleStart) return `inset(0 0px 0 ${width.toFixed(3)}px)`;
    const clippedLeft = Math.max(0, Math.min(width, visibleStart - start));
    const clippedRight = Math.max(0, Math.min(width, end - visibleEnd));
    return clippedLeft <= 0.001 && clippedRight <= 0.001 ? null : `inset(0 ${clippedRight.toFixed(3)}px 0 ${clippedLeft.toFixed(3)}px)`;
}

/** 单document观察器；返回幂等stop函数，stop.refresh()仅请求下一帧重算已有表格。 */
export function observeMaterialTableClipping(doc = globalThis.document) {
    if (!doc?.documentElement || !doc.querySelectorAll) return Object.assign(() => {}, { refresh() {} });
    const view = doc.defaultView || globalThis;
    const requestFrame = view.requestAnimationFrame?.bind(view) || (callback => view.setTimeout(callback, 16));
    const cancelFrame = view.cancelAnimationFrame?.bind(view) || view.clearTimeout?.bind(view);
    const tables = new Map(), dirty = new Set(), originals = new Map();
    let stopped = false, frame = null;
    const active = () => activeMaterials.has(String(doc.documentElement.getAttribute('data-mci-material') || '').toLowerCase());
    const belongs = (element, table) => element.closest(TABLE) === table;
    const connected = element => element.isConnected !== false && doc.documentElement.contains(element);
    const restore = cell => {
        const original = originals.get(cell);
        if (!original) return;
        if (original.value) cell.style.setProperty('clip-path', original.value, original.priority);
        else cell.style.removeProperty('clip-path');
        originals.delete(cell);
    };
    const restoreAll = () => { for (const cell of [...originals.keys()]) restore(cell); };

    const resizeObserver = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(entries => {
        for (const entry of entries) mark(entry.target.closest?.(TABLE));
    }) : null;

    function schedule() {
        if (!stopped && active() && dirty.size && frame === null) frame = requestFrame(flush);
    }
    function mark(table) { if (tables.has(table)) { dirty.add(table); schedule(); } }
    function markAll() { for (const table of tables.keys()) dirty.add(table); schedule(); }
    function unregister(table) {
        const sections = tables.get(table);
        if (!sections) return;
        resizeObserver?.unobserve(table);
        for (const section of sections) resizeObserver?.unobserve(section);
        tables.delete(table); dirty.delete(table);
        for (const [cell, original] of originals) if (original.table === table) restore(cell);
    }
    function discover(node) {
        if (!node || node.nodeType !== 1) return;
        const found = [...(node.matches(TABLE) ? [node] : []), ...node.querySelectorAll(TABLE)];
        for (const table of found) if (!tables.has(table) && connected(table)) {
            tables.set(table, new Set()); resizeObserver?.observe(table); mark(table);
        }
    }

    function flush() {
        frame = null;
        if (stopped || !active()) { dirty.clear(); restoreAll(); return; }
        const pending = [...dirty]; dirty.clear();
        const changes = [], eligible = new Map(), removed = [];
        // 整批先读取所有视口/sticky/普通单元格几何，最后才统一写style，避免逐格强制布局。
        for (const table of pending) {
            if (!connected(table) || !table.matches(TABLE)) { removed.push(table); continue; }
            const sections = new Set([...table.querySelectorAll(SECTIONS)].filter(section => belongs(section, table)));
            const oldSections = tables.get(table);
            for (const section of oldSections) if (!sections.has(section)) resizeObserver?.unobserve(section);
            for (const section of sections) if (!oldSections.has(section)) resizeObserver?.observe(section);
            tables.set(table, sections);
            const cellsSeen = new Set(); eligible.set(table, cellsSeen);
            for (const section of sections) {
                const viewport = section.getBoundingClientRect();
                if (viewport.width <= 0) continue;
                const cells = [...section.querySelectorAll('th, td')].filter(cell => belongs(cell, table));
                const measured = cells.map(cell => ({ cell, rect: cell.getBoundingClientRect() }));
                let left = viewport.left, right = viewport.right;
                for (const { cell, rect } of measured) if (rect.width > 0) {
                    if (cell.classList.contains('el-table-fixed-column--left')) left = Math.max(left, Math.min(viewport.right, rect.right));
                    if (cell.classList.contains('el-table-fixed-column--right')) right = Math.min(right, Math.max(viewport.left, rect.left));
                }
                for (const { cell, rect } of measured) if (!isFixed(cell)) {
                    cellsSeen.add(cell);
                    changes.push({ cell, table, clip: computeMaterialTableClip(rect, left, right) });
                }
            }
        }
        for (const table of removed) unregister(table);
        for (const [cell, original] of originals) if (eligible.has(original.table) && !eligible.get(original.table).has(cell)) changes.push({ cell, clip: null });
        for (const { cell, table, clip } of changes) {
            if (!clip) { restore(cell); continue; }
            if (!originals.has(cell)) originals.set(cell, { table, value: cell.style.getPropertyValue('clip-path'), priority: cell.style.getPropertyPriority('clip-path') });
            if (cell.style.getPropertyValue('clip-path') !== clip || cell.style.getPropertyPriority('clip-path') !== 'important') cell.style.setProperty('clip-path', clip, 'important');
        }
    }

    const onScroll = event => {
        const target = event.target;
        const table = target?.closest?.(TABLE);
        if (table) { mark(table); return; }
        for (const current of tables.keys()) if (target === doc || target === view || target?.contains?.(current)) mark(current);
    };
    const onResize = () => markAll();
    const mutationObserver = typeof view.MutationObserver === 'function' ? new view.MutationObserver(records => {
        if (stopped) return;
        if (!active()) {
            if (frame !== null) { cancelFrame?.(frame); frame = null; }
            dirty.clear(); restoreAll();
        }
        for (const record of records) {
            if (record.type === 'childList') {
                for (const node of record.addedNodes) discover(node);
                mark(record.target.closest?.(TABLE));
            } else if (record.type === 'attributes') {
                // 自己写clip-path不改变布局，不得使MutationObserver和rAF形成永久循环。
                if (record.attributeName === 'style' && withoutClip(record.oldValue) === withoutClip(record.target.getAttribute('style'))) continue;
                if (record.target === doc.documentElement || record.target === doc.body) markAll();
                else { if (record.attributeName === 'class') discover(record.target); mark(record.target.closest?.(TABLE)); }
            }
        }
        for (const table of tables.keys()) if (!connected(table) || !table.matches(TABLE)) unregister(table);
        if (active()) schedule();
    }) : null;
    discover(doc.documentElement);
    mutationObserver?.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'data-mci-material', 'data-mci-ui-density', 'data-mci-density', 'data-theme'] });
    doc.addEventListener('scroll', onScroll, true);
    view.addEventListener?.('resize', onResize);
    markAll();
    const stop = () => {
        if (stopped) return;
        stopped = true;
        if (frame !== null) cancelFrame?.(frame);
        frame = null; mutationObserver?.disconnect(); resizeObserver?.disconnect();
        doc.removeEventListener('scroll', onScroll, true); view.removeEventListener?.('resize', onResize);
        restoreAll(); dirty.clear(); tables.clear();
    };
    stop.refresh = () => { if (!stopped) markAll(); };
    return stop;
}
