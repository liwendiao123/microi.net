<template><img v-if="state.url&&!state.broken" v-bind="$attrs" :src="state.url" @error="fail"/><span v-else-if="state.loading" class="app-public-image-loading" role="status">正在读取图片…</span></template>
<script setup>
import{onBeforeUnmount,reactive,watch}from'vue'
import{createPublicImageState}from'../utils/public-resource-images.js'
defineOptions({inheritAttrs:false})
const props=defineProps({value:{default:''},runtime:{type:Object,required:true}}),emit=defineEmits(['unavailable'])
const state=reactive({url:'',loading:false,broken:false})
const flow=createPublicImageState({onChange:next=>{Object.assign(state,next);if(next.broken)emit('unavailable')}})
function fail(){void flow.failure()}
watch(()=>[props.value,props.runtime],()=>{void flow.set(props.value,props.runtime)},{deep:true,immediate:true})
onBeforeUnmount(()=>flow.dispose())
</script>
