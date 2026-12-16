const autoStopKey = "microi.ai.voice.autoStop";

export function readAutoStop(browser) {
    try { return browser.localStorage.getItem(autoStopKey) === "1"; }
    catch { return false; }
}

export function saveAutoStop(browser, value) {
    try { browser.localStorage.setItem(autoStopKey, value ? "1" : "0"); }
    catch { /* 禁用本地存储时仍允许在当前页面切换。 */ }
}

export function createAssistantVoice(browser, onChange, onError) {
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    const speech = browser.speechSynthesis;
    let session = null;
    let utterance;
    let playing = "";

    function notify() {
        onChange({ listening: Boolean(session?.listening), playing });
    }
    function stopReading() {
        if (!utterance) return;
        utterance = null;
        playing = "";
        speech.cancel();
        notify();
    }
    function cancelInput() {
        if (!session) return;
        const previous = session;
        session = null;
        clearTimeout(previous.timer);
        try { previous.active?.abort(); } catch { /* 浏览器可能已主动关闭。 */ }
        notify();
    }
    function finishInput() {
        const current = session;
        if (!current?.listening) return;
        // 先响应按钮。浏览器 stop 后仍可能送达尾句的最终版本，短暂等待它修正临时文本。
        current.listening = false;
        clearTimeout(current.timer);
        notify();
        if (!current.active) { session = null; return; }
        current.timer = setTimeout(() => { if (session === current) cancelInput(); }, 1500);
        try { current.active.stop(); } catch { cancelInput(); }
    }
    function beginSegment(current) {
        if (session !== current || !current.listening) return;
        const active = new Recognition();
        current.active = active;
        active.lang = current.language;
        active.interimResults = true;
        active.continuous = !current.autoStop;
        let segment = "";
        const isCurrent = () => session === current && current.active === active;
        active.onresult = event => {
            if (!isCurrent()) return;
            // results 包含本次识别的全部已确定句和可替换尾句，不能逐次追加临时结果。
            const results = Array.from(event.results);
            if (!current.listening && !results.some(result => result.isFinal)) return;
            segment = results.map(result => result[0]?.transcript || "").join("");
            current.update(current.completed + segment);
            if (current.autoStop && results.length && results.every(result => result.isFinal)) finishInput();
        };
        active.onend = () => {
            if (!isCurrent()) return;
            clearTimeout(current.timer);
            current.active = null;
            if (!current.listening || current.autoStop) {
                session = null;
                notify();
                return;
            }
            // 浏览器会在静音或单段时长达到阈值时结束，手动模式下继续原输入。
            current.completed += segment;
            current.timer = setTimeout(() => beginSegment(current), segment ? 120 : 800);
        };
        active.onerror = event => {
            if (!isCurrent()) return;
            if (!current.listening || event.error === "no-speech") { active.onend(); return; }
            cancelInput();
            onError(["not-allowed", "service-not-allowed"].includes(event.error)
                ? "请允许浏览器使用麦克风。" : "语音识别失败，请检查麦克风和语音服务后再试。");
        };
        try { active.start(); }
        catch {
            cancelInput();
            onError("无法启动语音识别，请检查浏览器权限。");
        }
    }
    function toggleInput(update, language = "zh-CN", autoStop = false) {
        if (session?.listening) { finishInput(); return; }
        if (!Recognition || browser.isSecureContext === false) {
            onError("请使用支持语音识别的浏览器，通过 HTTPS 或本机地址打开助手。");
            return;
        }
        cancelInput();
        stopReading();
        session = { update, language, autoStop, completed: "", listening: true };
        beginSegment(session);
        notify();
    }
    function setAutoStop(enabled) {
        if (session?.listening) session.autoStop = enabled;
    }
    function read(id, content, language) {
        const previous = playing;
        stopReading();
        if (id === previous) return;
        if (!speech || !browser.SpeechSynthesisUtterance) return onError("当前浏览器不支持语音播放。");
        cancelInput();
        const text = String(content || "").replace(/```[\s\S]*?```/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*#`]/g, "").trim();
        if (!text) return;
        // 长回复分句逐段播放，避免浏览器截断后一直处于播放状态。
        const parts = text.match(/[^。！？\n]{1,160}[。！？]?|[。！？]/gu) || [];
        playing = id;
        const next = () => {
            if (!parts.length) {
                playing = "";
                utterance = null;
                notify();
                return;
            }
            const current = new browser.SpeechSynthesisUtterance(parts.shift());
            utterance = current;
            current.lang = language || "zh-CN";
            current.onend = () => { if (utterance === current) next(); };
            current.onerror = () => {
                if (utterance !== current) return;
                stopReading();
                onError("语音播放失败，请检查系统语音设置。");
            };
            speech.speak(current);
        };
        next();
        notify();
    }
    return { toggleInput, setAutoStop, read, stop() { cancelInput(); stopReading(); } };
}
