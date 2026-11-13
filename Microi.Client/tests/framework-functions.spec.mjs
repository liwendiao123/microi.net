import test from 'node:test';
import assert from 'node:assert/strict';
import {FRAMEWORK_FUNCTIONS,normalizeHiddenFrameworkFunctions,isFrameworkStatusHidden} from '../src/utils/framework-functions.mjs';
test('两个状态隐藏值独立加入既有枚举，JSON/对象/逗号和值大小写沿用统一归一',()=>{
 assert(FRAMEWORK_FUNCTIONS.includes('FrameworkStatusTop'));assert(FRAMEWORK_FUNCTIONS.includes('FrameworkStatusSidebar'));
 assert.deepEqual(normalizeHiddenFrameworkFunctions('["frameworkstatustop","Theme","Unknown","FrameworkStatusTop"]'),['FrameworkStatusTop','Theme']);
 assert.deepEqual(normalizeHiddenFrameworkFunctions([{Key:'FrameworkStatusSidebar'},{Value:'AI'}]),['FrameworkStatusSidebar','AI']);
 assert(isFrameworkStatusHidden({HideFrameworkFunctions:'Theme,FrameworkStatusSidebar'},'sidebar'));
 assert(!isFrameworkStatusHidden({HideFrameworkFunctions:'Theme,FrameworkStatusSidebar'},'top'));
 assert(!isFrameworkStatusHidden({},'sidebar'));
});
