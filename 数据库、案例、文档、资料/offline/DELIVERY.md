# 2026-10-29 离线安装交付记录

正式包：`delivery/20261029/microi-offline-linux-x86_64.zip`，1,782,580,225 字节。

SHA-256：`184568ed03289a84ca5eedaa98252abb4f030157ab8aa4ee996f05270ad41a7a`。

- 包含 Docker、Compose、宿主工具、服务器面板、MySQL 5.7、Redis、MongoDB、MinIO、API/Web，锁定九个镜像摘要。
- 同一份 ZIP 在无网关、无互联网的 Ubuntu 24.04.5 LTS 和 CentOS Stream 9 新系统中完成安装、真实登录、核心服务、MinIO 公私权限和重启恢复验收。
- 官方 iTdos MCP 资源版本 v1.0.4 取得 Completed 回执；CDN 与 NAS 均独立完整下载核对相同 SHA、大小、ZIP MIME、Range 和匿名读取。
- NAS 原生历史资源状态 Ready，完整字节数和摘要验证完成。官网实际浏览器正常下载使用 NAS，单浏览器阻断 NAS 后自动使用同版本 CDN。
- 官网 docker-run.html 已在预览图上方加入下载和单 ZIP 命令。1440/390px、明暗主题、焦点和手动 CDN 覆盖检查通过。
- 官网已发布候选为 20ac86ef35df5aa0f95b0bc06f4c69d5d57a7801；北京、杭州镜像 digest 均为 sha256:3d564f4bf29b99af4cfeed5930f6fc7ab54623b778b3e4f4b5a97d5c41d8b868。
- 后续上游已合入源码 master；本次安装页与下载组件没有变化。额外重编译在 Windows pnpm EBUSY 时停止，未推送新镜像，保留已在线核验的原候选。
- 本次源码与忽略规则已推送 Gitee master，最终回读 f896b48e9b9935a1a11d19080fdeef000099be5b。公开根索引和待推送提交的九个保护路径为零；未强推既有历史分叉的 GitHub 镜像。
- Linux 要求 x86_64、systemd、内核 4.18+、AVX 和可用 cgroup。CentOS 7 不支持。OCR/翻译模型、外部联网服务、自定义业务首页和可选平台应用不属于核心包。
- 验收虚拟机、交换机及虚拟磁盘已回收。原共享工作区和其它服务未重置。Codex 拒绝归档当前主检出；执行器以 blocked by policy 拒绝递归清理，临时目录与工作树因此暂留，详见 delivery/20261029/local-cleanup.json。

[官方安装说明](https://microi.net/doc/getting-started/docker-run.html#离线一键安装吾码)

[完整验收与发布记录](https://file.microi.net/itdos/official-deliveries/offline-installer/20261029/202610/microi-offline-20261029-delivery.json)