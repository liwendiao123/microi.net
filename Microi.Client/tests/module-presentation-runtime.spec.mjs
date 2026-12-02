import assert from "node:assert/strict";
import { mergeTableColumnMetadata } from "../src/views/form-engine/mixins/table-field-data-source.js";
import { platformUiMessages } from "../src/lang/platform-ui.js";
import fs from "node:fs";
import test from "node:test";
import {
    buildAutomaticPresentationMetrics,
    collectBadgeApiGroups,
    formatBadgeValue,
    formatTableReportValue,
    getValueByPath,
    localizeCompletedStatus,
    localizeTableTemplateValue,
    normalizeButtonBadge,
    normalizeMenuBadgeConfig,
    resolveButtonBadgeValue,
    resolveListPresentationHeader,
    resolveModuleOpenFirstRecord,
    resolveMetricValue
} from "../src/views/form-engine/form-view-blocks/module-presentation-runtime.js";

test("sys_menu OpenFirstRecord overrides the legacy ViewSchema fallback", () => {
    assert.equal(resolveModuleOpenFirstRecord({ OpenFirstRecord: 1 }, { OpenFirstRecord: false }), true);
    assert.equal(resolveModuleOpenFirstRecord({ OpenFirstRecord: 0 }, { OpenFirstRecord: true }), false);
    assert.equal(resolveModuleOpenFirstRecord({ OpenFirstRecord: "false" }, { OpenFirstRecord: 1 }), false);
    assert.equal(resolveModuleOpenFirstRecord({}, { OpenFirstRecord: "true" }), true);
    assert.equal(resolveModuleOpenFirstRecord({ OpenFirstRecord: null }, { OpenFirstRecord: 1 }), true);
    assert.equal(resolveModuleOpenFirstRecord({ OpenFirstRecord: "" }, { OpenFirstRecord: 1 }), true);
    assert.equal(resolveModuleOpenFirstRecord({}, {}), false);
});

test("top-level desktop lists receive a compact default header without enabling ViewSchema", () => {
    const header = resolveListPresentationHeader({
        menu: { Name: "全量测试(勿删)", EnableViewSchema: 0 },
        table: { Description: "测试模块" },
        fields: [
            { Name: "TotalAmount", Label: "总金额", Component: "NumberText", Type: "decimal(18,2)" },
            { Name: "Status", Label: "状态", Component: "Select", Type: "varchar(25)" }
        ],
        statistics: { TotalAmount: 320.5 },
        rows: [{ Status: "待处理" }, { Status: "已完成" }],
        rowCount: 18
    });
    assert.equal(header.Visible, true);
    assert.equal(header.IsDefault, true);
    assert.equal(header.Title, "全量测试(勿删)");
    assert.equal(header.Description, "测试模块");
    assert.deepEqual(header.Metrics.map((metric) => metric.Label), ["总金额合计", "筛选结果", "本页待处理"]);
    const reversed = buildAutomaticPresentationMetrics({
        fields: [{ Name: "Status", Label: "状态", Component: "Select", Type: "varchar(25)" }],
        rows: [{ Status: "已完成" }, { Status: "待处理" }]
    });
    assert.equal(reversed.find((metric) => metric.Label === "本页已完成").DefaultValue, 1);

    assert.equal(resolveListPresentationHeader({ menu: { Name: "子表" }, isTableChild: true }).Visible, false);
    assert.equal(resolveListPresentationHeader({ menu: { Name: "嵌入表" }, embedded: true }).Visible, false);
    assert.equal(resolveListPresentationHeader({ menu: { Name: "关联表" }, isJoinTable: true }).Visible, false);
    assert.equal(resolveListPresentationHeader({ menu: { Name: "移动端" }, isPhoneView: true }).Visible, true);
});

test("legacy metric fallback uses real aggregates or labelled current-page values and never fabricates random data", () => {
    const fields = [
        { Name: "Amount", Label: "金额", Component: "NumberText", Type: "decimal(18,2)" },
        { Name: "Status", Label: "状态", Component: "Select", Type: "varchar(25)" }
    ];
    const aggregated = buildAutomaticPresentationMetrics({
        fields,
        statistics: { Amount: 99.5 },
        rows: [{ Amount: 10, Status: "待审核" }, { Amount: 20, Status: "待审核" }]
    });
    assert.equal(aggregated[0].DefaultValue, 99.5);
    assert.equal(aggregated[0].Label, "金额合计");

    const currentPage = buildAutomaticPresentationMetrics({ fields, rows: [{ Amount: 10 }, { Amount: "20.5" }] });
    assert.equal(currentPage[0].DefaultValue, 30.5);
    assert.equal(currentPage[0].Label, "本页金额");
    assert.doesNotMatch(JSON.stringify(currentPage), /random|随机/i);

    const generic = buildAutomaticPresentationMetrics({ fields: [{ Name: "Name", Label: "名称", Type: "varchar(200)" }], rows: [] });
    assert.deepEqual(generic.map((metric) => metric.Source), ["DataCount", "PageCount"]);
});

