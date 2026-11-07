<template>
 <section class="public-monitor-entry" data-testid="public-trial">
  <WorkbenchRouter :context="context" :route="route" presentation="standalone" access-mode="public-trial" @login="emit('login')" />
 </section>
</template>
<script setup lang="ts">
import type {MicroiContext} from '../microi'
import {findRoute} from '../routes'
import WorkbenchRouter from './WorkbenchRouter.vue'
defineProps<{context:MicroiContext}>()
const emit=defineEmits<{login:[]}>()
const route=findRoute('/workbench')
</script>
<style scoped>
.public-monitor-entry{display:flex;flex:1;min-height:0;min-width:0}
</style>
