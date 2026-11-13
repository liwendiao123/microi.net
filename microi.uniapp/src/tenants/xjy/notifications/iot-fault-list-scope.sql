-- MICROI_DATA_PERMISSION_CONFIG:{"superAdminAll":false,"scopeMode":"custom"}
(
  $CurrentUser.Level$ >= 9999
  OR (
    A.TenantId = '$CurrentUser.TenantId$'
    AND '$CurrentUser.TenantId$' <> ''
    AND (
      A.RecipientId = '$CurrentUser.Id$'
      OR A.SupportUserId = '$CurrentUser.Id$'
      OR $CurrentUser.Level$ >= 9998
      OR 'b88f4300-839a-49ef-bbfc-97edf8366579' IN ($CurrentUser.RoleIds$)
      OR '1c4283aa-68c4-4680-a066-f931f593435e' IN ($CurrentUser.RoleIds$)
      OR 'e757d4f5-e204-4039-9624-960bc3c60cbf' IN ($CurrentUser.RoleIds$)
      OR 'db047458-c721-40f7-8191-bf46ee090d6e' IN ($CurrentUser.RoleIds$)
      OR '18b082ac-b146-4175-a64c-3ada653bcbea' IN ($CurrentUser.RoleIds$)
      OR '01KKXHE2XYV2AP8DH2VNYV7B01' IN ($CurrentUser.RoleIds$)
      /* 指派权限只扩大本商家的可见范围，不能绕过商家隔离。 */
      OR EXISTS (
        SELECT 1
        FROM sys_rolelimit fl
        INNER JOIN sys_role fr ON fr.Id = fl.RoleId
        WHERE fl.FkId = '01M6D9BGBVYEA0BF6EBJ9W1GTS'
          AND fl.Type = 'Menu'
          AND IFNULL(fl.IsDeleted, 0) = 0
          AND IFNULL(fr.IsDeleted, 0) = 0
          AND fr.Id IN ($CurrentUser.RoleIds$)
          AND (
            JSON_CONTAINS(IF(JSON_VALID(fl.Permission), fl.Permission, '[]'), JSON_QUOTE('iotfault-assign'))
            OR JSON_CONTAINS(IF(JSON_VALID(fl.Permission), fl.Permission, '[]'), JSON_QUOTE('指派接单'))
          )
      )
    )
  )
)