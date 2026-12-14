import { onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { createAssistantVoice } from "./assistant-voice.js";
import { assistantFeatureVisible } from "../../utils/framework-functions.mjs";

export function useAssistantVoice(store, input, limit, sending) {
    const state = ref({ listening: false, playing: "" });
    const visible = key => assistantFeatureVisible(store.SysConfig, key);
    const voice = createAssistantVoice(window, value => { state.value = value; }, message => ElMessage.warning(message));
    const language = () => document.documentElement.lang || "zh-CN";
    function dictate() {
        voice.toggleInput(text => {
            if (sending.value) return;
            const combined = input.value + text;
            if (combined.length > limit) ElMessage.warning(`已达到 ${limit} 字输入上限，请检查转写内容。`);
            input.value = combined.slice(0, limit);
        }, language());
    }
    watch([sending, () => store.GetCurrentUser?.Id, () => store.OsClient, () => visible("VoiceInput"), () => visible("ReadAloud")], voice.stop);
    onDeactivated(voice.stop);
    onBeforeUnmount(voice.stop);
    return { voiceState: state, dictate, readAnswer: (id, text) => voice.read(id, text, language()), stopVoice: voice.stop, visible };
}
