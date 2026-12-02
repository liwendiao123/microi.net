import characterData from "pinyin/lib/data/dict-zi.js";
import { toFixed } from "pinyin/lib/format.js";
import { ENUM_PINYIN_STYLE } from "pinyin/lib/constant.js";

const characters = characterData.default ?? characterData;
export const { NORMAL, FIRST_LETTER } = ENUM_PINYIN_STYLE;

// 字段标识和菜单搜索只需要单字的首选读音。复用锁定版本的字典和声调规则，保持同步 V8 契约。
export function menuPinyin(text, style = NORMAL) {
    if (typeof text !== "string") return [];
    const result = [];
    let literalStart = 0;
    for (let index = 0; index < text.length; index++) {
        const readings = characters[text.charCodeAt(index)];
        if (!readings) continue;
        if (literalStart < index) result.push([text.slice(literalStart, index)]);
        const comma = readings.indexOf(",");
        result.push([toFixed(comma < 0 ? readings : readings.slice(0, comma), style)]);
        literalStart = index + 1;
    }
    if (literalStart < text.length) result.push([text.slice(literalStart)]);
    return result;
}