test("configured list presentation overrides the default title and mobile receives truthful fallback metrics", () => {
    const view = {
        Layout: {
            Hero: {
                Title: "采购合同",
                Description: "采购合同统计",
                Metrics: [{ Key: "total", Label: "数量", Field: "Id" }]
            }
        }
    };
    const desktop = resolveListPresentationHeader({ menu: { Name: "合同" }, view });
    assert.equal(desktop.Visible, true);
    assert.equal(desktop.IsDefault, false);
    assert.equal(desktop.Title, "采购合同");

    const mobile = resolveListPresentationHeader({ menu: { Name: "合同" }, view, isPhoneView: true });
    assert.equal(mobile.Visible, true);
    assert.equal(mobile.Metrics.length, 1);
    const titleOnlyMobile = resolveListPresentationHeader({
        menu: { Name: "合同" },
        view: { Layout: { Hero: { Title: "仅标题", Metrics: [] } } },
        isPhoneView: true
    });
    assert.equal(titleOnlyMobile.Visible, true);
    assert.deepEqual(titleOnlyMobile.Metrics.map((metric) => metric.Source), ["DataCount", "PageCount"]);
});

test("default banner descriptions skip the untranslated copy of a localized menu title", () => {
    const rawName = "生产入库单";
    const viName = "Phiếu nhập kho sản xuất";
    const buildHeader = (name, locale, description = rawName) => resolveListPresentationHeader({
        menu: { Name: name, _RawName: rawName, Description: description },
        table: { Description: name },
        presentationText: (key, _fallback, { label } = {}) =>
            platformUiMessages[locale].Msg.FormPresentation[key].replace("{label}", label ?? "")
    });
    for (const locale of ["vi", "zh-CN", "vi"]) {
        const header = buildHeader(locale === "vi" ? viName : rawName, locale);
        assert.equal(header.Description, locale === "vi"
            ? `Dữ liệu, tiến độ và chỉ số chính của ${viName}`
            : `${rawName}的业务数据、进度与关键指标`);
    }
    assert.equal(buildHeader(viName, "vi", "只包含已过账记录").Description, "只包含已过账记录");
});

test("report numbers follow the selected language and preserve text and Chinese compact units", () => {
    assert.equal(formatTableReportValue("20,834,487", "zh-CN"), "2,083.45万");
    assert.equal(formatTableReportValue(211948, "vi").replace(/\s+/g, " "), "211,95 N");
    assert.equal(formatTableReportValue(211948, "en"), "211.95K");
    assert.equal(formatTableReportValue(211948, "zh-CN"), "21.19万");
    assert.equal(formatTableReportValue(20834487, "vi").replace(/\s+/g, " "), "20,83 Tr");
    assert.equal(formatTableReportValue(100000000, "zh-TW"), "1億");
    assert.equal(formatTableReportValue(10050, "zh-CN"), "1万");
    assert.equal(formatTableReportValue(-1214.5, "vi"), "-1.214,5");
    assert.equal(formatTableReportValue("已完成", "vi"), "已完成");
    assert.equal(formatTableReportValue(null, "vi"), "");
});

test("menu badge configuration is disabled unless both switch and ApiEngine are configured", () => {
    assert.equal(normalizeMenuBadgeConfig({ Enabled: 1 }).Enabled, false);
    const config = normalizeMenuBadgeConfig({
        Enabled: 1,
        ApiEngineKey: "inventory_badge",
        Tooltip: "  当前低库存商品数  "
    });
    assert.equal(config.Enabled, true);
    assert.equal(config.Tooltip, "当前低库存商品数");
    assert.equal(config.ValuePath, "Data.Value");
    assert.equal(formatBadgeValue(210, config), "99+");
    assert.equal(formatBadgeValue(0, config), null);
});

test("safe response paths support arrays and reject prototype traversal", () => {
    const response = { Data: { Rows: [{ Value: 7 }] } };
    assert.equal(getValueByPath(response, "Data.Rows[0].Value"), 7);
    assert.equal(getValueByPath(response, "Data.__proto__.polluted", "blocked"), "blocked");
});

