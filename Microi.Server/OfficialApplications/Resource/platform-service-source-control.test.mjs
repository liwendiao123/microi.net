import test from 'node:test';import assert from 'node:assert/strict';
import {isPlatformServiceSourceControlFile} from './platform-service-source-control.mjs';
test('standard publisher state and chunk artifacts do not alter application source identity',()=>{
 for(const name of ['.microi-micro-app-sync.json','.microi-build-evidence.json','.DS_Store','Thumbs.db','.sync-seg-001','sync-source-files.json'])assert.equal(isPlatformServiceSourceControlFile(name),true,name);
});
test('real application code and provenance remain part of the source manifest',()=>{
 for(const name of ['.gitignore','package.json','PersonalSettings.vue','personal-settings-avatar.js','SOURCE-PROVENANCE.json','microi.routes.json'])assert.equal(isPlatformServiceSourceControlFile(name),false,name);
});
