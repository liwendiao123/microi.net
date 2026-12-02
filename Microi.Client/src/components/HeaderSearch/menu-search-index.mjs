import Fuse from "fuse.js";
import { menuPinyin } from "../../utils/menu-pinyin.mjs";

export function createMenuSearchIndex(routes, includePinyin) {
    const readings = new Map();
    function titleReading(title) {
        if (!readings.has(title)) readings.set(title, menuPinyin(title).join(""));
        return readings.get(title);
    }

    // Fuse 在构造时读取字段。同步生成各级菜单的拼音，共用父菜单只转换一次。
    return new Fuse(routes, {
        shouldSort: true,
        threshold: 0.4,
        location: 0,
        distance: 100,
        minMatchCharLength: 1,
        keys: [
            { name: "title", weight: 0.7 },
            {
                name: "pinyinTitle",
                weight: 0.3,
                getFn: route => includePinyin && Array.isArray(route.title) ? route.title.map(titleReading) : []
            },
            { name: "path", weight: 0.3 }
        ]
    });
}
