<template>
  <section class="identity" aria-label="人员与邀请登记">
    <header><div><h2>人员与邀请</h2><p>先登记准入范围，再录入经授权的人脸。模板仅保存在当前租户的受保护字段中。</p></div><button @click="load">刷新</button></header>
    <p v-if="error" role="alert">{{error}}</p><p v-if="message" role="status">{{message}}</p>
    <div class="identity-grid">
      <form @submit.prevent="save">
        <label>人员编号<input v-model="form.PersonNo" required maxlength="80" /></label><label>姓名<input v-model="form.Name" required maxlength="100" /></label>
        <label>准入类型<select v-model="form.Kind"><option value="Employee">员工</option><option value="Invitation">受邀访客</option></select></label>
        <label>准入开始<input v-model="form.ValidFrom" type="datetime-local" required /></label><label>准入结束<input v-model="form.ValidUntil" type="datetime-local" required /></label>
        <label class="consent"><input v-model="form.Enabled" type="checkbox" />准入启用</label>
        <fieldset><legend>可进入区域（员工不选表示全部区域）</legend><label v-for="zone in zones" :key="zone.id"><input v-model="form.ZoneIds" type="checkbox" :value="zone.id" />{{zone.name}}</label></fieldset>
        <div><button type="submit" :disabled="busy">{{form.Id?'保存修改':'新增登记'}}</button><button type="button" @click="reset">新增下一人</button></div>
      </form>
      <div class="people"><article v-for="person in people" :key="person.Id"><div><strong>{{person.Name}}</strong><small>{{person.PersonNo}} · {{person.Kind==='Employee'?'员工':'受邀访客'}}</small><small>{{person.FaceModel?'已有受保护人脸模板':'尚未录入人脸'}}</small></div><button @click="edit(person)">编辑</button><button @click="selected=person.Id;faceInput?.click()">录入人脸</button><button @click="clearFace(person.Id)" :disabled="!person.FaceModel">删除模板</button></article><p v-if="!people.length">尚未登记人员。</p></div>
    </div>
    <label class="consent"><input v-model="consent" type="checkbox" />本次录入已取得本人或合法授权，已告知用途、留存与删除方式。</label>
    <input ref="faceInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="enroll" />
    <small>宽景、侧脸、遮挡和低清画面可能无法匹配，应使用入口近景镜头；此结果供复核，不直接驱动门禁或人员处罚。</small>
  </section>
</template>
<script setup lang="ts">
import {onMounted,reactive,ref} from 'vue'
import {edgeRequest,monitorAction} from '../monitor-api'
import {facePhotoToBase64 as fileToBase64} from '../vision-api'
const props=defineProps<{edge:string;zones:Array<{id:string;name:string}>}>()
const people=ref<any[]>([]),error=ref(''),message=ref(''),busy=ref(false),consent=ref(false),selected=ref(''),faceInput=ref<HTMLInputElement|null>(null)
const local=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
const form=reactive({Id:'',PersonNo:'',Name:'',Kind:'Employee',ValidFrom:local(new Date()),ValidUntil:local(new Date(Date.now()+365*86400000)),ZoneIds:[] as string[],Enabled:true})
function reset(){Object.assign(form,{Id:'',PersonNo:'',Name:'',Kind:'Employee',ZoneIds:[],Enabled:true});consent.value=false}
function edit(p:any){Object.assign(form,{...p,ValidFrom:p.ValidFrom?local(new Date(p.ValidFrom)):'',ValidUntil:p.ValidUntil?local(new Date(p.ValidUntil)):'',ZoneIds:JSON.parse(p.ZoneIds||'[]'),Enabled:Number(p.Enabled)===1})}
async function load(){try{people.value=(await monitorAction('People')).People;error.value=''}catch(e){error.value=(e as Error).message}}
async function save(){busy.value=true;error.value='';try{if(form.Kind==='Invitation'&&!form.ZoneIds.length)throw Error('访客邀请必须选择允许进入的区域');const r=await monitorAction('SavePerson',{Person:{...form,ValidFrom:new Date(form.ValidFrom).toISOString(),ValidUntil:new Date(form.ValidUntil).toISOString()}});people.value=r.People;message.value='准入登记已保存。';reset()}catch(e){error.value=(e as Error).message}finally{busy.value=false}}
async function clearFace(id:string){try{await monitorAction('ClearFace',{Id:id});message.value='人脸模板已删除。';await load()}catch(e){error.value=(e as Error).message}}
async function enroll(event:Event){const file=(event.target as HTMLInputElement).files?.[0];if(!file)return;busy.value=true;try{if(!consent.value)throw Error('请先勾选本次人脸录入授权确认');if(file.size>8*1024*1024)throw Error('人脸图片最多8MB');await edgeRequest(props.edge,'/faces/enroll',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({personId:selected.value,image:await fileToBase64(file),consent:true})});message.value='人脸模板已受保护保存；原图未留存。';consent.value=false;await load()}catch(e){error.value=(e as Error).message}finally{busy.value=false;(event.target as HTMLInputElement).value=''}}
onMounted(load)
</script>
<style scoped>
.identity{background:var(--vision-soft);color:var(--vision-ink);border:1px solid var(--vision-line);border-radius:10px;padding:12px;max-height:420px;overflow:auto}.identity header{display:flex;justify-content:space-between;align-items:start}.identity h2{font-size:16px;margin:0}.identity p,.identity small{font-size:12px;color:var(--vision-muted);line-height:1.5}.identity-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.identity form{display:grid;grid-template-columns:1fr 1fr;gap:8px}.identity label{font-size:12px;display:flex;flex-direction:column;gap:4px}.identity input,.identity select,.identity button{font:inherit;background:var(--vision-surface);color:var(--vision-ink);border:1px solid var(--vision-line);border-radius:6px;padding:7px;min-width:0}.identity fieldset{grid-column:1/-1;border:1px solid var(--vision-line);font-size:12px}.identity fieldset label,.identity .consent{flex-direction:row;align-items:center}.people article{display:flex;align-items:center;gap:6px;border-bottom:1px solid var(--vision-line);padding:8px 0}.people article>div{display:flex;flex-direction:column;flex:1}.people button{font-size:11px}.identity .consent{margin:10px 0}.identity button{cursor:pointer}.identity button:disabled{opacity:.5}.identity [role=alert]{color:#b32c2c}@media(max-width:800px){.identity-grid{grid-template-columns:1fr}.identity form{grid-template-columns:1fr}.identity{max-height:55vh}}
@media(pointer:coarse),(max-width:800px){.identity button,.identity input:not([type=checkbox]),.identity select{min-height:44px;box-sizing:border-box}.identity input,.identity select{font-size:16px}.identity .consent{min-height:44px}.identity input[type=checkbox]{width:22px;height:22px;flex:none}.people article{flex-wrap:wrap}.people article>div{min-width:120px}.identity header{flex-wrap:wrap;gap:8px}}
</style>
