# 控件配置源码索引

由 `microi.mcp/scripts/generate-form-component-catalog.mjs` 从全部当前控件、共用配置弹窗及其本地依赖生成。修改控件后重新生成并执行 `--check`。

PC 前端静态配置目录。designerFieldType 是历史设计器默认值，不是服务器允许的建模类型。configPaths 为源码静态路径，动态键、外部 API 语义及跨端支持须查看 sourceFiles 和责任 Skill。defaultConfig 是源码字面量，不是业务推荐值，也不能整体覆盖存量字段。

共 44 类控件、62 个来源文件。决策与验收见 [表单生成质量规则](form-generation-quality.md)。先通过 MCP `microi_get_form_component_catalog` 查询目标控件，避免每次加载全量正文。

## Text（单行文本）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-input.vue`。

Config 静态路径：`Button.PreviewCanClick`、`ReadOnlyButton`、`ShowButton`、`ShowIcon`、`SlotButtonV8Code`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`TextShowPassword`、`V8Code`、`V8CodeBlur`。

设计器绑定（含临时编辑键，不能直接当 Config）：`ReadOnlyButton`、`ShowButton`、`ShowIcon`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`TextShowPassword`。

## Guid（GUID）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-input.vue`。

Config 静态路径：`Button.PreviewCanClick`、`ReadOnlyButton`、`ShowButton`、`ShowIcon`、`SlotButtonV8Code`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`TextShowPassword`、`V8Code`、`V8CodeBlur`。

设计器绑定（含临时编辑键，不能直接当 Config）：`ReadOnlyButton`、`ShowButton`、`ShowIcon`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`TextShowPassword`。

## Textarea（多行文本）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-textarea.vue`。

Config 静态路径：`Button.PreviewCanClick`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`TextShowPassword`、`Textarea`、`Textarea.DefaultRows`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DefaultRows`。

## NumberText（数字输入）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-input-number.vue`。

Config 静态路径：`Button.PreviewCanClick`、`NumberTextBtn`、`NumberTextBtnPosition`、`NumberTextPrecision`、`NumberTextStep`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`NumberTextBtn`、`NumberTextBtnPosition`、`NumberTextPrecision`、`NumberTextStep`。

## DateTime（日期时间）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-datetime.vue`。

Config 静态路径：`Button.PreviewCanClick`、`DateTimeType`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DateTimeType`。

## Select（下拉单选）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-select.vue`、`Microi.Client/src/views/form-engine/diy-field-component/field-data-load-fallback.js`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`Api`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`、`configForm`。

## MultipleSelect（下拉多选）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-select.vue`、`Microi.Client/src/views/form-engine/diy-field-component/field-data-load-fallback.js`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`Api`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`、`configForm`。

## Radio（单选框）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-radio.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`Button.PreviewCanClick`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`、`configForm`。

## Checkbox（复选框）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-checkbox.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`Button.PreviewCanClick`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`、`configForm`。

## Switch（开关）

来源：`Microi.Client/src/utils/form-switch-value.js`、`Microi.Client/src/views/form-engine/diy-field-component/diy-switch.vue`。

Config 静态路径：`Button.PreviewCanClick`、`Switch`、`Switch.ActiveText`、`Switch.Description`、`Switch.DisplayMode`、`Switch.Icon`、`Switch.InactiveText`、`Switch.NullValue`、`Switch.Title`、`Switch.VisualStyle`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`ActiveText`、`Description`、`DisplayMode`、`Icon`、`InactiveText`、`Title`、`VisualStyle`。

## Rate（评分）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-rate.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Button.PreviewCanClick`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`Rate`、`Rate.AllowHalf`、`Rate.Clearable`、`Rate.Max`、`Rate.ScoreTemplate`、`Rate.ShowScore`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`AllowHalf`、`Clearable`、`Max`、`ScoreTemplate`、`ShowScore`。

## Progress（进度条）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-progress.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Button.PreviewCanClick`、`NumberTextBtn`、`NumberTextBtnPosition`、`NumberTextPrecision`、`NumberTextStep`、`Progress`、`Progress.Color`、`Progress.ShowText`、`Progress.Status`、`Progress.StrokeWidth`、`Progress.TextInside`、`Progress.Type`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Color`、`ShowText`、`Status`、`StrokeWidth`、`TextInside`、`Type`。

## Slider（滑块）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-slider.vue`。

