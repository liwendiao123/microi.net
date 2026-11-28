import { collectModuleActions, isActionVisible } from '../../../platform/view-schema-core.mjs'
import { hasExactMenuPermission } from '../../../platform/menu-permission.js'

function buttonList(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  return Array.isArray(value) ? value : []
}

export function nativeFormActions({ menu, manifest, form = {}, user = {}, mode = 'View' } = {}) {
  if (mode !== 'View' || !menu?.Id || !form.Id) return []
  const buttons = [...buttonList(menu.FormBtns), ...buttonList(menu.MoreBtns)]
  return collectModuleActions(menu, 'Detail', manifest?.Actions || []).filter((action) => {
    // 视图中的同名动作不能绕开模块按钮授权；角色权限与服务端行能力必须同时满足。
    const owners = buttons.filter((button) => {
      let schema = button.ActionSchema
      if (typeof schema === 'string') {
        try { schema = JSON.parse(schema) } catch { return false }
      }
      return String(schema?.Key || schema?.key || button.Id || '') === action.Key
    })
    return (!owners.length || owners.some((button) => hasExactMenuPermission(menu.Id,
      [button.Id, button._RawName, button.Name].filter(Boolean), user))) && isActionVisible(action, form)
  })
}
