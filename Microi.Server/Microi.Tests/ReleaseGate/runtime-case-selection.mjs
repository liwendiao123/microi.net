// Test-process scope only. Production APIs never read this variable.
export const runtimeScopeVariable='MICROI_TEST_RELEASE_SCOPE';
export const regularPcScope='RegularPcOnly';
export const mysqlRuntimeKeys=Object.freeze(['MICROI_GATE_TEST_MYSQL_NATIVE_CONFIG','MICROI_GATE_TEST_MYSQL_NATIVE_PYTHON','MICROI_GATE_TEST_MYSQL_CONTAINER','MICROI_GATE_TEST_MYSQL_AUTO']);
export const mysqlRuntimeCase=Object.freeze({id:'application-stream-physical-contract.mysql',file:'Microi.Server/OfficialApplications/Resource/application-stream-physical-contract.test.mjs',name:'isolated MySQL: empty install, old missing ledger, reinstallation and index/data conflicts'});
export function captureNodeRuntimeScope(environment={},regularPlatform=false){
 if(!regularPlatform||environment[runtimeScopeVariable]!==regularPcScope)return undefined;
 return {product:regularPcScope,mysqlConfiguredKeys:mysqlRuntimeKeys.filter(key=>environment[key]!==undefined)};
}
export function validateNodeRuntimeScope(scope){
 if(scope===undefined)return;
 if(!scope||Object.keys(scope).sort().join(',')!=='mysqlConfiguredKeys,product'||scope.product!==regularPcScope||!Array.isArray(scope.mysqlConfiguredKeys)
   ||scope.mysqlConfiguredKeys.some(key=>!mysqlRuntimeKeys.includes(key))
   ||JSON.stringify(scope.mysqlConfiguredKeys)!==JSON.stringify(mysqlRuntimeKeys.filter(key=>scope.mysqlConfiguredKeys.includes(key))))throw Error('Invalid frozen Node runtime scope');
}
export function nodeRuntimeScopeEnvironment(scope){
 validateNodeRuntimeScope(scope);
 if(!scope)return {};
 return {[runtimeScopeVariable]:regularPcScope,...Object.fromEntries(scope.mysqlConfiguredKeys.map(key=>[key,'<explicitly-selected>']))};
}
export function mysqlRuntimeCaseSelected(environment={},regularPlatform=false){
 const scope=captureNodeRuntimeScope(environment,regularPlatform);
 return !scope||scope.mysqlConfiguredKeys.length!==0;
}