test("button badge accepts visual flattened fields and resolves page and row values", () => {
    const button = {
        Name: "附件",
        BadgeEnabled: 1,
        BadgeApiEngineKey: "attachment_counts",
        BadgeTone: "warning",
        BadgeMax: 999,
        BadgeRefreshSeconds: 60
    };
    const badge = normalizeButtonBadge(button);
    const response = {
        Data: {
            Buttons: { "附件": 12 },
            Rows: { row1: { "附件": 3 } }
        }
    };
    assert.equal(badge.Enabled, true);
    assert.equal(badge.RefreshSeconds, 60);
    assert.equal(resolveButtonBadgeValue(response, badge, "附件"), 12);
    assert.equal(resolveButtonBadgeValue(response, badge, "附件", "row1"), 3);
    assert.equal(collectBadgeApiGroups([[button]]).get("attachment_counts").length, 1);
});

test("metric values can be selected explicitly or inferred by metric key", () => {
    assert.equal(resolveMetricValue({ Data: { Total: 176 } }, { ValuePath: "Data.Total" }), 176);
    assert.equal(resolveMetricValue({ Data: { Metrics: { unpaid: 23 } } }, { Key: "unpaid" }), 23);
});

test("PageTabs badges stay inside the tabs layout instead of using clipped negative offsets", () => {
    const source = fs.readFileSync(new URL("../src/styles/diy-table.scss", import.meta.url), "utf8");
    const block = source.match(/\.page-tab-stat-badge\s*\{([\s\S]*?)\n\}/)?.[1] || "";
    assert.match(block, /position:\s*relative/);
    assert.match(block, /inset:\s*auto/);
    assert.doesNotMatch(block, /(?:top|inset-block-start):\s*-\d/);
});

test("templated trailing fields render their own visual without a second chip or descriptor icon", () => {
    const source = fs.readFileSync(new URL("../src/views/form-engine/diy-table.vue", import.meta.url), "utf8");
    const start = source.indexOf('v-for="trailingField in GetVisibleListColumnTrailingFields(field, scope.row)"');
    const block = start >= 0 ? source.slice(start, start + 1800) : "";
    const templateEnd = block.indexOf("v-else");
    const templateBranch = templateEnd >= 0 ? block.slice(0, templateEnd) : block;
    assert.match(templateBranch, /v-if="isMuban\(trailingField, scope\)"/);
    const templateClasses = [...templateBranch.matchAll(/class="([^"]*)"/g)].flatMap(([, value]) => value.split(/\s+/));
    assert.ok(templateClasses.includes("module-composite-template-result"), "the template branch retains its visual class alongside material markers");
    assert.doesNotMatch(templateBranch, /<fa-icon/);
    assert.match(block.slice(templateEnd), /class="module-composite-chip"/);
    assert.match(block.slice(templateEnd), /<fa-icon v-if="trailingField\.Icon"/);
});

test("mobile cards hide empty configured regions and avoid duplicate field suffixes", () => {
    const tableSource = fs.readFileSync(new URL("../src/views/form-engine/diy-table.vue", import.meta.url), "utf8");
    const mixinSource = fs.readFileSync(new URL("../src/views/form-engine/mixins/diy-table-presentation.mixin.js", import.meta.url), "utf8");

    assert.match(tableSource, /HasAnyPresentationFieldValue\(item, CardRightFieldList\)/);
    assert.match(tableSource, /GetVisibleCardContentFields\(item\)/);
    assert.match(tableSource, /GetPresentationDecoratedFieldValue\(item, rightField\)/);
    assert.match(mixinSource, /valueTrimmed\.endsWith\(suffix\.trim\(\)\)/);
    assert.match(mixinSource, /canInlineEdit \|\| this\.HasPresentationFieldValue\(row, field\)/);
});

