/** 顶层持久化元数据，与控件 Config 及复合列 ViewSchema.Columns[].Align 分离。 */
export declare const FORM_PRESENTATION_METADATA: {
    readonly field: {
        readonly TableAlign: {
            readonly values: readonly ["auto", "left", "center", "right"];
            readonly default: "auto";
            readonly description: "diy_field 顶层表格单元格对齐。null/空/auto 自动：文本、日期、Select、Department、AutoNumber 左；NumberText 右；布尔/视觉控件居中，未知控件按物理类型。显式值覆盖自动，复合列 Align 保持独立优先。";
        };
    };
    readonly table: {
        readonly FieldDescriptionMode: {
            readonly values: readonly ["inline", "tooltip"];
            readonly default: "inline";
            readonly description: "diy_table 顶层字段说明模式。null/空默认 inline；tooltip 在 Label 旁图标以悬停、键盘聚焦或窄屏点击显示，不改变布局控件自身说明。";
        };
    };
};
/** 省略不覆盖，显式 null/空串清回缺省；不把未知值悄悄转换成默认。 */
export declare function presentationValue(record: Record<string, unknown>, lower: string, upper: string, values: readonly string[]): unknown;
export declare const tableAlignValue: (record: Record<string, unknown>) => unknown;
export declare const fieldDescriptionModeValue: (record: Record<string, unknown>) => unknown;
/** MCP 的暂存属性不进入数据库；null 恢复显示，省略不改其它导航键。 */
export declare function normalizeFormNavigationVisibility(value: unknown): Record<string, boolean> | undefined;
/** 从当前租户回读后仅合并两个键，复用现有 FormPresentation 列，不新增后端字段。 */
export declare function mergeFormNavigationVisibility(current: unknown, flags: Record<string, boolean>): string;
//# sourceMappingURL=form-presentation.d.ts.map