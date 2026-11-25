-- MICROI_DATA_PERMISSION_CONFIG:{"superAdminAll":false,"scopeMode":"custom"}
(
  $CurrentUser.Level$ >= 9999
  OR (
    A.TenantId = '$CurrentUser.TenantId$'
    AND '$CurrentUser.TenantId$' <> ''
    AND (
      A.RecipientId = '$CurrentUser.Id$'
      OR EXISTS (
        SELECT 1
        FROM sys_role supervisor
        WHERE supervisor.Id = '1c4283aa-68c4-4680-a066-f931f593435e'
          AND supervisor.Id IN ($CurrentUser.RoleIds$)
          AND IFNULL(supervisor.IsDeleted, 0) = 0
      )
      OR EXISTS (
        SELECT 1
        FROM Diy_KehuSB device
        INNER JOIN Diy_Dingdan orders ON orders.Id = device.DingdanID
          AND orders.TenantId = device.TenantId
          AND orders.KehuID = device.KehuID
          AND IFNULL(orders.IsDeleted, 0) = 0
        LEFT JOIN Diy_Kehu customer ON customer.Id = orders.KehuID
          AND customer.TenantId = orders.TenantId
          AND IFNULL(customer.IsDeleted, 0) = 0
        WHERE device.Id = A.ParentId
          AND device.TenantId = A.TenantId
          AND IFNULL(device.IsDeleted, 0) = 0
          AND COALESCE(NULLIF(TRIM(orders.ZhaunshuKFID), ''), NULLIF(TRIM(customer.ZhuanshuKFID), '')) = '$CurrentUser.Id$'
      )
    )
  )
)
