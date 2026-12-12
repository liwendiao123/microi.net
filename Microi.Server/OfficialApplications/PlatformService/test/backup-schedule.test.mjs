import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backupJobName, backupScheduleState, missingTenantKeys } from '../src/backupSchedule.mjs'

const settings = { Enabled:true, BackupAllEligible:false, TenantOsClients:['site'], ScheduleType:'Daily', Hour:4, Minute:0 }
const job = { Status:'正常', CronExpression:'0 0 4 * * ?', Settings:settings }
const catalog = [{ OsClient:'SITE', Name:'工厂' }]
const trigger = { JobName:backupJobName, NextTime:'2026-12-14 04:00:00', Status:'正常', CronExpression:job.CronExpression }
const result = { Code:1, Data:[trigger], DataAppend:{Scheduler:{IsStarted:true}} }
const state = (response, saved = job) => backupScheduleState(saved, catalog, response)

test('normal metadata alone cannot prove a scheduled backup exists', () => {
  assert.match(state({ Code:1,Data:[] }).title, /未注册/)
  assert.equal(state({ Code:1,Data:[{...trigger,JobName:'other'}] }).warning, true)
  assert.match(state(null).title, /无法核实/)
  assert.match(state({Code:0,Data:[]}).title, /无法核实/)
  assert.equal(state(result).warning, false)
  assert.match(state(result).detail, /2026-12-14 04:00:00/)
})

test('paused jobs, disabled schedulers and missing fire times do not claim readiness', () => {
  assert.match(state(result, {...job, Status:'暂停'}).title, /停用/)
  assert.equal(state({...result,DataAppend:{Acquisition:{LastSelectionDisabled:true}}}).warning,true)
  assert.equal(state({...result,DataAppend:{Scheduler:{IsStarted:false}}}).warning,true)
  assert.equal(state({...result,Data:[{...trigger,NextTime:''}]}).warning,true)
  assert.equal(state({...result,DataAppend:{StoreTriggers:[{TRIGGER_STATE:'PAUSED'}]}}).warning,true)
})

test('a template tenant cannot implicitly select all tenants or claim a valid schedule', () => {
  const invalid = {...settings,TenantOsClients:['missing','site']}
  assert.deepEqual(missingTenantKeys(invalid,catalog),['missing'])
  assert.deepEqual(missingTenantKeys({...invalid,BackupAllEligible:true},catalog),[])
  assert.match(state(result,{...job, Settings:invalid}).title, /租户/)
  assert.equal(state(result,{...job, Settings:{...settings,TenantOsClients:[]}}).warning,true)
  assert.deepEqual(invalid.TenantOsClients,['missing','site'])
})

test('daily schedules flag an eight-hour shift using actual Beijing fire time', () => {
  const shifted = {...trigger,NextTime:'2026-12-14 12:00:00'}
  assert.match(state({...result,Data:[shifted]}).title, /时间/)
  assert.equal(state({...result,Data:[{...trigger,CronExpression:'0 0 2 * * ?'}]}).warning,true)
})
