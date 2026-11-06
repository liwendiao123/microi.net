export declare const goViewCatalog: {
    key: string;
    chartKey: string;
    conKey: string;
    title: string;
    package: string;
    category: string;
    categoryName: string;
    chartFrame: string;
    image: string;
    source: string;
    sourceSha256: string;
}[];
type Obj = Record<string, any>;
export declare const goViewHash: (content: string) => string;
/** 原生GoView协议，与mic_page.JsonObj完全分离；默认只收声明式数据，不替AI执行SQL/事件代码。 */
export declare function normalizeGoViewDesign(input: unknown): {
    ok: boolean;
    errors: string[];
    warnings: string[];
    value?: undefined;
    json?: undefined;
    sha256?: undefined;
    componentCount?: undefined;
} | {
    ok: boolean;
    errors: string[];
    warnings: string[];
    value: Obj | undefined;
    json: string | undefined;
    sha256: string | undefined;
    componentCount: number;
};
export declare function goViewSchema(): {
    engine: string;
    table: string;
    nameField: string;
    contentField: string;
    requiresSeparateContainer: boolean;
    designerRoute: string;
    previewRoute: string;
    root: {
        editCanvasConfig: {
            projectName: string;
            width: number;
            height: number;
            background: string;
            selectColor: boolean;
            chartThemeColor: string;
            previewScaleType: string;
        };
        requestGlobalConfig: {
            requestDataPond: never[];
            requestOriginUrl: string;
            requestInterval: number;
            requestIntervalUnit: string;
            requestParams: {
                Body: {
                    'form-data': {};
                    'x-www-form-urlencoded': {};
                    json: string;
                    xml: string;
                };
                Header: {};
                Params: {};
            };
        };
        componentList: never[];
    };
    componentShape: {
        id: string;
        key: string;
        isGroup: boolean;
        attr: {
            x: number;
            y: number;
            w: number;
            h: number;
            zIndex: number;
            offsetX: number;
            offsetY: number;
        };
        styles: {
            opacity: number;
            animations: never[];
        };
        preview: {
            overFlowHidden: boolean;
        };
        status: {
            lock: boolean;
            hide: boolean;
        };
        chartConfig: {
            key: string;
            chartKey: string;
            conKey: string;
            title: string;
            package: string;
            category: string;
            categoryName: string;
            chartFrame: string;
            image: string;
            source: string;
            sourceSha256: string;
        } | undefined;
        option: {
            dataset: string;
            fontSize: number;
            fontColor: string;
            paddingX: number;
            paddingY: number;
            textAlign: string;
            fontWeight: string;
            letterSpacing: number;
            backgroundColor: string;
        };
        request: {
            requestDataType: number;
            requestHttpType: string;
            requestUrl: string;
            requestContentType: number;
            requestParamsBodyType: string;
            requestParams: {
                Body: {};
                Header: {};
                Params: {};
            };
        };
    };
    dataRules: {
        LineCommon: string;
        PieCommon: string;
        TableScrollBoard: string;
        TextCommon: string;
        Border06: string;
    };
    security: string;
};
/** 供AI脚手架/模板使用的原生可编辑节点，身份只取当前安装目录。 */
export declare function createGoViewComponent(key: string, id: string, attr: Obj, option: Obj): {
    id: string;
    key: string;
    isGroup: boolean;
    attr: {
        x: number;
        y: number;
        w: number;
        h: number;
        offsetX: number;
        offsetY: number;
        zIndex: number;
    };
    styles: {
        filterShow: boolean;
        hueRotate: number;
        saturate: number;
        contrast: number;
        brightness: number;
        opacity: number;
        rotateZ: number;
        rotateX: number;
        rotateY: number;
        skewX: number;
        skewY: number;
        blendMode: string;
        animations: never[];
    };
    preview: {
        overFlowHidden: boolean;
    };
    status: {
        lock: boolean;
        hide: boolean;
    };
    request: {
        requestDataType: number;
        requestHttpType: string;
        requestUrl: string;
        requestIntervalUnit: string;
        requestContentType: number;
        requestParamsBodyType: string;
        requestParams: {
            Body: {
                'form-data': {};
                'x-www-form-urlencoded': {};
                json: string;
                xml: string;
            };
            Header: {};
            Params: {};
        };
    };
    events: {
        baseEvent: {};
        advancedEvents: {};
        interactEvents: never[];
    };
    chartConfig: {
        key: string;
        chartKey: string;
        conKey: string;
        title: string;
        package: string;
        category: string;
        categoryName: string;
        chartFrame: string;
        image: string;
    };
    option: Obj;
};
export {};
//# sourceMappingURL=go-view-design.d.ts.map