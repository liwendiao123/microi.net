const base = 'https://file.microi.net/itdos/docs/cases/2026-11-25/training-engines/202611/'
const png = (fileName, objectName, alt, bytes, sha256) => ({
  fileName, url: base + objectName, alt, bytes, sha256, mimeType: 'image/png', width: 3828, height: 1962,
})

export const visionInspection = png('vision-video-inspection.png', 'vision-video-inspection-01M892AY8C54MQE1C2TJYBARY8.png',
  '车间视频巡检与安全帽检测提示', 5181887, '8b527274d882b871a14af5dc4c211dc16f9e5001b22ae474a97c855292f1fc28')
export const translationProduction = png('translation-burmese-production.png', 'translation-burmese-production-01M892AX3NW917P87AEB8650W2.png',
  '缅甸语生产管理界面', 1348301, 'f4ee08bd0bd38ad9550d56272888b60fd1ebf05b5a1f3a641f8d68e10f1ca9d3')
export const businessBlueprint = png('ontology-business-blueprint.png', 'ontology-business-blueprint-01M892BDDKV7F809M1KV1FDNWT.png',
  '业务蓝图 · 预约系统的流程与吾码实现映射', 795741, '4eebbdb3122ba75ad6d32e4eed5dfa5d118071704145ca6ce8b828d9453025a1')
export const ontologyOriginals = [
  png('ontology-relationships.png', 'ontology-relationships-01M892AXDY9D2KPR6P200CMA44.png',
    '本体工程 · 业务关系星图', 3746032, '181eed2465fce14575d137fbdfe657f417eaa3988deb2870f090efe2407b2c7e'),
  png('ontology-lineage.png', 'ontology-lineage-01M892BD8GQTH41K2QK13B5B57.png',
    '本体工程 · 数据血缘与来源证据', 997800, '4ee713afdf330a2be95baef81b9e910596601b9f4723c5f2c27aa8da11771137'),
  businessBlueprint,
]
