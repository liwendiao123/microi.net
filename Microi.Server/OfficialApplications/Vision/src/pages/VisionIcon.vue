<template><svg class="vision-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name] || paths.scan"/></svg></template>
<script setup lang="ts">
defineProps<{name:string}>()
const paths:Record<string,string>={
 scan:'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0',
 upload:'M12 16V3m-5 5 5-5 5 5M4 15v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
 camera:'M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1m4 6a4 4 0 1 0 8 0 4 4 0 0 0-8 0',
 switchCamera:'M4 7h4l2-3h4l2 3h4v13H4ZM8 12a4 4 0 0 1 7-1l2 1m0-3v3h-3M16 16a4 4 0 0 1-7 1l-2-1m0 3v-3h3',
 video:'M3 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1m13 4 6-3v12l-6-3',
 play:'m9 5 10 7-10 7Z',pause:'M8 5v14M16 5v14',
 settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2',
 archive:'M3 4h18v5H3ZM5 9v11h14V9M9 13h6',
 people:'M8 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6M2 20v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6m1 4a5 5 0 0 1 4 5v1',
 phone:'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m3 17h2',
 helmet:'M4 16v-3a8 8 0 0 1 16 0v3M2 16h20v4H2ZM10 5v7m4-7v7',
 clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 4v5l3 2',
 exit:'M13 4H4v16h9m-4-8h13m-4-4 4 4-4 4',
 chart:'M4 20V4m0 16h17M8 16v-4m5 4V8m5 8V5',
 expand:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
 info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 8v6m0-10v.1',
 close:'m6 6 12 12M6 18 18 6'
}
</script>
<style scoped>.vision-icon{width:18px;height:18px;flex:none;vertical-align:middle}</style>
