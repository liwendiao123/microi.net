export const scene = {
  type: 'scene', label: '原生视觉场景', category: 0, show: 1, icon: 'MagicStick', img: '',
  widgetOption: { height: 400, dynamicStyle: { padding: '0px', backgroundColor: '' } },
  widgetParams: [
    { sort: 0, label: '数据来源', type: 'textarea', value: '', typeOptions: { rows: 3, dataJson: {} } },
    { sort: 1, label: '场景布局与样式', type: 'scene', value: { id: 'scene-root', type: 'grid', style: { gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '16px' }, mobileStyle: { gridTemplateColumns: '1fr' }, children: [
      { id: 'scene-title', type: 'text', tag: 'h2', text: '运营看板', style: { gridColumn: '1 / -1', fontSize: '24px' } },
      { id: 'scene-card', type: 'block', surface: 'glass', hover: 'lift', pointer: 'glow', children: [ { type: 'text', text: '在此添加指标、图表与业务内容' } ] },
    ] } },
  ],
}
