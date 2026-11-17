/** 顶层持久化元数据，与控件 Config 及复合列 ViewSchema.Columns[].Align 分离。 */
export const FORM_PRESENTATION_METADATA = {
  field: { TableAlign: {
    values: ['auto', 'left', 'center', 'right'], default: 'auto',
    description: 'diy_field 顶层表格单元格对齐。null/空/auto 自动：文本、日期、Select、Department、AutoNumber 左；NumberText 右；布尔/视觉控件居中，未知控件按物理类型。显式值覆盖自动，复合列 Align 保持独立优先。',
  } },
  table: { FieldDescriptionMode: {
    values: ['inline', 'tooltip'], default: 'inline',
    description: 'diy_table 顶层字段说明模式。null/空默认 inline；tooltip 在 Label 旁图标以悬停、键盘聚焦或窄屏点击显示，不改变布局控件自身说明。',
  } },
} as const;

/** 省略不覆盖，显式 null/空串清回缺省；不把未知值悄悄转换成默认。 */
export function presentationValue(record: Record<string, unknown>, lower: string, upper: string, values: readonly string[]): unknown {
  if (Object.hasOwn(record, lower) && Object.hasOwn(record, upper) && record[lower] !== record[upper]) throw new Error(`${lower} 与 ${upper} 不一致`);
  const value = Object.hasOwn(record, lower) ? record[lower] : record[upper];
  if (value !== undefined && value !== null && value !== '' && (typeof value !== 'string' || !values.includes(value))) throw new Error(`${upper} 只允许 ${values.join(' / ')}，或 null/空字符串恢复默认`);
  return value;
}

export const tableAlignValue = (record: Record<string, unknown>) => presentationValue(record, 'tableAlign', 'TableAlign', FORM_PRESENTATION_METADATA.field.TableAlign.values);
export const fieldDescriptionModeValue = (record: Record<string, unknown>) => presentationValue(record, 'fieldDescriptionMode', 'FieldDescriptionMode', FORM_PRESENTATION_METADATA.table.FieldDescriptionMode.values);

/** MCP 的暂存属性不进入数据库；null 恢复显示，省略不改其它导航键。 */
export function normalizeFormNavigationVisibility(value: unknown): Record<string, boolean> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('分组导航开关配置必须为对象');
  const result: Record<string, boolean> = {};
  for (const [key, flag] of Object.entries(value)) {
    if (!['HideCount', 'HideBadge'].includes(key)) throw new Error('未知的分组导航开关');
    if (flag !== null && typeof flag !== 'boolean') throw new Error('分组导航开关只允许布尔值或 null');
    result[key] = flag === true;
  }
  return result;
}

/** 从当前租户回读后仅合并两个键，复用现有 FormPresentation 列，不新增后端字段。 */
export function mergeFormNavigationVisibility(current: unknown, flags: Record<string, boolean>): string {
  let config = current == null || current === '' ? {} : current;
  if (typeof config === 'string') {
    try { config = JSON.parse(config); }
    catch { throw new Error('现有表单展示配置不是有效 JSON，请先修复配置'); }
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('现有表单展示配置结构不正确');
  const record = config as Record<string, unknown>;
  const navigation = record.Navigation;
  if (navigation != null && (typeof navigation !== 'object' || Array.isArray(navigation))) throw new Error('现有分组导航配置结构不正确');
  return JSON.stringify({ ...record, Navigation: { ...(navigation as Record<string, unknown>), ...flags } });
}
