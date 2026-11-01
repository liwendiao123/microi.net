# 官方应用源码与发行资源

本目录保存官方应用的可编辑工程和声明式发行资源，不是第二个吾码 API 项目。
目前没有 `OfficialApplications/OfficialApplications` 子目录。

| 目录 | 内容与运行位置 |
|---|---|
| `Resource` | 表、字段、菜单、V8 接口引擎、应用包、打包工具及契约测试；应用资源经 MCP 发布或安装到租户，不作为新的 C# 服务运行。 |
| `PlatformService` | 平台管理页面的 Vue 前端微服务工程，运行在吾码微服务宿主中。 |
| `Vision` | 视觉工作台的 Vue 微服务工程、巡检接口引擎和应用测试；另含需要单独部署的视频推理节点 `edge`。 |

各应用的唯一发行源码根由 `Resource/*-release.json` 声明。数据库中的私有微服务
源码、公开编译产物和本地工程必须按该契约同步，不能在同名目录间自动择新。
修改本目录不会使运行中的 C# API 自动加载这些源码。

视觉内核仍在独立闭源仓库 `../Microi.Vision`。完整调用关系和视频节点部署边界见
[Vision/README.md](Vision/README.md)。