Config 静态路径：`Slider`、`Slider.Max`、`Slider.Min`、`Slider.Range`、`Slider.ShowInput`、`Slider.ShowStops`、`Slider.Step`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Max`、`Min`、`Range`、`ShowInput`、`ShowStops`、`Step`。

## ColorPicker（颜色选择）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-colorpicker.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Button.PreviewCanClick`、`ColorPicker`、`ColorPicker.Format`、`ColorPicker.Predefine`、`ColorPicker.ShowAlpha`、`ColorPicker.Size`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Format`、`PredefineText`、`ShowAlpha`、`Size`。

## AutoNumber（自动编号）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-autonumber.vue`。

Config 静态路径：`AutoNumber`、`AutoNumber.CreateRule`、`AutoNumber.DataRule`、`AutoNumberFields`、`AutoNumberFixed`、`AutoNumberLength`、`Button.PreviewCanClick`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`AutoNumberFields`、`AutoNumberFixed`、`AutoNumberLength`、`CreateRule`、`DataRule`。

## Button（按钮）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-button.vue`、`Microi.Client/src/views/form-engine/diy-field-component/dos.fontawesome/Fontawesome.vue`。

Config 静态路径：`Button`、`Button.Icon`、`Button.Loading`、`Button.PreviewCanClick`、`Button.RefreshTableAfterClick`、`Button.Size`、`Button.Type`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Button.Icon`、`Button.PreviewCanClick`、`Button.RefreshTableAfterClick`、`Button.Type`。

## Divider（分割线）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-divider.vue`。

Config 静态路径：`Divider`、`Divider.Icon`、`Divider.Tag`、`DividerPosition`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Divider.Icon`、`Divider.Tag`、`DividerPosition`。

## CollapseGroup（折叠分组）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-collapse-group.vue`。

Config 静态路径：`CollapseGroup`、`CollapseGroup.DefaultCollapsed`、`CollapseGroup.Description`、`CollapseGroup.DescriptionMode`、`CollapseGroup.FieldCount`、`CollapseGroup.Icon`、`CollapseGroup.ScopeMode`、`CollapseGroup.ShowFieldCount`、`CollapseGroup.Theme`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DefaultCollapsed`、`Description`、`DescriptionMode`、`FieldCount`、`Icon`、`ScopeMode`、`ShowFieldCount`、`Theme`。

## Tabs（页签分组）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-tabs.vue`。

Config 静态路径：`FieldTabs`、`FieldTabs.CaptureRest`、`FieldTabs.DefaultActiveKey`、`FieldTabs.Description`、`FieldTabs.DescriptionMode`、`FieldTabs.Position`、`FieldTabs.ScopeMode`、`FieldTabs.ShowFieldCount`、`FieldTabs.Stretch`、`FieldTabs.Tabs`、`FieldTabs.Theme`、`FieldTabs.TotalFieldCount`、`FieldTabs.Type`。

设计器绑定（含临时编辑键，不能直接当 Config）：`CaptureRest`、`DefaultActiveKey`、`Description`、`DescriptionMode`、`Position`、`ScopeMode`、`ShowFieldCount`、`Stretch`、`TotalFieldCount`、`Type`。

## Alert（提示说明）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-alert.vue`。

Config 静态路径：`Alert`、`Alert.Content`、`Alert.Effect`、`Alert.ShowIcon`、`Alert.Title`、`Alert.Type`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Content`、`Effect`、`ShowIcon`、`Title`、`Type`。

## StaticText（静态文本）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-statictext.vue`。

Config 静态路径：`StaticText`、`StaticText.Align`、`StaticText.Content`、`StaticText.Theme`、`StaticText.Title`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Align`、`Content`、`Theme`、`Title`。

## Html（HTML内容）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-html.vue`。

Config 静态路径：`Html`、`Html.Content`、`Html.MinHeight`、`Html.Padding`、`Html.UseFieldValue`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Content`、`MinHeight`、`Padding`、`UseFieldValue`。

## RichText（富文本）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-richtext.vue`、`Microi.Client/src/views/form-engine/diy-field-component/richtext-assets.js`。

Config 静态路径：`RichText`、`RichText.EditorProduct`、`RichText.File`、`RichText.File.Accept`、`RichText.File.Enabled`、`RichText.File.MaxCount`、`RichText.File.MaxSize`、`RichText.Height`、`RichText.Image`、`RichText.Image.CompressMaxSize`、`RichText.Image.CompressMaxWidth`、`RichText.Image.Enabled`、`RichText.Image.MaxCount`、`RichText.Image.MaxSize`、`RichText.Image.Preview`、`RichText.Limit`、`RichText.Video`、`RichText.Video.Enabled`、`RichText.Video.MaxCount`、`RichText.Video.MaxSize`。

