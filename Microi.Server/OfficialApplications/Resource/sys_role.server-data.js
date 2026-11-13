/*
 * V8 Event
 * TableKey: sys_role
 * EventType: ServerDataV8
 * Version: v1.0.1
 * Function:
 * - 读取角色时清空历史提交草稿并标记虚拟权限字段不保存；当前授权与并发版本仍由原管理接口读取和校验。
 */

// RolePermissionDetails 是当前编辑窗口的提交载体；历史物理列中的旧版本不能作为新窗口的授权基线。
V8.Form.RolePermissionDetails = '';
if (!V8.NotSaveField || typeof V8.NotSaveField.push != 'function') V8.NotSaveField = [];
if (V8.NotSaveField.indexOf('RolePermissionDetails') < 0) V8.NotSaveField.push('RolePermissionDetails');
