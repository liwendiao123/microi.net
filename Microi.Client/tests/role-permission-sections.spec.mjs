import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse, compileTemplate } from "@vue/compiler-sfc";
import { mergeRolePermissionBranches, readRolePermissionBranch } from "../src/views/system/utils/sysrole-permission-draft.js";
import { ensureRoleMenuPathReadable, setRoleMenuChecked } from "../src/views/system/utils/sysrole-menu-permission.js";

const source = readFileSync(process.env.MICROI_ROLE_FIELD_SOURCE || new URL("../src/views/system/components/sysrole-permission-field.vue", import.meta.url), "utf8");
const descriptor = parse(source).descriptor;
const script = descriptor.script.content.replace(/^import .*;\s*$/gm, "").replace("export default", "return");
const component = new Function("computed", "useDiyStore", "SysroleMenuPermissionRow", "SysroleTablePermission", "MciMcpRolePermissions", "ensureRoleMenuPathReadable", "setRoleMenuChecked", "mergeRolePermissionBranches", "readRolePermissionBranch", script)(null, null, {}, {}, {}, ensureRoleMenuPathReadable, setRoleMenuChecked, mergeRolePermissionBranches, readRolePermissionBranch);
function instance(form, section = "", readonly = false) {
    const events=[];
    const vm = { ...component.data(), FormData:form, currentUser:{Level:9999}, field:{Name:section && section!=="Menu" ? `${section}PermissionHost` : "RolePermissionDetails", Config:{ParamData:{PermissionSection:section}}}, FieldReadonly:readonly, FormMode:"Edit", ReadonlyFields:[], $refs:{}, $emit:(...args)=>events.push(args), events };
    for(const [name, fn] of Object.entries(component.methods))vm[name]=fn.bind(vm);
    for(const [name, get] of Object.entries(component.computed))Object.defineProperty(vm,name,{get:()=>get.call(vm)});
    vm.loadedRoleId=String(form.Id||"");
    vm.DiyApi={GetRolePermissionTree:()=>"/menus"};
    vm.DiyCommon={ForConvertSysMenu(){},Tips(){},PostAsync:async()=>({Code:1,Data:[]}),FormEngine:{GetTableData:async()=>({Code:1,Data:[]})}};
    return vm;
}
const snapshot=form=>JSON.parse(form.RolePermissionDetails);

test("global role Tabs render only their own section; missing metadata keeps legacy Tabs",()=>{
    assert.deepEqual(compileTemplate({source:descriptor.template.content,filename:"role.vue",id:"role"}).errors,[]);
    for(const section of ["Menu","Mcp","Table"]){const vm=instance({Id:"r"},section);assert.equal(vm.permissionSection,section);assert.deepEqual(["Menu","Mcp","Table"].filter(x=>vm.ownsSection(x)),[section]);}
    const legacy=instance({Id:"r"});assert.deepEqual(["Menu","Mcp","Table"].filter(x=>legacy.ownsSection(x)),["Menu","Mcp","Table"]);
});

test("Menu flush cannot overwrite a separately edited Table or MCP draft",async()=>{
    const form={Id:"r",RolePermissionDetails:JSON.stringify({Menu:[],Table:[{Id:"old",Permission:["Read"]}],Mcp:{Policy:{Enabled:false},Version:"v1"}})};
    const menu=instance(form,"Menu"),table=instance(form,"Table"),mcp=instance(form,"Mcp");
    menu.tableLimits=[{Id:"old",Permission:["Read"]}];
    table.handleTableLimitsChange([{Id:"new",Permission:["Read","Edit"]}]);
    mcp.handleMcpChange({Policy:{Enabled:true},Version:"v1"},true,"r");
    menu.menus=[{Id:"menu-a",_Check:true,Permission:["Read"]}];
    await menu.flushPendingSync();await table.flushPendingSync();await mcp.flushPendingSync();
    assert.equal(snapshot(form).Table[0].Id,"new");assert.equal(snapshot(form).Mcp.Policy.Enabled,true);assert.equal(snapshot(form).Menu[0].Id,"menu-a");
    assert.ok(table.events.some(([name,field])=>name==="ParentFormSet"&&field==="RolePermissionDetails"));
    assert.equal(table.events.some(([name])=>name==="update:modelValue"),false,"layout-only host never stores a second payload");
});

test("lazy remount restores shared branches and initial server reads cannot replace edited peers",async()=>{
    const form={Id:"r"};mergeRolePermissionBranches(form,"r",{Menu:[],Table:[],Mcp:{Policy:{Enabled:true},Version:"v2"}});
    const first=instance(form,"Table");first.handleTableLimitsChange([{Id:"draft",Permission:["Read","Edit"]}]);
    const remount=instance(form,"Table");await remount.loadPermissions();
    assert.equal(remount.tableLimits[0].Id,"draft");
    const mcp=instance(form,"Mcp");mcp.handleMcpChange({Policy:{Enabled:false},Version:"db-old"},false,"r");
    assert.equal(snapshot(form).Mcp.Policy.Enabled,true);assert.equal(mcp.mcpDraft.Version,"v2");
});

test("read-only sections and late callbacks do not edit permissions",()=>{
    const form={Id:"b",RolePermissionDetails:JSON.stringify({Menu:[],Table:[],Mcp:{Policy:{Enabled:false}}})},vm=instance(form,"Mcp",true),before=form.RolePermissionDetails;
    vm.handleMcpChange({Policy:{Enabled:true}},true,"b");vm.handleMcpChange({Policy:{Enabled:true}},false,"a");
    assert.equal(form.RolePermissionDetails,before);assert.equal(vm.events.length,0);
    assert.equal(mergeRolePermissionBranches(form,"a",{Table:[{Id:"wrong-role"}]}),null);
});

test("switching role while two loads overlap retains each load promise and the final role only",async()=>{
    const form={Id:"a"},vm=instance(form,"Menu"),resolvers=[];
    vm.DiyCommon.PostAsync=async()=>({Code:1,Data:[{Id:`menu-${form.Id}`} ]});
    vm.DiyCommon.FormEngine.GetTableData=()=>new Promise(resolve=>resolvers.push(resolve));
    const first=vm.loadPermissions();form.Id="b";const second=vm.loadPermissions();let secondDone=false;vm.loadPromise.then(()=>{secondDone=true;});
    resolvers[0]({Code:1,Data:[{FkId:"menu-a",Type:"Menu",Permission:'["Read"]'}]});await first;await Promise.resolve();assert.equal(secondDone,false);
    resolvers[1]({Code:1,Data:[{FkId:"menu-b",Type:"Menu",Permission:'["Read"]'}]});await second;assert.equal(vm.loadedRoleId,"b");assert.equal(snapshot(form).Menu[0].Id,"menu-b");
});

test("separate form objects, role changes and external restores do not reuse another draft",()=>{
    const a={Id:"same"},b={Id:"same"};mergeRolePermissionBranches(a,"same",{Table:[{Id:"a"}]});assert.equal(readRolePermissionBranch(b,"Table"),undefined);
    a.Id="next";a.RolePermissionDetails="";assert.equal(readRolePermissionBranch(a,"Table"),undefined);
    a.RolePermissionDetails=JSON.stringify({Table:[{Id:"restored"}]});assert.equal(readRolePermissionBranch(a,"Table")[0].Id,"restored");
});