设计器绑定（含临时编辑键，不能直接当 Config）：`File.Accept`、`File.Enabled`、`File.MaxCount`、`File.MaxSize`、`Height`、`Image.CompressMaxSize`、`Image.CompressMaxWidth`、`Image.Enabled`、`Image.MaxCount`、`Image.MaxSize`、`Image.Preview`、`Limit`、`Video.Enabled`、`Video.MaxCount`、`Video.MaxSize`。

## CodeEditor（代码编辑器）

来源：`Microi.Client/src/views/form-engine/diy-field-component/AiChatPanel.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-code-editor.vue`。

Config 静态路径：`CodeEditor`、`CodeEditor.ButtonText`、`CodeEditor.DisplayMode`、`CodeEditor.Height`、`CodeEditor.Language`、`CodeEditor.V8CodeType`。

设计器绑定（含临时编辑键，不能直接当 Config）：`ButtonText`、`DisplayMode`、`Height`、`Language`、`V8CodeType`。

## JsonTable（JSON表格）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-jsontable.vue`、`Microi.Client/src/views/form-engine/diy-field-component/hdfs-upload-rule-options.js`、`Microi.Client/src/views/form-engine/diy-field-component/json-table-column-field-runtime.js`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`JsonTable`、`JsonTable.ApiEngineKey`、`JsonTable.Columns`、`JsonTable.DataSource`、`JsonTable.DataSourceId`、`JsonTable.DataSourceSqlRemote`、`JsonTable.KeyValueList`、`JsonTable.SelectLabel`、`JsonTable.Sql`、`SelectLabel`、`Sql`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`。

## ImgUpload（图片上传）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-image-crop-dialog.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-imgupload.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-upload-compact-summary.vue`、`Microi.Client/src/views/form-engine/diy-field-component/image-crop-config.js`。

Config 静态路径：`ImgUpload`、`ImgUpload.Crop`、`ImgUpload.Crop.AllowFlip`、`ImgUpload.Crop.AllowRotate`、`ImgUpload.Crop.AllowZoom`、`ImgUpload.Crop.CustomHeight`、`ImgUpload.Crop.CustomWidth`、`ImgUpload.Crop.Enabled`、`ImgUpload.Crop.Mode`、`ImgUpload.Crop.Ratio`、`ImgUpload.Limit`、`ImgUpload.MaxCount`、`ImgUpload.MaxSize`、`ImgUpload.Multiple`、`ImgUpload.Preview`、`ImgUpload.SaveFullPath`、`ImgUpload.ShowFileList`、`ImgUpload.Tips`、`Upload`、`Upload.BeforeUploadV8`、`Upload.UploadSuccessV8`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Crop.AllowFlip`、`Crop.AllowRotate`、`Crop.AllowZoom`、`Crop.CustomHeight`、`Crop.CustomWidth`、`Crop.Enabled`、`Crop.Mode`、`Crop.Ratio`、`Limit`、`MaxCount`、`MaxSize`、`Multiple`、`Preview`、`SaveFullPath`、`Tips`。

## FileUpload（文件上传）

来源：`Microi.Client/src/utils/file-role-permission.js`、`Microi.Client/src/views/form-engine/diy-field-component/diy-file-download-dialog.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-file-role-tags.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-fileupload.vue`、`Microi.Client/src/views/form-engine/diy-field-component/diy-upload-compact-summary.vue`。

Config 静态路径：`FileUpload`、`FileUpload.AllowOfficeEdit`、`FileUpload.ConfigurableRoleIds`、`FileUpload.DisableRoleInheritance`、`FileUpload.EnableOfficePreview`、`FileUpload.EnableOfficeVersion`、`FileUpload.EnableRolePermission`、`FileUpload.HideUnauthorizedFiles`、`FileUpload.Limit`、`FileUpload.MaxCount`、`FileUpload.MaxSize`、`FileUpload.MediaType`、`FileUpload.Multiple`、`FileUpload.SaveFullPath`、`FileUpload.ShowFileList`、`FileUpload.ShowUnauthorizedFileName`、`FileUpload.Tips`、`Upload`、`Upload.BeforeUploadV8`、`Upload.UploadSuccessV8`。

设计器绑定（含临时编辑键，不能直接当 Config）：`AllowOfficeEdit`、`ConfigurableRoleIds`、`DisableRoleInheritance`、`EnableOfficePreview`、`EnableOfficeVersion`、`EnableRolePermission`、`HideUnauthorizedFiles`、`Limit`、`MaxCount`、`MaxSize`、`MediaType`、`Multiple`、`SaveFullPath`、`ShowUnauthorizedFileName`、`Tips`。

## Autocomplete（自动完成）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-autocomplete.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiyDataSourceConfig.vue`。

