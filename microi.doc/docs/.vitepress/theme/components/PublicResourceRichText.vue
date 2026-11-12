<template><div ref="root" v-html="html"/></template>
<script setup>
import{nextTick,onBeforeUnmount,onMounted,ref,watch}from'vue'
import{bindPublicRichTextImages}from'../utils/public-resource-images.js'
// 只接收AppDetail已经清洗的HTML；图片src尚未赋值，因此不会先主CDN后NAS双下载。
const props=defineProps({html:{type:String,default:''},runtime:{type:Object,required:true}}),root=ref(null)
let alive=true,revision=0,cleanup=()=>{}
async function bind(){const ticket=++revision;cleanup();await nextTick();if(alive&&ticket===revision&&root.value)cleanup=bindPublicRichTextImages(root.value,props.runtime)}
watch(()=>[props.html,props.runtime],bind,{deep:true})
onMounted(bind)
onBeforeUnmount(()=>{alive=false;++revision;cleanup()})
</script>