test("module header, metric strip and compound search consume runtime theme tokens", () => {
    const styleSource = fs.readFileSync(new URL("../src/styles/diy-table.scss", import.meta.url), "utf8");
    const buttonSource = fs.readFileSync(new URL("../src/styles/itdos.diy.scss", import.meta.url), "utf8");
    const headerStart = styleSource.indexOf(".module-presentation-header {");
    const headerBlock = headerStart >= 0 ? styleSource.slice(headerStart, headerStart + 18000) : "";
    const metricItemStart = styleSource.indexOf(".module-presentation-header .module-metric-item {");
    const metricItemBlock = metricItemStart >= 0 ? styleSource.slice(metricItemStart, metricItemStart + 1200) : "";
    const searchStart = styleSource.indexOf(".keyword-search {");
    const searchBlock = searchStart >= 0 ? styleSource.slice(searchStart, searchStart + 6500) : "";

    assert.match(headerBlock, /--mci-presentation-header-bg/);
    assert.match(headerBlock, /--metric-surface/);
    assert.match(headerBlock, /--metric-icon-surface/);
    assert.match(headerBlock, /--mci-presentation-accent-gradient/);
    assert.match(headerBlock, /grid-template-columns:\s*minmax\(250px,\s*0\.78fr\)\s*minmax\(0,\s*2\.22fr\)/);
    assert.match(styleSource, /\.module-presentation-header \.module-metric-strip[\s\S]*?border:\s*0/);
    assert.match(metricItemBlock, /background:\s*color-mix\(in srgb,\s*var\(--metric-color/);
    assert.doesNotMatch(headerBlock, /background:\s*rgba\(248,\s*250,\s*252,\s*0\.68\)/);
    assert.match(searchBlock, /focus-within/);
    assert.match(searchBlock, /--mci-keyword-action-width:\s*34px/);
    assert.match(searchBlock, /flex:\s*0 0 var\(--mci-keyword-action-width\)/);
    assert.match(searchBlock, /--mci-text-secondary/);
    assert.match(searchBlock, /\.el-input__inner::placeholder/);
    assert.doesNotMatch(searchBlock, /--mci-text-on-primary/);
    assert.match(searchBlock, /overflow:\s*hidden/);
    assert.match(buttonSource, /height:\s*100%[\s\S]*?border-radius:\s*inherit/);
});

test("composite MinWidth remains the flex minimum and unconfigured fields receive semantic widths", () => {
    const source = fs.readFileSync(new URL("../src/views/form-engine/mixins/diy-table-ui.mixin.js", import.meta.url), "utf8");
    const start = source.indexOf("GetColWidth(field, fieldIndex)");
    const block = start >= 0 ? source.slice(start, start + 2600) : "";
    assert.match(block, /presentationColumn\.MinWidth/);
    assert.doesNotMatch(block, /fieldIndex\s*==\s*visibleFields\.length\s*-\s*1/);
    assert.match(block, /return 200/);
    assert.match(block, /return 170/);
    assert.match(block, /return 140/);
});

test("presentation designer wide rows declare one grid track per control", () => {
    const source = fs.readFileSync(new URL("../src/views/form-engine/diy-components/diy-module-presentation-designer.vue", import.meta.url), "utf8");
    const gridTracks = (value) => {
        const tracks = [];
        let depth = 0;
        let current = "";
        for (const character of String(value || "").trim()) {
            if (/\s/.test(character) && depth === 0) {
                if (current) tracks.push(current);
                current = "";
                continue;
            }
            if (character === "(") depth += 1;
            if (character === ")") depth -= 1;
            current += character;
        }
        if (current) tracks.push(current);
        return tracks;
    };
    const metricGrid = source.match(/\.metric-row\s*\{[\s\S]*?grid-template-columns:\s*([^;]+);/)?.[1];
    const descriptorGrid = source.match(/\.descriptor-editor\s*\{[\s\S]*?grid-template-columns:\s*([^;]+);/)?.[1];

    assert.equal(gridTracks(metricGrid).length, 15);
    assert.equal(gridTracks(descriptorGrid).length, 8);
    assert.match(source, /class="metric-table-scroll"/);
    assert.match(source, /\.metric-table-scroll\s*\{[\s\S]*?overflow-x:\s*auto/);
    assert.match(source, /container-type:\s*inline-size/);
    assert.match(source, /@container\s*\(max-width:\s*1200px\)[\s\S]*?\.zone-grid\s*\{\s*grid-template-columns:\s*1fr/);
    assert.match(source, /常规仅 1 项.*紧凑双行/);
});
test("legacy selection labels cannot override the current field language", () => {
    const viField = { Id: "product", Name: "Product", _RawLabel: "产品名称", Label: "Tên sản phẩm" };
    assert.equal(mergeTableColumnMetadata(viField, { Id: "product", Label: "产品名称", _DisplayLabel: "词条重复" }).Label, "Tên sản phẩm");
    assert.equal(mergeTableColumnMetadata(viField, { Id: "product", Label: "", AsName: "Item" }).AsName, "Item");
    assert.equal(mergeTableColumnMetadata(viField, { Id: "product", Label: "专用标题" }).Label, "专用标题");
    const selection = { Id: "product", Label: "专用标题", _DisplayLabel: "Tên mặt hàng", AsName: "Item" };
    const localized = mergeTableColumnMetadata(viField, selection);
    assert.equal(localized.Label, "Tên mặt hàng");
    assert.equal(localized.AsName, "Item");
    assert.equal(selection.Label, "专用标题");
    assert.equal(viField.Label, "Tên sản phẩm");
    const originalField = { ...viField, Label: viField._RawLabel };
    const originalSelection = { Id: "product", Label: "专用标题", AsName: "Item" };
    for (let iteration = 0; iteration < 3; iteration++) {
        assert.equal(mergeTableColumnMetadata(viField, selection).Label, "Tên mặt hàng");
        assert.equal(mergeTableColumnMetadata(originalField, originalSelection).Label, "专用标题");
    }
});

test("status translations apply to plain text, legacy V8 badges and banner counts without rewriting the row", () => {
    const field = { Name: "DanjuLX", _RawLabel: "单据状态", Label: "Loại chứng từ", Component: "Text" };
    const row = Object.freeze({ DanjuLX: "完成", DanjuLX_TmpEngineResult: '<span style="color:green">完成</span>' });
    const words = platformUiMessages.vi.Msg.FormPresentation;
    const vietnamese = key => words[key];
    assert.equal(localizeCompletedStatus(field, row.DanjuLX, vietnamese), "Hoàn thành");
    assert.equal(localizeTableTemplateValue(field, row, vietnamese), '<span style="color:green">Hoàn thành</span>');
    assert.equal(localizeTableTemplateValue(field, row, () => "完成"), row.DanjuLX_TmpEngineResult);
    assert.equal(localizeTableTemplateValue(field, row, () => "<img>"), '<span style="color:green">&lt;img&gt;</span>');
    assert.equal(localizeTableTemplateValue(field, { DanjuLX: "已取消", DanjuLX_TmpEngineResult: "完成" }, vietnamese), "完成");
    assert.equal(localizeTableTemplateValue(field, { ...row, DanjuLX_TmpEngineResult: "<span><b>完成</b></span>" }, vietnamese), "<span><b>完成</b></span>");
    assert.equal(localizeCompletedStatus({ Name: "Product", _RawLabel: "品名" }, "完成", vietnamese), "完成");
    const metrics = buildAutomaticPresentationMetrics({
        fields: [field],
        rows: [row, row],
        presentationText: (key, fallback, params) => (words[key] || fallback).replace("{label}", params?.label || "")
    });
    const metric = metrics.find(({ Key }) => Key.startsWith("AutoCategory:"));
    assert.equal(metric.Label, "Hoàn thành trên trang này");
    assert.equal(metric.Key, "AutoCategory:DanjuLX:完成");
    assert.equal(metric.DefaultValue, 2);
    for (let iteration = 0; iteration < 3; iteration++) {
        assert.equal(localizeTableTemplateValue(field, row, vietnamese), '<span style="color:green">Hoàn thành</span>');
        assert.equal(localizeTableTemplateValue(field, row, () => "完成"), row.DanjuLX_TmpEngineResult);
    }
    assert.equal(row.DanjuLX, "完成");
});

test("Vietnamese list banner composes labels without promoting audit flags", () => {
    const words = platformUiMessages.vi.Msg.FormPresentation;
    const header = resolveListPresentationHeader({
        menu: { Name: "Nhiệm vụ chuẩn bị vật liệu" },
        fields: [
            { Name: "PaichanSL", Label: "Số lượng sản xuất", _RawLabel: "排产数量", Component: "NumberText" },
            { Name: "IsDeleted", Label: "Xóa", _RawLabel: "是否已删除", Type: "int" }
        ],
        rows: [{ PaichanSL: 37, IsDeleted: 0 }],
        presentationText: (key, _fallback, params) => words[key].replace("{label}", params?.label || "")
    });
    assert.equal(header.Metrics[0].Label, "Số lượng sản xuất trên trang này");
    assert.equal(header.Metrics[0].DefaultValue, 37);
    assert.equal(header.Metrics.find(item => item.Key === "AutoDataCount").Label, "Kết quả lọc");
    assert.equal(header.Metrics.some(item => item.RuntimeField === "IsDeleted"), false);
    assert.match(header.Description, /^Dữ liệu/);
});