Config 静态路径：`Button.PreviewCanClick`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`SelectLabel`、`SelectedValueLookup`、`Sql`、`TextApend`、`TextApendPosition`、`TextIcon`、`TextIconPosition`、`V8Code`、`V8CodeBlur`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`EnableSearch`、`SelectLabel`、`SelectSaveField`、`SelectSaveFormat`、`SelectedValueLookup === true`、`Sql`、`configForm`。

## TagInput（标签输入）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-taginput.vue`。

Config 静态路径：`TagInput`、`TagInput.MaxCount`、`TagInput.Options`、`TagInput.Placeholder`。

设计器绑定（含临时编辑键，不能直接当 Config）：`MaxCount`、`OptionsText`、`Placeholder`。

## Transfer（穿梭框）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-transfer.vue`。

Config 静态路径：`Transfer`、`Transfer.Filterable`、`Transfer.LeftTitle`、`Transfer.Options`、`Transfer.RightTitle`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Filterable`、`LeftTitle`、`OptionsText`、`RightTitle`。

## Cascader（级联选择）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-cascader-value.js`、`Microi.Client/src/views/form-engine/diy-field-component/diy-cascader.vue`、`Microi.Client/src/views/form-engine/diy-field-component/field-data-load-fallback.js`。

Config 静态路径：`Button.PreviewCanClick`、`Cascader`、`Cascader.Children`、`Cascader.Disabled`、`Cascader.EmitPath`、`Cascader.Filterable`、`Cascader.Label`、`Cascader.Lazy`、`Cascader.Leaf`、`Cascader.Multiple`、`Cascader.ParentField`、`Cascader.ParentFields`、`Cascader.Value`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`SelectLabel`、`SelectSaveField`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Cascader.Children`、`Cascader.Disabled`、`Cascader.EmitPath`、`Cascader.Filterable`、`Cascader.Lazy`、`Cascader.Leaf`、`Cascader.Multiple`、`Cascader.ParentField`、`Cascader.ParentFields`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`SelectLabel`、`SelectSaveField`、`Sql`。

## Address（省市区地址）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-address.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Address`、`Address.CheckStrictly`、`Address.Separator`、`Address.ShowAllLevels`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`CheckStrictly`、`Separator`、`ShowAllLevels`。

## Department（部门选择）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-department.vue`。

Config 静态路径：`Button.PreviewCanClick`、`Cascader.Children`、`Cascader.Disabled`、`Cascader.Lazy`、`Cascader.Leaf`、`Cascader.Multiple`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`Department`、`Department.EmitPath`、`Department.Filterable`、`Department.Multiple`、`SelectLabel`、`SelectSaveField`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Department.EmitPath`、`Department.Filterable`、`Department.Multiple`。

## SelectTree（树形选择）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-select-tree.vue`、`Microi.Client/src/views/form-engine/diy-field-component/paged-select-tree.vue`、`Microi.Client/src/views/form-engine/diy-field-component/select-tree-paging.js`。

Config 静态路径：`Button.PreviewCanClick`、`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`DataSourceSqlRemoteLoading`、`Filterable`、`SelectLabel`、`SelectSaveField`、`SelectTree`、`SelectTree.Children`、`SelectTree.Disabled`、`SelectTree.Filterable`、`SelectTree.Label`、`SelectTree.Lazy`、`SelectTree.LazyLoad`、`SelectTree.Leaf`、`SelectTree.Multiple`、`SelectTree.PageSize`、`SelectTree.ParentChildLinkage`、`SelectTree.ParentField`、`SelectTree.ParentFields`、`SelectTree.Value`、`Sql`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSource`、`DataSourceApiEngineKey`、`DataSourceId`、`DataSourceSqlRemote`、`SelectLabel`、`SelectSaveField`、`SelectTree.Children`、`SelectTree.Disabled`、`SelectTree.Filterable`、`SelectTree.Lazy`、`SelectTree.Leaf`、`SelectTree.Multiple`、`SelectTree.PageSize`、`SelectTree.ParentChildLinkage`、`SelectTree.ParentField`、`SelectTree.ParentFields`、`Sql`。

## TreeCheckbox（树形权限）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-treecheckbox.vue`。

