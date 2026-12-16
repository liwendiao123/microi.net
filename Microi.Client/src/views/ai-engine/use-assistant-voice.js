import { onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { createAssistantVoice, readAutoStop, saveAutoStop } from "./assistant-voice.js";
import { assistantFeatureVisible } from "../../utils/framework-functions.mjs";

export function useAssistantVoice(store, input, limit, sending) {
    const state = ref({ listening: false, playing: "" });
    const visible = key => assistantFeatureVisible(store.SysConfig, key);
    const voice = createAssistantVoice(window, value => { state.value = value; }, message => ElMessage.warning(message));
    const autoStop = ref(readAutoStop(window));
    watch(autoStop, enabled => {
        saveAutoStop(window, enabled);
        voice.setAutoStop(enabled);
    }, { flush: "sync" });
    const language = () => document.documentElement.lang || "zh-CN";
    function dictate() {
        let previous = "";
        voice.toggleInput(text => {
            if (sending.value) return;
            // 允许在转写前面编辑原文。用户改写了识别段时优先保留键盘输入。
            if (!input.value.endsWith(previous)) { voice.stop(); return; }
            const base = input.value.slice(0, input.value.length - previous.length);
            const combined = base + text;
            input.value = combined.slice(0, limit);
            previous = input.value.slice(base.length);
            if (combined.length > limit) {
                voice.stop();
                ElMessage.warning(`已达到 ${limit} 字输入上限，请检查转写内容。`);
            }
        }, language(), autoStop.value);
    }
    watch([sending, () => store.GetCurrentUser?.Id, () => store.OsClient, () => visible("VoiceInput"), () => visible("ReadAloud")], voice.stop);
    onDeactivated(voice.stop);
    onBeforeUnmount(voice.stop);
    return { voiceState: state, autoStop, dictate, readAnswer: (id, text) => voice.read(id, text, language()), stopVoice: voice.stop, visible };
}
