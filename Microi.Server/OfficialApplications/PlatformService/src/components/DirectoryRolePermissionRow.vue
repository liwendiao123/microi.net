<template>
    <div class="directory-permission-tree">
        <div class="directory-permission-row">
            <button v-if="children.length" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
                {{ expanded ? '收起' : '展开' }}
            </button>
            <label>
                <input type="checkbox" :checked="row._Check" @change="$emit('name-change', $event.target.checked, row)" />
                {{ row.Name }}
            </label>
            <div class="directory-permission-actions">
                <label v-for="permission in permissions" :key="permission.Id">
                    <input type="checkbox" :checked="row.Permission?.includes(permission.Id)"
                        @change="$emit('permission-change', $event.target.checked, row, permission.Id)" />
                    {{ permission.Name }}
                </label>
            </div>
        </div>
        <div v-if="expanded" class="directory-permission-children">
            <DirectoryRolePermissionRow v-for="child in children" :key="child.Id" :row="child"
                :permission-labels="permissionLabels"
                @name-change="(...values) => $emit('name-change', ...values)"
                @permission-change="(...values) => $emit('permission-change', ...values)" />
        </div>
    </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { directoryRoleButtonGroups } from '../enterprise-directory.js'

const props = defineProps({ row: { type: Object, required: true }, permissionLabels: { type: Object, required: true } })
defineEmits(['name-change', 'permission-change'])
const expanded = ref(false)
const children = computed(() => props.row._Child || [])
const permissions = computed(() => {
    const standard = Object.entries(props.permissionLabels).map(([Id, Name]) => ({ Id, Name }))
    const custom = directoryRoleButtonGroups.flatMap(group => props.row[group] || []).filter(button => button.Id)
    return [...new Map([...standard, ...custom].map(permission => [permission.Id, permission])).values()]
})
</script>

<style scoped>
.directory-permission-row, .directory-permission-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.directory-permission-row { padding: 7px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.directory-permission-row label { display: inline-flex; align-items: center; gap: 5px; }
.directory-permission-row button { color: var(--el-color-primary); background: none; border: 0; cursor: pointer; }
.directory-permission-children { padding-inline-start: 14px; }
</style>