Config 静态路径：`TreeCheckbox`、`TreeCheckbox.DataSourceApi`、`TreeCheckbox.DataSourceType`、`TreeCheckbox.DefaultExpandAll`、`TreeCheckbox.NameColumnLabel`、`TreeCheckbox.NameColumnWidth`、`TreeCheckbox.PermissionColumnLabel`、`TreeCheckbox.ShowIcon`、`TreeCheckbox.ShowSearch`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DataSourceApi`、`DataSourceType`、`DefaultExpandAll`、`NameColumnLabel`、`NameColumnWidth`、`PermissionColumnLabel`、`ShowIcon`、`ShowSearch`。

## OpenTable（弹出表格）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-opentable.vue`。

Config 静态路径：`OpenTable`、`OpenTable.BeforeOpenV8`、`OpenTable.BtnName`、`OpenTable.MultipleSelect`、`OpenTable.PropsWhere`、`OpenTable.SearchAppend`、`OpenTable.SelectionDisabledField`、`OpenTable.SelectionDisabledFields`、`OpenTable.ShowDialog`、`OpenTable.SubmitV8`、`OpenTable.SysMenuId`、`OpenTable.SysMenuName`、`OpenTable.TableId`、`OpenTable.TableName`。

设计器绑定（含临时编辑键，不能直接当 Config）：`BeforeOpenV8`、`BtnName`、`MultipleSelect`、`SubmitV8`。

## JoinTable（关联表格）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-jointable.vue`。

Config 静态路径：`JoinTable`、`JoinTable.ModuleId`、`JoinTable.ModuleName`、`JoinTable.TableId`、`JoinTable.Where`。

设计器绑定（含临时编辑键，不能直接当 Config）：`Where`。

## JoinForm（关联表单）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-joinform.vue`。

Config 静态路径：`JoinForm`、`JoinForm.FormMode`、`JoinForm.Id`、`JoinForm.JoinFieldName`、`JoinForm.TableId`、`JoinForm.TableName`、`JoinForm._SearchEqual`。

设计器绑定（含临时编辑键，不能直接当 Config）：`FormMode`、`JoinFieldName`、`TableId`。

## TableChild（子表）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-tablechild.vue`。

Config 静态路径：`TableChild`、`TableChild.Data`、`TableChild.DisablePagination`、`TableChild.FieldRelations`、`TableChild.ImportAutoFillFk`、`TableChild.LastSysMenuId`、`TableChild.LastSysMenuName`、`TableChild.LastTableId`、`TableChild.NoneDefaultHeight`、`TableChild.PrimaryTableFieldName`、`TableChild.SearchAppend`、`TableChildFkFieldName`、`TableChildSysMenuId`、`TableChildSysMenuName`、`TableChildTableId`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DisablePagination`、`FieldRelations`、`ImportAutoFillFk`、`PrimaryTableFieldName`、`TableChildFkFieldName`。

## Map（地图定位）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-map.vue`、`Microi.Client/src/views/form-engine/diy-field-component/map-runtime.js`。

Config 静态路径：`MapCompany`。

设计器绑定（含临时编辑键，不能直接当 Config）：`MapCompany`。

## MapArea（地图区域）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-map.vue`、`Microi.Client/src/views/form-engine/diy-field-component/map-runtime.js`。

Config 静态路径：`MapCompany`。

设计器绑定（含临时编辑键，不能直接当 Config）：`MapCompany`。

## Qrcode（二维码）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-qrcode.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Qrcode`、`Qrcode.DisplayWidth`、`Qrcode.DownloadText`、`Qrcode.ShowDownload`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DisplayWidth`、`DownloadText`、`ShowDownload`。

## FontAwesome（图标选择）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-fontawesome.vue`、`Microi.Client/src/views/form-engine/diy-field-component/shared/DiySimpleFieldConfigDialog.vue`。

Config 静态路径：`Button.PreviewCanClick`、`FontAwesome`、`FontAwesome.AllowClear`、`FontAwesome.DefaultIcon`、`FontAwesome.PreviewSize`、`V8Code`。

设计器绑定（含临时编辑键，不能直接当 Config）：`AllowClear`、`DefaultIcon`、`PreviewSize`。

## DevComponent（自定义组件）

来源：`Microi.Client/src/views/form-engine/diy-field-component/diy-devcomponent.vue`。

Config 静态路径：`DevComponentName`、`DevComponentPath`。

设计器绑定（含临时编辑键，不能直接当 Config）：`DevComponentName`、`DevComponentPath`。
