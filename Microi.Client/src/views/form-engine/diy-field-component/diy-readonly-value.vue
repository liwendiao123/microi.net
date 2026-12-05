<template>
    <div
        class="diy-readonly-value"
        :class="{ 'is-empty': !value || value === '—' }"
        :data-component="field.Component || ''"
        data-testid="diy-readonly-value"
        :title="isCode ? undefined : value"
    >
        <a v-if="link" :href="link" :target="field.Component === 'Url' ? '_blank' : undefined" rel="noopener noreferrer">{{ value }}</a>
        <pre v-else-if="isCode && value !== '—'" class="diy-form-readonly-code">{{ value }}</pre>
        <span v-else>{{ value }}</span>
    </div>
</template>

<script>
export default {
    name: "DiyReadonlyValue",
    props: {
        value: { type: String, default: "—" },
        field: { type: Object, default: () => ({}) }
    },
    computed: {
        isCode() {
            return this.field.Component === "CodeEditor";
        },
        link() {
            if (!this.value || this.value === "—") return "";
            if (this.field.Component === "Phone") return `tel:${this.value}`;
            if (this.field.Component === "Email") return `mailto:${this.value}`;
            if (this.field.Component === "Url" && /^(https?:)?\/\//i.test(this.value)) return this.value;
            return "";
        }
    }
};
</script>

<style scoped>
.diy-readonly-value {
    display: flex;
    width: 100%;
    min-width: 0;
    min-height: 34px;
    align-items: center;
    box-sizing: border-box;
    padding: 3px 2px;
    overflow: hidden;
    color: var(--el-text-color-primary, #172033);
    font-size: 14px;
    font-weight: 550;
    line-height: 1.65;
    overflow-wrap: anywhere;
    white-space: normal;
}

.diy-readonly-value.is-empty { color: color-mix(in srgb, var(--el-text-color-placeholder, #a8abb2) 50%, transparent); font-weight: 450; }
.diy-readonly-value a { color: var(--el-color-primary, #3478f6); text-decoration: none; }
.diy-readonly-value a:hover { text-decoration: underline; }
.diy-readonly-value[data-component="Textarea"] { white-space: pre-wrap; }
.diy-form-readonly-code {
    width: 100%;
    max-height: 24rem;
    margin: 0;
    padding: 8px;
    overflow: auto;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--mci-shape-panel, 6px);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-primary);
    font: 400 .9em/1.55 var(--mci-font-mono, monospace);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
@media print {
    .diy-form-readonly-code { max-height: none; overflow: visible; }
}
</style>
