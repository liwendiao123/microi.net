type JsonRecord = Record<string, unknown>;
export declare const pageSceneNodeTypes: string[];
/** 原生场景只保存白名单节点和数据路径，不将任意 HTML/脚本误报为界面引擎能力。 */
export declare function validatePageScene(value: unknown, path?: string): string[];
export declare function buildScenePage(scene: JsonRecord, dataApi?: string, themeMode?: string): JsonRecord;
export {};
//# sourceMappingURL=page-scene.d.ts.map