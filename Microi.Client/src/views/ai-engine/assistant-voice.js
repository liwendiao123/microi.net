// 每个助手实例只维护自己的识别会话。停止或切换页面后忽略迟到的转写事件。
export function createAssistantVoice(browser, onChange, onError) {
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    const speech = browser.speechSynthesis;
    let recognition;
    let utterance;
    let playing = "";

    function notify() {
        onChange({ listening: Boolean(recognition), playing });
    }
    function stopReading() {
        if (!utterance) return;
        utterance = null;
        playing = "";
        speech.cancel();
        notify();
    }
    function cancelInput() {
        if (!recognition) return;
        const active = recognition;
        recognition = null;
        active.abort();
        notify();
    }
    function toggleInput(append, language) {
        if (recognition) {
            recognition.stop();
            return;
        }
        if (!Recognition || browser.isSecureContext === false) {
            onError("请使用支持语音识别的浏览器，通过 HTTPS 或本机地址打开助手。");
            return;
        }
        stopReading();
        const active = new Recognition();
        recognition = active;
        active.lang = language || "zh-CN";
        active.interimResults = false;
        active.continuous = false;
        active.onresult = event => {
            if (recognition !== active) return;
            for (let i = event.resultIndex; i < event.results.length; i++) {
                if (event.results[i].isFinal) append(event.results[i][0].transcript);
            }
        };
        active.onend = () => {
            if (recognition !== active) return;
            recognition = null;
            notify();
        };
        active.onerror = event => {
            if (recognition !== active) return;
            active.onend();
            onError(event.error === "not-allowed" ? "请允许浏览器使用麦克风。" : "语音识别失败，请检查麦克风和语音服务后再试。");
        };
        try {
            active.start();
            notify();
        } catch {
            active.onend();
            onError("无法启动语音识别，请检查浏览器权限。");
        }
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
    return { toggleInput, read, stop() { cancelInput(); stopReading(); } };
}
