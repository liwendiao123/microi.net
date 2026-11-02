// 来源胶囊仍是可点击按钮：越过阈值才成为拖动，关闭按钮不接入本控制器。
export function createRenderSourceDrag({ element, boundary, onMove = () => {}, margin = 8, threshold = 4 }) {
    let offset = { x: 0, y: 0 };
    let pointer = null;
    let suppressClick = false;
    const viewport = () => ({ left: 0, top: 0, right: globalThis.innerWidth, bottom: globalThis.innerHeight });
    function constrain(next) {
        const rect = element.getBoundingClientRect();
        const host = boundary()?.getBoundingClientRect() || viewport();
        const screen = viewport();
        const left = Math.max(host.left, screen.left) + margin;
        const top = Math.max(host.top, screen.top) + margin;
        const right = Math.min(host.right, screen.right) - margin;
        const bottom = Math.min(host.bottom, screen.bottom) - margin;
        const baseX = rect.left - offset.x, baseY = rect.top - offset.y;
        const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
        return { x: clamp(next.x, left - baseX, right - rect.width - baseX), y: clamp(next.y, top - baseY, bottom - rect.height - baseY) };
    }
    function apply(next) { offset = constrain(next); onMove({ ...offset }); }
    function finish(cancelled = false) {
        if (!pointer) return;
        const active = pointer;
        pointer = null;
        suppressClick = active.moved;
        if (cancelled) apply(active.offset);
        if (active.target.hasPointerCapture?.(active.id)) active.target.releasePointerCapture(active.id);
    }
    const controller = {
        start(event) {
            if (event.button !== 0 || event.isPrimary === false || pointer) return;
            suppressClick = false;
            pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, offset: { ...offset }, moved: false, target: event.currentTarget };
            event.currentTarget.setPointerCapture?.(event.pointerId);
        },
        move(event) {
            if (!pointer || event.pointerId !== pointer.id) return;
            const x = event.clientX - pointer.x, y = event.clientY - pointer.y;
            if (!pointer.moved && Math.hypot(x, y) < threshold) return;
            pointer.moved = true;
            event.preventDefault();
            apply({ x: pointer.offset.x + x, y: pointer.offset.y + y });
        },
        end(event) { if (pointer?.id === event.pointerId) finish(); },
        cancel(event) { if (!event || pointer?.id === event.pointerId) finish(true); },
        consumeClick(event) {
            const blocked = suppressClick && event.detail !== 0;
            suppressClick = false;
            return blocked;
        },
        constrain() { apply(offset); },
        reset() { finish(true); suppressClick = false; offset = { x: 0, y: 0 }; onMove({ ...offset }); },
        dispose() { finish(true); }
    };
    return controller;
}
