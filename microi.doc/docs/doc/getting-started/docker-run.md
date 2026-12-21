---
outline: [2, 3]
---

# Docker 部署

在 Linux 服务器安装 Microi吾码。**新装选 ①，更新选 ②，独立安装面板选 ③。④ 会移除安装容器，请谨慎操作。**

WebSocket 与 API 共用 HTTP(S) 地址下的 `/diy-websocket`，不是另一个固定端口；默认安装中 API 宿主端口通常为 `61601`，遇到占用会整体顺延。MQTT 与 TCP 分别映射到 API 容器的 `1883/tcp`、`1885/tcp`，以安装器输出和实际编排为准。反向代理需支持 WebSocket Upgrade；HTTPS 前端应连接 HTTPS API，避免混合内容被浏览器阻止。

安装器同时检查宿主监听、Docker 的实际端口绑定（含已停止容器）和待安装 Ops 的端口，避免关闭 Docker userland-proxy 后漏判 DNAT 端口。Ops 默认独立使用 `61880`；自定义 `OPS_HTTP_PORT` 也会预留。提示“Ops 正在运行，请从平台运维中心发起 API/Web 更新”表示两个更新控制器互斥，应从运维中心更新；它不表示 WebSocket、MQTT 或 TCP 端口冲突。

<div class="mci-docker-guide">

| 想部署什么 | 本页入口 |
| --- | --- |
| 吾码整套平台 | [一键安装 / 更新](#最重要的-3-条命令) · [离线安装](#离线一键安装吾码) · [离线更新 API / Web 镜像](#offline-image-update) |
| 吾码面板与后端微服务 | [独立安装](#独立安装吾码服务器运维面板) · [配置与使用](#吾码服务器运维面板) |
| 视觉引擎第三方服务 | [轻量编排与群晖五步部署](#vision-third-party) |
| 单独部署数据库、缓存、存储或程序 | [MySQL / Redis / MongoDB / MinIO / API + Web 等独立编排](#docker-手动编排部署) |
| 多台服务器、设备接入 | [负载均衡与实时连接](#load-balancing) |

各环境标题显示在本页大纲中；编排代码默认收起，点击对应“展开”即可复制完整内容。

## 最重要的 4 条命令 {#最重要的-3-条命令}

<div class="mci-docker-commands">

<div class="mci-docker-command is-install">

<span class="mci-docker-command__number">01</span>

### 全新安装

新服务器，从核心环境到 API / Web 一次装好。

```bash
url=https://gitee.com/ITdos/microi.net/raw/master/%E6%95%B0%E6%8D%AE%E5%BA%93%E3%80%81%E6%A1%88%E4%BE%8B%E3%80%81%E6%96%87%E6%A1%A3%E3%80%81%E8%B5%84%E6%96%99/install-microi.sh;if command -v curl >/dev/null 2>&1;then curl -fsSL -o install-microi.sh "$url";else wget -O install-microi.sh "$url";fi;sed -i 's/\r$//' install-microi.sh;bash install-microi.sh
```

</div>

<div class="mci-docker-command is-repair">

<span class="mci-docker-command__number">02</span>

### 更新 / 修复

已有部署先备份；保留数据库、存储与数据卷。

```bash
url=https://gitee.com/ITdos/microi.net/raw/master/%E6%95%B0%E6%8D%AE%E5%BA%93%E3%80%81%E6%A1%88%E4%BE%8B%E3%80%81%E6%96%87%E6%A1%A3%E3%80%81%E8%B5%84%E6%96%99/install-microi.sh;if command -v curl >/dev/null 2>&1;then curl -fsSL -o install-microi.sh "$url";else wget -O install-microi.sh "$url";fi;sed -i 's/\r$//' install-microi.sh;bash install-microi.sh --repair-app
```

</div>

<div class="mci-docker-command is-panel">

<span class="mci-docker-command__number">03</span>

### 独立安装吾码面板（支持后端微服务） {#独立安装吾码服务器运维面板}

安装支持 Java 后端微服务的 `v2.0.3`，默认入口为 HTTPS `61890`。已有面板请使用[原目录升级](#更新面板与离线安装)。

```bash
panel_url=https://gitee.com/ITdos/microi.net/raw/master/%E6%95%B0%E6%8D%AE%E5%BA%93%E3%80%81%E6%A1%88%E4%BE%8B%E3%80%81%E6%96%87%E6%A1%A3%E3%80%81%E8%B5%84%E6%96%99/install-microi-panel.sh
(if command -v curl >/dev/null 2>&1; then curl -fSL -o install-microi-panel.sh "$panel_url"; else wget -O install-microi-panel.sh "$panel_url"; fi) &&
  sed -i 's/\r$//' install-microi-panel.sh &&
  bash install-microi-panel.sh --image registry.cn-hangzhou.aliyuncs.com/microios/microi-panel:v2.0.3
```

</div>

<div class="mci-docker-command is-remove">

<span class="mci-docker-command__number">04</span>

### 移除安装容器

会立即中断服务。先备份、核对目标，不删除数据卷。

```bash
docker ps -a --format "{{.Names}}" | grep "^microi-install-" | xargs -r docker rm -f
```

</div>

</div>

<div class="mci-docker-checklist">

**执行位置**：Linux SSH 终端。root 直接执行；普通账号会请求 sudo，没有 sudo 请先用 `su -` 切到 root。

**核心环境**：主数据库 · Redis · MongoDB · MinIO · Microi API · Microi Web。可复用已有 MySQL / MinIO。

**附加能力**：服务器运维面板、OCR、翻译。[视觉引擎使用独立轻量编排](#vision-engine-compose)。附加能力失败只警告，不回滚已就绪的核心平台。

**手动安装**：[展开各组件独立编排](#docker-手动编排部署)，包含 MySQL、Redis、MongoDB、MinIO、API / Web 及可选服务。

</div>

<details>
<summary>下载失败？使用 GitHub 镜像</summary>

使用 GitHub 时，可以在对应脚本页面复制 Raw 地址，替换上述命令的下载地址。[整站安装脚本](https://github.com/ITdos/microi.net/blob/master/数据库、案例、文档、资料/install-microi.sh) · [独立面板安装脚本](https://github.com/ITdos/microi.net/blob/master/数据库、案例、文档、资料/install-microi-panel.sh) · [GitHub 源码](https://github.com/ITdos/microi.net) · [GitHub 安装说明](https://github.com/ITdos/microi.net/tree/master/数据库、案例、文档、资料)

</details>

## 安装前，确认三件事

| 检查 | 要求 |
| --- | --- |
| 系统 | CentOS 7/8/9、Alibaba Cloud Linux 3、Anolis、Ubuntu 20/22/24、Debian 10/11/12；systemd 管理的 rootful Docker |
| 资源 | 建议 4 核 / 8 GiB / 40 GiB 可用空间；OCR、翻译有独立内存门槛，低内存会跳过 |
| 网络 | 服务器能访问镜像仓库与官方资源；浏览器能访问安装时填写的 IP / 域名及 Web、API 端口 |

::: warning 已有业务数据
不要用“重新安装”修复已有环境，不要重新导入空库覆盖客户数据。更新前备份数据库和 Compose；停止服务不要附加 `-v`，保留 `/microi` 数据目录与 Docker volume。
:::

### 安装终端预览

![Microi吾码 Docker Compose 一键安装终端预览](https://file.microi.net/itdos/official-docs/images/ae8e25597e5b2394dc25c14ef7c5b780107fcf54161e6ad2547a6066cb5023fb/202610/docker-one-click-install-terminal.jpg)

## 安装后，在哪里打开

| 入口 | 默认地址 / 说明 |
| --- | --- |
| Web 后台 | `http://服务器IP:61600` |
| API | `http://服务器IP:61601` |
| 服务器运维面板 | `https://服务器IP:61890`，可选独立入口 |
| 初始账号 | 官方新空库默认只保留管理员与演示只读两个基础角色；管理员六位随机初始密码显示在登录页，首次登录后修改 |

端口冲突、复用已有服务或跳过附加服务时，端口会变化，**以安装完成汇总为准**。安装时可自定义主租户 `OsClient`；恢复旧数据库不会重置原账号密码。

- 核心服务全部就绪、脚本正常结束后，再登录并验证实际业务接口。
- `/api/Diagnostics/health` / liveness 返回 Healthy 只证明宿主响应，不证明数据库、Redis、MongoDB 或第三方服务可用。
- 默认完整空库包含已校验平台应用；存量库缺少可选能力时，从应用商城安装更新，不覆盖旧库。
- 数据库、缓存和存储管理端口优先限制在内网；MQTT / TCP 映射不代表已启用监听，也不代表允许匿名连接。

### 默认安装范围与空库初始化

默认安装 **主数据库 + Redis + MinIO + MongoDB + 低代码平台程序（API + Web）**，并默认尝试安装 **Microi.Panel 服务器运维面板 + PaddleX/PaddleOCR + LibreTranslate（基础语言套餐）** 附加能力。已有 MySQL 或 MinIO 的客户也可在交互中选择复用，安装器会跳过对应容器、数据目录、编排和宿主机端口。附加组件镜像、网络、容器健康检查或对应配置失败时，只会跳过对应附加能力并输出警告，不会回滚或中断已经通过 liveness/readiness 的核心平台；明确不需要动态翻译时可在提示中输入 `0` 跳过 LibreTranslate。

> **权限说明：** 一键安装和一键更新/修复需要创建 `/microi`、数据目录、防火墙规则及宿主机资源限制。本页顶部的新装与更新命令可保持原样复制：root 帐号会直接执行；普通帐号会在步骤 1 之前请求一次 `sudo` 并以 root 重新执行，不会再到步骤 5 创建 `/microi/compose` 时才报 `mkdir: Permission denied`。精简系统没有 `sudo` 时，脚本会在任何宿主机变更前明确停止，请先执行 `su -` 切换到 root 后重试。

#### 标准空库下载与租户标识

Linux 核心安装和更新使用宿主自带工具检查 Docker 数据盘的可用空间和 inode。吾码独立宿主磁盘维护使用自包含的 .NET 可执行文件，目标机无需预装 Python 或 .NET。运维面板的独立认证防护有单独的运行要求。

标准空数据库正文默认优先从 `hub.microi.net` 的当前已验证 NAS 副本下载，安装器先通过官方只读入口解析最新地址，并读取其 302 响应 JSON 正文中的 SHA-256 和大小进行校验；NAS 网络或完整性失败时使用官方 CDN 兜底。自定义 ZIP 仍直接使用客户指定文件。制作工具发布七种数据库包，不表示所有类型的一键安装均已开放；具体类型以当前安装器菜单为准。

恢复自定义大库时，ZIP 内放一个普通 `.sql` 文件。单个 SQL 大于 4 GiB 时使用 ZIP64。安装器先按解压后的大小核对 `/home` 的空间，再校验并暂存一份 SQL，随后流式导入。使用本机托管 MySQL 时，可按 **约 3 倍 SQL 大小加 1 GiB** 估算 `/home` 所需空闲空间，并另留 Docker 镜像和宿主系统余量。17 GiB SQL 对应约 52 GiB 空闲空间，索引、日志及数据库配置可能需要额外容量。原 ZIP 会保留，已有对象的 MySQL 目标库会拒绝导入。

新装时可自定义 `OsClient`：官方空库唯一的 `iTdos/Product/Internal` 模板会被原位认领为该标识，在启动 API 前回读唯一性；恢复客户库时只复用或创建指定三元组，不批量改写其它租户。新版官方空库的初始管理员密码为六位随机数字，继续显示于登录页，首次登录后请修改。恢复已有数据库不会重置原帐号密码。

#### 可选开发与正式双环境

输入主租户标识后，安装器询问“是否安装双环境（开发环境+正式环境）”：

| 输入 | 安装结果 |
| --- | --- |
| `1` 或直接 Enter | 保持单环境安装 |
| `2` | 安装正式、开发两套 API/Web，开发 `OsClient` 自动添加 `_dev` |

例如主租户输入 `microi`，正式环境使用 `microi`，开发环境使用 `microi_dev`。
两套系统共用 MySQL、SQL Server 或 PostgreSQL 服务实例，以及 Redis、MongoDB 和 MinIO；
开发环境使用独立的逻辑数据库和租户命名空间，不把开发写入混进正式业务库。
正式镜像使用 `microi-api`、`microi-client`，开发镜像使用对应的 `-dev` 仓库。
开发 Web、API、MQTT、TCP 的四个端口另行分配，以安装完成汇总为准。

开发编排保存在 `microi-install-app-dev/docker-compose.yml`。开发数据库已存在时停止，
不会覆盖。在线安装可以选择标准空库或自定义业务 ZIP。选择自定义包时，先还原正式库，再从该库复制出 `<正式库名>_dev`。开发库使用独立的主租户标识和登录密钥。两库的定时任务在启动前均会暂停。请预留两份数据库、还原临时文件及两套 API/Web 所需的空间和内存。达梦和冻结离线包继续使用单环境入口。
无人值守安装可设置安装器变量 `MICROI_INSTALL_DUAL_ENVIRONMENT=2`。

#### 新安装的免费 AI 额度

标准空库安装完成后，安装器向官方接口引擎
`POST https://api.microi.net/apiengine/platform-ai-trial-apply?OsClient=iTdos`
申请免费中转凭据，并写入 `mic_ai` 的 `Microi.AI中转站`。
SaaS 标准空库开通也使用同一入口；需要包含可信领取协议的后端 9.1.11 或后续兼容版本。

每个可信公网 IP 按 `Asia/Shanghai` 自然日最多领取一次，额度为 **100000 Token**。
双环境一次安装共用这次额度；同一出口 IP 再次安装或开库，当天可能无法取得新额度。
限额或官方网络故障会产生明确警告，核心安装继续；自定义数据库保留原有 AI 凭据。
原请求文件位于正式应用编排目录的 `ai-trial-request.json`，仅服务器管理员可读。
超时后复用原请求恢复，不能换号重复领取；密钥不显示在安装汇总中。

免费额度用于官方中转普通对话，**不等于个人版或企业版 License**。
无有效授权文件的新部署应显示开源版；`#/license` 的实际状态以服务端验签结果为准。
若安装后显示个人版，应核对该实例的授权接口、持久化 License 挂载及实际镜像摘要，
不能根据数据库模板、账号角色或赠送 Token 推断授权版本。

#### 应用、角色与默认资源

官方完整空库包含有效且已审核的平台应用及其运行依赖，保留系统首页和平台页面，商城显示与已校验资源一致的安装版本；软删除的历史包不会重新安装。
默认只保留管理员与演示只读两个基础角色；客户 SaaS 页面不提供仅供官方发行人员使用的“一键制作主库空数据库”按钮。
存量数据库的最小启动恢复仍只修复登录、导航和商城入口，缺少的完整应用由管理员在商城安装更新。
已安装客户应通过应用升级修复资源，不能重新导入空库覆盖现有数据。

官方默认菜单图标使用固定公有 CDN 地址，避免新建 MinIO 后缺少原站文件而出现图片 404 或 ORB。应用商城更新至 v8.6.23 后，安装或升级可信官方平台包也会保留这种地址规范；客户私有资源和普通应用图标仍按各自的存储配置处理。

新空库的默认 Logo 也使用经过完整性校验的官方公有图片，避免移动端页头回退到缺失的静态文件。默认 favicon、背景和轮播上传引用继续清空；存量客户的自定义品牌配置不随应用升级覆盖。

模板也清理历史“页面组件”隐藏叶菜单的失效表绑定及关联权限：仅固定旧菜单、原绑定、隐藏、无子项且表已缺失时同时删除菜单与权限，不影响原始主库和正常平台菜单。

上述完整空库说明对应当前在线标准包；下方离线下载卡是独立冻结的历史版本，其内置应用范围以该卡说明为准，不能把在线空库更新当作旧离线包已经重制。

## 其它安装方式

### 离线一键安装吾码 {#离线一键安装吾码}

<details class="mci-docker-detail">
<summary>完全断网：下载离线自解压安装包</summary>

没有互联网、尚未安装 Docker 的干净服务器，也可以只上传 **一个自解压 ZIP** 安装核心环境。包内包含 Docker Engine、Compose、独立宿主工具、吾码服务器面板、MySQL 5.7、Redis、MongoDB、MinIO，以及吾码 API 和 Web；镜像来自上述在线安装器使用的同一仓库，并锁定文件和镜像摘要。

<MciOfflineDownload primary-url="https://api.itdos.com/apiengine/mci-file-resource-archive-download?OsClient=iTdos&amp;SourceTenant=itdos&amp;AppKey=microi-offline-downloads&amp;VersionId=mciav-003c6bda088887b56ba129607b9028&amp;AssetPath=microi-offline-linux-x86_64.zip" nas-url="https://api.itdos.com/apiengine/mci-file-resource-archive-download?OsClient=iTdos&amp;SourceTenant=itdos&amp;AppKey=microi-offline-downloads&amp;VersionId=mciav-003c6bda088887b56ba129607b9028&amp;AssetPath=microi-offline-linux-x86_64.zip" cdn-url="https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-offline-downloads/releases/v1.0.4/requests/5153defc9170c74ea2e5b3235a3fa17b9d6212c25d5336284e7bbb73909840a9/assets/microi-offline-linux-x86_64.zip" />

下载入口优先使用系统设置的 **FileServerBak（NAS MinIO）**；NAS 未就绪、服务端检测不可用，或浏览器在 4.5 秒内无法连接时，自动跳转到 **FileServer（CDN）上的同一份历史版本文件**。传输中断时可重新下载，校验通过后再执行。

将 `microi-offline-linux-x86_64.zip` 上传到目标服务器，在该文件所在目录以 **root** 执行下面一行，即可校验、自动解压并启动安装，无需预装 unzip、Python、curl、OpenSSL、Docker 或 Compose：

```sh
printf '%s  %s\n' 184568ed03289a84ca5eedaa98252abb4f030157ab8aa4ee996f05270ad41a7a microi-offline-linux-x86_64.zip | sha256sum -c - && sh microi-offline-linux-x86_64.zip
```

此包大小 **1,782,580,225 字节（约 1.66 GiB）**，SHA-256 为上方命令中的摘要。安装过程中按提示设置应用标识，选择新建 MySQL 与 MinIO；数据库、缓存和存储的随机凭据在目标服务器生成。面板默认 HTTPS 端口 `61890`，账号 `paneladmin`，随机密码保存在 `/microi/panel/config/admin-password`。

要求 **Linux x86_64、systemd、内核 4.18+、CPU AVX** 及可用的 cgroup CPU/内存控制器；建议 4 核、8 GiB 内存和 40 GiB 可用空间。已在 Ubuntu 24.04.5 LTS 和 CentOS Stream 9 的全新 x86_64 虚拟机中，断开互联网完成安装、核心服务和真实登录、对象存储权限及重启恢复验收。CentOS 7 旧内核不在此包支持范围。OCR、翻译语言模型及外部 AI 等联网能力不包含在核心包中。

标准空业务库不含自定义首页；SSO、通知等可选平台应用需要另行安装，外部联网服务不属于核心离线环境。

这是**新装入口**：检测到已有吾码编排或数据库目录时停止并保留数据。安装失败会非零退出；不要用重新安装替代已有系统的备份、升级或修复。自解压临时文件自动清理，长期运行时 `/opt/microi-offline/runtime` 必须保留。详见[自行制作离线包](#自行制作离线包)。

</details>

### 已有部署离线更新 API 和 Web {#offline-image-update}

在联网电脑下载 [Microi 9.4.0 API / Web 离线更新包（Linux x86_64，约 739 MiB）](https://hub.microi.net:1120/itdos-public-imports/public/v1/itdos/fup1-864a5c8d437b621fb694a7a0f8cfec3f3e6fde67/fb66a435aabd4cd406aa26b6d0114e0d0405aea66c16cba0c7a12e0b976d8bf4/microi-image-update-9.4.0-linux-amd64.zip)，通过局域网上传到现有部署服务器。目标机需要 Docker Compose v2、Python 3.11、`unzip` 和 `sha256sum`。更新前完成现有数据库备份，并为归档解包、Docker 镜像层和旧镜像预留空间。

在 ZIP 所在目录执行下面的命令。按服务器实际情况填写原 Compose 文件、项目名和本机可探测的 API、Web 地址。标准安装的应用项目名通常为 `microi-install-app`，请以 `docker compose ls` 为准。

```bash
zip=microi-image-update-9.4.0-linux-amd64.zip
printf '%s  %s\n' fb66a435aabd4cd406aa26b6d0114e0d0405aea66c16cba0c7a12e0b976d8bf4 "$zip" | sha256sum -c - &&
  unzip -p "$zip" apply-image-update.py | python3 - "$zip" \
    --compose-file /microi/compose/microi-install-app/docker-compose.yml \
    --project microi-install-app \
    --api-health-url http://127.0.0.1:61601/api/Diagnostics/health \
    --web-url http://127.0.0.1:61600/
```

原项目若使用多份 Compose 配置，按原顺序重复传入 `--compose-file`。镜像名对应多个服务时，可用 `--api-service` 和 `--web-service` 指明两个实际服务名。升级只加载带固定版本的 API 和 Web 镜像，使用 `--no-deps --no-build --pull never` 在原项目更新这两个服务，并检查运行镜像 ID、API 健康协议和 Web 响应。后续使用 Compose 时，在原参数后保留脚本打印的 `-f ...override.json`。脚本同时保留原镜像的回退配置，回退旧 API 前要核对数据库迁移兼容性。

离线更新包可在联网发行机上按正式镜像标签重制，制包时会从仓库固定镜像清单摘要并校验每一层。

```bash
python3 '数据库、案例、文档、资料/offline/prepare-image-update.py' \
  --version 9.4.0 --output-dir /data/microi-image-update
```

### 安装参数与健康检查边界

| 序号 | 说明 |
| :--: | ---- |
| 1 | 执行脚本时会提示选择【`g` 公网 IP（推荐阿里云、腾讯云等云服务器） / `n` 内网 IP（推荐本地局域网服务器）】、主租户 `OsClient`（直接 Enter 默认为 `iTdos`）、主数据库类型/版本，以及是否复用已有 MySQL / MinIO |
| 2 | Docker 环境不存在时脚本会**自动安装** Docker 及 Docker Compose V2 插件 |
| 3 | 新装 MySQL 根据宿主机与共享资源池内存预算生成配置，推荐 `max_connections=500`、最高 800；低内存机器主动降低并提示。Docker 层只让 API 与新建主数据库共享 `microi.slice` 合计硬上限，复用已有 MySQL 时不修改其全局配置 |
| 4 | 数据库还原后会自动同步 `sys_osclients.OsClient/ClientName` 和 API、Web 编排中的 `OsClient` |
| 5 | 新装或复用 MinIO 都会创建/复用私有桶和公有桶（默认 `mci-private` / `mci-public`，已有服务可改名），清理私有桶匿名权限、为公有桶开放匿名下载，并把端点、密钥、桶名、SSL 等配置写回 `sys_osclients` |
| 6 | 根据安装模式选择的访问 IP 和实际端点，自动把 `sys_config.ApiBase` 写为 API 地址，把 `sys_config.FileServer` 写为最终公有桶 HTTP(S) 地址 |
| 7 | 端口从 **61600 开始顺序 +1 分配**；默认新装基础服务（含 OCR）占用 8 个连续端口，LibreTranslate 增加 1 个，最后再为 API 容器预留 MQTT/TCP 两个宿主机端口，因此默认共 11 个。复用已有 MySQL 时减少 1 个本机端口，复用已有 MinIO 时减少 2 个；已有服务原端口不参与分配或自动开放防火墙 |
| 8 | 安装器始终创建/复用 `microi` 共享 Docker bridge 网络；新装依赖使用容器 DNS 和内部端口，已有 MySQL/MinIO 使用所填地址（本机默认映射为 host-gateway）。OCR 与 LibreTranslate 的诊断端口只绑定 `127.0.0.1` |
| 9 | OCR 国内固定版本镜像和 LibreTranslate 会默认尝试安装，但都属于附加能力。核心 API/Web 先完成 liveness、完整 `ServerVersion` 升级链与 readiness；随后附加服务只有在容器检查、Upgrade29/Upgrade31 字段、唯一主租户和配置回读全部通过时才启用，任一阶段失败只记录警告并跳过对应配置，不回滚或中断核心平台 |
| 10 | API/Web 使用官方浮动标签时会在部署前强制回源拉取最新镜像，避免宿主机缓存的旧 `latest` 通过 liveness 后却缺少 Upgrade29/Upgrade31 |
| 11 | 数据库、Redis、MongoDB、MinIO、API/Web、完整平台升级链、API liveness/readiness 等**核心门禁**失败时，脚本保持非零退出码并打印“安装未完成”恢复汇总；OCR/LibreTranslate 的镜像、网络、健康检查或 SaaS 配置失败时，核心安装继续并在成功汇总中列出附加能力警告。新装凭据按既有规则展示，客户已有 MySQL/MinIO 的密码和密钥只标记为已读取，绝不回显 |
| 12 | 检测到已有安装或中断编排时不要直接重跑、删卷、删除数据目录或清空外部服务；先按失败汇总和 API 日志排查，确需停编排时使用对应目录的 `docker compose down`，禁止附加 `-v` |
| 13 | 安装器源码固定为 UTF-8 no-BOM，并会在任何中文提示前校验可用 UTF-8 locale；原始 locale 明确为 GBK、GB18030 或 GB2312 时自动转码输出。由于服务器无法知道 SSH/宝塔终端实际采用的字符集，如果首屏提示的编码与终端设置不一致，可先执行无副作用检查：`MICROI_INSTALL_OUTPUT_ENCODING=GBK bash install-microi.sh --encoding-check-only`；确认中文正常后用同一变量运行正式安装。可选值为 `UTF-8`、`GB18030`、`GBK`、`GB2312`，推荐优先把终端客户端直接切换为 UTF-8；Windows 旧终端通常先尝试 `GBK`。仅执行 `export LANG=...` 不能改变终端客户端的解码方式。 |
| 14 | 当前一键安装只把吾码 API 与脚本创建的主数据库加入同一个 `microi.slice`，并回读父级 CPU、内存和 Swap 合计硬上限；其它服务不加入。旧安装不会自动补写，请按“宿主机 CPU / 内存保护”一节升级 |

**API 健康检查边界：**`/api/Diagnostics/liveness`、`/api/Diagnostics/health` 和兼容地址 `/apiengine/platform-service-health` 是宿主存活检查。固定 GET 路由会在动态路由、租户安全解析及业务请求压力控制前快速返回；`Healthy` 只表示 API 进程能响应，不证明 MongoDB、Redis、MySQL 或第三方设备服务可用。部署和事故恢复仍需分别检查依赖连接、日志队列状态与实际业务接口，不能只凭该返回值判定系统已恢复。

### 支持的系统与 MinIO 网络修复

Alibaba Cloud Linux 3 会按[阿里云官方安装方式](https://help.aliyun.com/zh/ecs/user-guide/install-and-use-docker)补齐 `dnf-plugin-releasever-adapter`，使 Docker CE 仓库使用适配后的发行版本；已有 Docker 与 Compose 可用时继续复用。

#### MinIO 报 `no route to host`（Alibaba Cloud Linux / Anolis / 宝塔）

如果宿主机 MinIO 健康检查通过，但 `mc` 访问 `http://microi-install-minio:9000` 报 `no route to host`，说明容器之间的 TCP 连接尚未建立，不能据此认定 Access Key / Secret Key 错误。重点检查 `microi` 网桥的 firewalld zone、Docker 转发规则和宝塔防火墙规则。

新版脚本会分别写入、回读 firewalld 的运行与持久端口配置，不再在创建 Docker 网络后执行全局 `firewall-cmd --reload`；只校正 `microi` / `microi-ocr` 对应网桥在 Docker 官方 `docker` zone 中的归属。已有 zone 的 target 必须为 `ACCEPT`，否则输出诊断并停止，不自动更改全局安全策略。脚本不会关闭 firewalld/SELinux、清空 iptables、全局放行 FORWARD 或重启 Docker。这与 [Docker 的 firewalld 集成](https://docs.docker.com/engine/network/packet-filtering-firewalls/#integration-with-firewalld)和 [firewalld 的运行/持久端口配置方式](https://firewalld.org/documentation/howto/open-a-port-or-service.html)一致。

安装中断后，可先把最新版 `install-microi.sh` 放到服务器，再执行独立的网络修复：

```bash
bash install-microi.sh --repair-network
```

该入口保留现有容器、端口、凭据和数据目录，并用 `mc` 镜像在 `microi` 网络中访问 MinIO readiness。正常安装也必须通过相同网络检测，随后才验证凭据、创建或复用桶并回读公私桶权限；宿主机端口可达不会单独显示为 MinIO 验收通过。

**网络修复不等于续装。** 若失败发生于步骤 9、API 和 `microi-install-app/docker-compose.yml` 还没有创建，`--repair-app` 无法补齐此次安装。保留失败汇总与已有编排，按实际配置恢复后续安装；普通安装入口仍会拒绝覆盖已有 `microi-install-*` 容器，防止重新导入数据库。仅在确认是尚未投入使用的新安装且已有备份时，才按中断安装提示停掉对应编排并重新安装，原数据目录继续保留。

如果 MySQL 5.7 在“暂停恢复库中的定时任务”阶段退出，先区分校验 SQL 执行错误与任务状态不一致。旧脚本的无表 `SELECT … WHERE NOT EXISTS …` 会报 `ERROR 1064`；新版使用兼容 MySQL 5.7/8.0 的 `FROM DUAL`，并独立核对命令退出状态和完整成功标记。下载新版后，仍需按上面的备份与中断安装恢复要求处理，不能跳过暂停门禁或删除原数据目录。

安装器保留导入库中的管理员帐号和密码，不会重置为某个固定默认密码。官方标准空库的初始凭据以登录页提示为准；自定义恢复库使用其原管理员凭据。安装完成提示中的访问地址不代表帐号密码已经通过真实登录验证。

### 默认 AI 能力与旧向量方案

::: warning 平台默认 AI 与视觉推理是两套依赖
对于 Microi吾码默认的 **NL2SQL、NL2V8、在线 AI 数据分析与 AI 编程** 场景，平台内置的“**大模型关键词扩展 + 当前用户权限范围内的 Schema/Skill 搜索 + 精确表/字段回读**”已经完整替代原来的 **Ollama + `nomic-embed-text` + Qdrant** 方案。一键安装脚本已固定跳过这三项：安装更快、资源占用更低，也不会连接或同步向量数据库。

页面末尾仍保留 Ollama 与 Qdrant 的手动编排，仅用于已有项目兼容、独立本地模型实验，或经过实际召回评测后确认必须使用向量库的特殊场景；它们不是新装环境的推荐依赖。
:::

本提示只针对平台 NL2SQL / NL2V8 的旧向量检索链路。视觉引擎使用本页专用编排，默认 `vision + media`；可选 `behavior` 由同名 profile 管理，不依赖旧 Qdrant。

<!--@include: ../../.vitepress/partials/panel-installation.md-->

## 更新、维护与常见问题

### 一键更新 / 修复 API 与 Web 前端

一键更新/修复 **API 与 Web 前端**，保留已有数据库、存储与数据卷。

适用于通过上述一键安装脚本部署的环境，也适用于以下故障：API 报“未检测到 `OsClientRedisHost`”、`OsClientDbConn` 数据库连接串被截断、更新时报同名容器冲突、API/Web 编排在宝塔面板中消失。修复器会从现有容器 Compose 标签及两个标准目录中定位现场编排；多个配置不一致时会在删除容器前停止，不会猜测或覆盖。

使用本页上方第 ② 条命令下载最新安装器并执行 `--repair-app`。

修复流程如下：

1. 回读现有 API/Web 容器的 Compose project、配置文件和镜像，静态校验 API 十项启动配置及数据库连接串结构；先把 Compose、容器元数据和旧镜像恢复点保存到应用编排目录的 `.repair-backups/<时间>/`。
2. 创建/复用 `microi` 共享 bridge 网络，将脚本新装的数据库、Redis、MongoDB、MinIO 容器接入该网络；通过安装标签识别已有 MySQL/MinIO，保留外部连接串、host-gateway 和 SaaS 存储配置，不查找或重建对应容器。如果脚本管理的数据库连接串缺少用户、密码或端口，修复器会从唯一匹配的现有数据库容器安装环境中恢复完整连接串，全程不输出密码；无法精确匹配容器或凭据时会在删除应用容器前停止。
3. 检测运行中的 Microi.Panel 或旧 Microi.Ops，存在时拒绝并行修复；先在面板确认无活动任务并切为手动，再明确停止 Ops 才能使用命令行救援。按现场 Compose 与 `docker-compose.ops.yml` 镜像覆盖拉取镜像，临时停止原本正在运行的旧 Watchtower，只删除并重建 `microi-install-api`、`microi-install-client` 两个无状态应用容器，从而接管丢失标签或归属漂移造成的同名容器冲突。
4. 重建后回读十项启动配置和 `microi` 网络，从**实际 API 容器**检查依赖名称解析，再验证 API liveness、readiness；失败时自动尝试用修复前镜像恢复。最后只恢复原本正在运行的旧 Watchtower；本来关闭的自动更新器保持关闭。

普通账号需要 sudo；没有 sudo 时先 `su -`。遇到目录权限错误先核对执行账号，不能靠重装、删除数据或放宽整个私有目录权限解决。


### 复用已有 MySQL / MinIO

<details class="mci-docker-detail">
<summary>已有 MySQL / MinIO：复用与凭据填写</summary>

- 选择 MySQL 5.7 或 MySQL 8.0 后，可选择“使用已有 MySQL 服务”，再填写 IP/DNS、端口、`root` 帐号和该帐号的真实密码。IP 直接按 Enter 表示本机服务，容器通过 `host.docker.internal` 的 host-gateway 访问；安装器会实测连接和服务端版本，只接受与所选项一致的 MySQL 5.7.x / 8.0.x，不接受 MariaDB，也不存在“MySQL 5.8”这个版本选项。
- MySQL 主租户的安装导入、API `OsClientDbConn` 及运行时主库/读库连接统一使用 `root` 和同一密码。新装 MySQL 使用本次生成的随机 root 密码；已有 MySQL 使用输入的 root 密码，不能填写仅有单个业务库权限的普通帐号。`MICROI_EXTERNAL_MYSQL_USER` 省略或为空时默认 root，显式设置为其它帐号会在交互阶段停止。SQL Server、达梦、PostgreSQL 继续使用各自的 `sa`、`SYSDBA`、`postgres` 管理帐号。
- root 名称本身不代表权限完整：安装器从 API 所在的 `microi` Docker 网络，以真实认证到的 `root@Host` 只读检查全部库级权限、`CREATE USER`、`GRANT OPTION`、帐号查询权限和主库可写状态，并拒绝 MySQL 8.0 的库级部分撤权。导入前先检查，导入后在启动 API 前再打开主租户库复核；已有服务权限不足时停止并提示管理员处理，不自动修改已有服务的授权。授权依据见 [MySQL 官方权限说明](https://dev.mysql.com/doc/refman/8.0/en/privileges-provided.html)。
- 主租户数据库连接由 API 的十项启动配置提供，不把 root 密码复制到 `sys_osclients.DbConn/DbReadConn`。子租户继续使用平台为其分配的独立数据库帐号。已安装环境不会因下载新脚本而自动更换凭据：若现场 API 仍使用普通帐号，应先备份编排，把 `OsClientDbConn` 更新为可从 Docker 网络登录、授权完整的 root 连接，再按下方 `--repair-app` 流程更新应用；不要重新导入或删除已有业务数据库。
- MySQL 连接信息确认后，仍可选择吾码官方标准空业务数据库，或指定服务器上的自定义 SQL ZIP。目标数据库不存在时会创建，已存在但为空时会导入；若已经含有表、视图、存储过程或事件，安装器为保护客户数据会停止，不覆盖、不合并、不删除。
- 数据库初始化包选定后，可选择“使用已有 MinIO 服务”，填写 API IP/DNS、端口、HTTP/HTTPS、Access Key、Secret Key、私有桶、公有桶、浏览器可访问地址和可选 Region。安装器使用临时 `mc` 客户端验证凭据，创建或复用两个桶，并确保私有桶禁止匿名访问、公有桶允许匿名下载，然后把端点和桶配置写回当前 SaaS 主租户。
- MinIO 选择 `3` 可稍后录入。已选 `2` 时，也可在地址处输入 `later`。安装后在 SaaS 引擎的主租户配置里填写 MinIO 参数，并设置系统的 `FileServer`。
- 选择 `4` 可跳过 MinIO，后续自行配置 OSS 云存储和 CDN 云加速。选项 `3` 和 `4` 都不安装 MinIO、不分配端口、不修改恢复库的存储配置。文件上传和预览需要可用的存储配置。
- 无人值守安装可设置 `MICROI_MINIO_SERVICE_MODE=deferred` 或 `MICROI_MINIO_SERVICE_MODE=skip`。
- 本机已有 MySQL/MinIO 不能只监听 `127.0.0.1`，必须允许 Docker host-gateway 到达；远程服务还需提前放通来自安装服务器的网络和帐号权限。客户已有服务的密码/密钥不会在安装结果或失败恢复摘要中回显。

自动化运行可预置以下选择，其余既有提示仍按脚本要求提供输入：

- MySQL：`MICROI_DATABASE_CHOICE=1|2`、`MICROI_MYSQL_SERVICE_MODE=external`、`MICROI_EXTERNAL_MYSQL_HOST`、`MICROI_EXTERNAL_MYSQL_PORT`、`MICROI_EXTERNAL_MYSQL_USER`、`MICROI_EXTERNAL_MYSQL_PASSWORD`。
- MinIO：`MICROI_MINIO_SERVICE_MODE=external`、`MICROI_EXTERNAL_MINIO_HOST`、`MICROI_EXTERNAL_MINIO_PORT`、`MICROI_EXTERNAL_MINIO_USE_SSL`、`MICROI_EXTERNAL_MINIO_ACCESS_KEY`、`MICROI_EXTERNAL_MINIO_SECRET_KEY`、`MICROI_EXTERNAL_MINIO_PRIVATE_BUCKET`、`MICROI_EXTERNAL_MINIO_PUBLIC_BUCKET`、`MICROI_EXTERNAL_MINIO_PUBLIC_ENDPOINT`、`MICROI_EXTERNAL_MINIO_REGION`。

密码和 Secret Key 应只通过当前安装进程的临时环境注入，不要写入命令历史或长期配置文件。

</details>

### 📋 端口分配表（默认从 61600 开始）

<details class="mci-docker-detail">
<summary>端口分配、容器网络和 MQTT / TCP 启用条件</summary>

| 端口 | 服务 | 容器内部端口 |
| :--: | ---- | :--: |
| 61600 | Web 前端 | 80 |
| 61601 | API | 80 |
| 61602 | 主数据库（实际内部端口随所选数据库变化） | - |
| 61603 | Redis 7.4 | 6379 |
| 61604 | MongoDB | 27017 |
| 61605 | MinIO API | 9000 |
| 61606 | MinIO Console | 9001 |
| 61607 | PaddleX/PaddleOCR（仅 `127.0.0.1`） | 8080 |
| 61608 | LibreTranslate（默认安装，套餐 1） | 5000 |
| 61609 | MQTT（API 容器，是否监听由 SaaS 配置控制） | 1883/TCP |
| 61610 | 原始 TCP 入站（API 容器，是否监听由 SaaS 配置控制） | 1885/TCP |

> 上表是一直按 Enter 的吾码官方默认组合，共使用 11 个端口。明确输入 `0` 跳过 LibreTranslate 时，MQTT/TCP 两个宿主机端口前移，使用 `61600`～`61609`；若候选段冲突，脚本把起点从 `61600` 逐次加一后重新检查整段。

> 安装器会把 MQTT/TCP 宿主机端口映射至同一个 API 容器，并尝试开放宿主机防火墙；映射不代表已经启用协议监听。公网云安全组、CLB 监听和设备来源网段仍须按业务实际人工配置，不能直接开放全网。已有安装的 Compose 不会因脚本更新而自动补端口；若 SaaS 中更改容器内 TCP 监听端口，必须同步 Compose 的容器目标端口。

#### MQTT 与 TCP 启用边界

> 仅使用**官方数据库包全新安装**时，在线脚本会把唯一主租户的 `MqttEnable` 显式设为 `1` 并回读；这只允许 MQTT 服务启动，不代表允许匿名设备连接。没有配置 MQTT 凭据时仍拒绝连接，或须由管理员按安全策略显式允许匿名。自定义数据库/旧库保留原有 `MqttEnable`，安装器不会覆盖；TCP 则仍需主租户完整安全规则才监听。

> **升级旧部署请先更新并启动 API**，确认目标租户 `sys_config.ServerVersion >= 7.6.16.0`，且旧 `sys_osclients.MqttEnable` 空值已迁为 `0`，然后再通过应用商城更新 SaaS 引擎包并发布配套新前端。旧后端迁移前仍把空值当关闭，若先发布 `Config.Switch.NullValue=1` 的包或界面会误显示为开启。物理迁移不会自动更新旧租户的字段 UI 元数据；新 TCP 包尚未安装时规则为空，监听不启动，HTTP 不受影响。

> 复用已有 MySQL 会从上表移除主数据库映射端口，复用已有 MinIO 会移除 MinIO API/Console 两个映射端口，其后新装组件会自动前移；两者都复用时默认基础组合减少 3 个本机端口。用户填写的已有服务端口保持原值，不计入本机连续端口段。

> 容器内的 `127.0.0.1` / `localhost` 只代表该容器自身，不能作为 API 连接其它容器或宿主机服务的地址。新装模式采用 Docker DNS：Redis 为 `microi-install-redis:6379`，MongoDB 为 `microi-install-mongodb:27017`，数据库使用实际数据库容器名及内部端口，MinIO 为 `microi-install-minio:9000`。复用本机 MySQL/MinIO 时安装器改用 `host.docker.internal` 并添加 host-gateway；浏览器访问的 `ApiBase`、`FileServer` 和 MinIO 公有端点仍使用实际公网/局域网地址。

> OCR 的宿主机端口不会写入防火墙规则。API 与 OCR 均接入 external bridge 网络 `microi-ocr`，实际调用地址为 `http://microi-install-ocr:8080/ocr`，不经过公网或宿主机 LAN 地址。

</details>

### 负载均衡与实时连接 {#load-balancing}

Web 和 API 可以共用 HTTPS 443，按域名分到两个服务器组。例如 `web.example.com` 转发到
Web 组，`api.example.com` 转发到 API 组，并支持 WSS。

| 业务 | 监听 → 宿主机端口示例 |
| --- | --- |
| Web | HTTPS 443 → 61600 |
| API、实时通知、AI | HTTPS 443 → 61601 |
| 内网 MQTT | TCP 1883 → 61609 |
| 设备 TCP 入站 | TCP 1885 → 61610 |

实际回源端口以安装结果和 Compose 映射为准。设备连入前先启用对应协议并限制设备来源。
加密 MQTT 需将独立 TCP 监听转到已映射的 Broker TLS 端口。

在阿里云，只有 Web 和 API 时可选 ALB。需要一台实例同时接入原生 MQTT、TCP 时，
可选支持七层监听的 CLB。若需要更长的 HTTP 后端等待时间或设备连接独立扩容，
可用 ALB 接 Web/API、NLB 接设备。仅由吾码主动连接设备时，按出站网络配置即可。

内嵌 MQTT Broker 只在本节点保存会话、订阅和保留消息。将设备指向同一个 Broker，
下行发布也要到达该节点。需要高可用时按[集群接入方案](../system-engine/mqtt-engine.md#部署与集群边界)配置。

#### 多节点 SignalR

1. 各 API 节点共享业务库和 Redis。代理将 `/diy-websocket`、`/api-engine-realtime`、
   `/api-engine-socket` 及其子路径转到 API 组，透传 WebSocket 升级和查询参数。
   访问日志应屏蔽 `access_token`。API 进程存活探测使用 `GET /api/Diagnostics/health`。
2. 更新 Web 前端和所用的 UniApp 客户端。新客户端直接通过 WebSocket 完成 SignalR 握手，
   成功直连时无需会话保持。浏览器聊天和 AI 在直连建立失败时可回退到原协商流程，
   状态组件可回退到 HTTP 快照。AI 订阅开始后的中断不会自动重放推理。
3. 仍有旧客户端或需要协商回退时，为相关 Hub 和它的 `/negotiate` 路由配置同一组会话保持，
   确认客户端能回传 Cookie。普通 API 继续按请求分流。Redis 用于跨节点传递消息，
   协商产生的连接票据只在处理协商的节点有效。
4. 验收时在浏览器网络面板检查直连请求，无前置 `/negotiate`，HTTP/1.1 升级返回 101。
   排空原节点后验证重连和消息补读。若协商成功但随后升级返回 404，核对两次请求的后端节点。

### 🛡️ 宿主机 CPU / 内存保护

<details class="mci-docker-detail">
<summary>完整资源预算、可选模型门禁与旧安装只读审计</summary>

新安装先为宿主机预留内存，再计算**全部新建常驻服务**的总预算。
API、主数据库、Redis、MongoDB、MinIO、Web 与获准安装的 OCR/翻译共同进入
`microi.slice`，同时各有容器内存硬上限。数据库 buffer pool 和缓存容量只是内部工作集，
不能代替进程总内存限制。

| 层级 | 默认规则 |
| --- | --- |
| 宿主预留 | 实际 `/proc/meminfo` 总内存的 12.5%，且低于 8 GiB 至少保留 1 GiB，其余至少 2 GiB |
| 父级内存 | 实际总内存减宿主预留；完整核心服务帽之和不得超过父池 |
| 父级 CPU | 实际逻辑 CPU 数 × 95%；所有受管服务合计受限 |
| 单项内存 | API、数据库、缓存、存储、Web 与模型分别设置 `mem_limit`，`memswap_limit` 与其相等 |
| 内部缓存 | Redis `maxmemory` 至多占自身硬帽一半，预留碎片及持久化 fork；MongoDB 显式设置 WiredTiger cache |
| MySQL | buffer pool 约占数据库自身硬帽 40%，另留约 25% 给查询，再扣固定开销计算连接容量 |

新建 MySQL 的启动连接串还会明确设置客户端池上限：从实际 `max_connections` 中保留
`max(4, 向上取整(max_connections / 5))` 给管理与备份等，剩余按单 API 的业务池、
Quartz 池两个独立池均分，每池至多 100，`Min Pool Size=0`。主租户相同参数的读写
连接共用业务池；Quartz 与业务连接的缺省生命周期不同，因此保守分别计入。
例如 server 上限 172 时，每池 68，两个池合计 136，另预留 35，合计不超过 172。
新增 API 节点、独立读库或不同参数的连接池必须重新合计；这不是多节点自动容量分配。
已有外部 MySQL 与修复旧安装的连接串不按新装公式自动重写。

默认比例只用于**新安装起始规划**。安装器输出各项 MiB、总和及跳过原因；
核心最小预算放不下会在建立父池与启动业务前停止。外部 MySQL/MinIO 不计入本机新建服务，
必须在它们实际所在主机单独规划。Microi.Panel 独立保留默认 512 MiB / 1 CPU，
位于父池外；宿主预留还要覆盖 Panel、SSH、宝塔和内核。

例如实际总内存为 16384 MiB、4 逻辑核时，父池为 **14336 MiB / 3.8 CPU**，
宿主预留 2048 MiB；新建核心服务的单项帽合计为 11697 MiB。
默认 OCR 与翻译最低共需 3072 MiB，完整总和放不下，因此跳过这两个可选模型，
不会通过降低到不够正常启动的模型硬帽来宣称“全套可用”。云标称 16 GiB 的实际
`MemTotal` 通常较小，安装器会按实际值重新计算，不能照抄此示例数字。

#### 可选模型准入

- OCR 默认使用逻辑核总量的 **75%**。扣除主服务和所选翻译预算后，按剩余容量
  计算内存上限，最低准入 2048 MiB，最高 8192 MiB。可独立部署的 YAML、自动计算脚本和
  面板用法见 [OCR 通用 CPU 编排](../system-engine/ocr-engine.md#cpu-compose)。
  LibreTranslate 及其初始化容器使用 **1024 MiB / 0.75 CPU**，原生计算库采用单线程。
- 完整核心与已选模型的帽之和必须不超过父池；模型启动前还需物理内存至少
  7680 MiB，且可用内存至少为 `max(2048 MiB, 已选模型预算合计)`。
- 任一条件不满足，本次固定跳过模型拉取、初始化与启动；核心平台继续安装。
  完整升级链与 readiness 通过后，仅对唯一活动主租户设置 `OcrEnabled=0`、
  `TranslateProvider=None`，保留 URL/Key；写后回读成功才刷新 API。
- 小规格新建 MySQL buffer pool 至多 384 MiB，同时仍服从自身总预算。
  Swap 不计入模型准入，也不扩大父池；低内存且没有 Swap 时，安装器只在文件系统、
  磁盘和备份前提满足后尝试创建 2 GiB 应急 Swap，保留已有文件。

#### 已有安装先只读盘点

更新脚本不会自动重写客户旧 Compose、收紧正在运行的数据库、停止已有模型或重建容器。
新装入口发现已有 `microi-install-*` 时先输出审计并停止，不执行模型停用与 Swap 准备。
已安装服务器可单独执行：

```bash
bash install-microi.sh --resource-audit
```

该命令读取本机的物理内存、当前可用内存和 Swap 总量，以及当前 Docker Engine 中所有容器的
名称、运行状态、内存/Swap 上限、`CgroupParent` 和 `OOMKilled`。审计覆盖自定义命名、
停止的容器和同机部署的其它服务，读取字段中不包含密码或环境变量。

`Memory=0` 表示没有单容器硬帽。空 `CgroupParent` 表示没有显式配置，需要结合宿主实际
cgroup 核对父级预算。容器重建后事故前的 `OOMKilled` 状态可能丢失，需结合内核日志和历史监控判断。

cgroup v2 宿主还会列出运行容器实际所在的组。共享父级只输出一次，包含 `memory.high`、
`memory.max`、文件缓存、直接回收、CPU 节流和 I/O PSI。间隔一个业务周期执行两次，
比较 `high`、`pgscan_direct` 和 `workingset_refault_file` 增量。宿主仍有可用内存而父组
持续回收时，检查子组阈值和共享祖先，再结合每盘等待、同机服务及数据库刷盘评估父池预算。
调整后用同一时长复测资源指标，并回读 API 和数据库的可用性。

新安装会按 Docker 驱动选择 `microi.slice` 或 `/microi.slice`。只支持具备 CPU/内存
控制器的 rootful Docker/systemd 主机；cgroup v2 的父级设 `MemorySwapMax=0`，
cgroup v1 在内核支持时限制内存与 Swap 合计。启动前回读父级控制文件并执行
`docker compose config`，启动后逐项核对容器父级、内存和含 Swap 总帽。

:::: warning 预算与真实容量分别验收
资源硬帽用于收敛故障影响，达到帽时相关进程仍可能 OOM 或被限流。复杂查询、多个同时
构建临时表的请求、数据量和模型热身峰值必须另行验证；不能用连接数、容器 Running 或
帽之和未超标代替业务容量验收。其它客户容器和非 Docker 进程仍需单独盘点与监控，
有额外常驻工作负载时应扩大宿主余量或缩小受管预算。
::::

Docker 和 Linux 对父级及内存限制的语义见
[Compose 服务属性](https://docs.docker.com/reference/compose-file/services/#cgroup_parent)、
[Docker 内存限制](https://docs.docker.com/engine/containers/resource_constraints/#memory) 和
[Linux cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)。

平台默认 AI 的旧向量依赖与视觉行为服务是不同链路，详见本页“默认 AI 能力与旧向量方案”。

</details>

### MySQL 已还原，API 仍报 `DatabaseHostInvalid`

<details class="mci-docker-detail">
<summary>数据库已就绪，API 仍报 DatabaseHostInvalid</summary>

如果日志先显示 MySQL 就绪、数据库还原和 root 权限检查通过，随后 API 报
`The host name or IP address is invalid`，应检查 API 容器的名称解析。
临时 MySQL 客户端连接成功，不能证明 API 容器的 DNS 同样正常；
此时不要重新导入数据库或删除数据目录，下载最新版后执行上面的 `--repair-app`。

安装器会在实际 API 容器内用 `getent` 核对数据库、Redis、MongoDB 的地址。
正常解析时不改编排；异常时只为安装器管理的依赖写入 `extra_hosts`，
地址来自 Docker 对 `microi` 网络的实时回读。先备份、校验编排，再仅重建 API
并复测；失败恢复原编排。已有外部数据库的地址、密码和授权保持原样。

该兜底绑定的是检查时的容器地址。以后重建数据库、Redis 或 MongoDB 导致地址变化时，
应再次执行 `--repair-app` 刷新映射。解析通过仍需后续 API 检查与实际登录验收；
缺少 `getent`、依赖不在同一网络或地址异常时会明确停止，不冒充修复完成。

> 该命令不会删除或重建主数据库、Redis、MongoDB、MinIO 容器，不会删除它们的数据目录或 Docker volume，也不会改动客户已有 MySQL/MinIO 服务，更不会执行 `docker compose down -v`。API、Web 前端重建时会有短暂中断。宝塔标准编排目录存在而应用编排仅位于 `/microi/compose` 时，修复器会把已经完整解析的应用配置恢复到宝塔目录后再重建，使编排重新可管理。

</details>

<span id="vision-engine-compose"></span>

## 视觉引擎服务器编排 {#vision-third-party}

已有吾码 API / Web 后，通过**一个 Compose 项目、通用安装默认两个常驻服务**部署视觉引擎：`vision + media`。通用准备流程不下载 Qwen、不启动 Ollama；需要行为候选复核时再显式启用第三个服务。视频与模型留在本地，手机只负责采集和显示，通过原平台 HTTPS 中继连接；无需向公网开放推理端口。


| 服务 | 开源组件与职责 |
| --- | --- |
| `vision` | RF-DETR Large 检测人员及手机目标，YuNet / SFace 提供人脸检测与比对，处理录像和签名观测 |
| `behavior`（可选） | Ollama + Qwen3-VL-4B-Instruct 异步行为候选；通用编排显式 profile 启动，疑似结果需复核，不计正式违规 |
| `media` | MediaMTX 接入已登记的 RTSP 监控，为节点提供内部视频流 |

通用编排保留三个服务定义，其中 `behavior` 使用可选 profile；普通 `docker compose up -d` 只启动 `vision` 和 `media`。需要同时评估行为时，另见本节的 **DSM 离线三服务编排**：它预先连接固定 Instruct 模型，启动三个服务，行为结果仍是候选。两种安装目录和启动步骤分开使用，不自动改写旧配置。

工位、离岗次数与时长、在岗统计和人员授权继续由吾码接口引擎处理，复用现有数据库和 Redis。当前视频推理节点是独立 Python 服务，由吾码接入；`Microi.Vision` 保留 .NET 视觉原子能力。

### 在吾码中连接视觉节点

公开节点 HTTP(S) 地址在**系统设置 → 开发配置 → 视觉服务地址**（`sys_config.VisionEdgePublicBase`）配置；签名值、访问密钥等敏感内容单独放在“安全与服务接入”。NAS 使用 HTTPS 中继时，平台 API 地址、租户与页面来源由服务器部署脚本写入节点私有配置，浏览器无需填写 NAS 内网 URL。

`Vision.Edge.SigningKey` 是租户与节点共享的签名秘密，已有节点必须复用原值，不能为第二台节点随意覆盖。页面出现“行为模型未配置”或行为能力关闭，表示该能力尚未启用；仍需分别检查基础人员识别、身份模型与中继状态，不能把它等同于整个服务故障。

早期本机专用安全帽诊断使用官方DAMO权重转换的自有ONNX：纯CPU2线程，4张诊断图单张约297–369ms，进程峰值约779MiB；蓝帽检出、裸头漏检，另外两张无可评价头部的图未出现帽子框。其中一张含腿部，不能算“无人”真值。两个可评价头部只检出一个，这组旧图不能充当独立验收集，当时未进入部署包。当前RC5已发行专用安全帽ROI候选，状态见下方自动更新核对；它仍未完成群晖现场和90%验收，不能由Qwen慢速推断全部视觉模型都不可运行。

### 部署前准备

目标为 Linux x86_64、rootful Docker / Compose V2。群晖先安装适用版本的 Container Manager，并确认 SSH 中能运行 `docker compose version`；以下 NAS 流程使用固定镜像内的 Python，宿主无需安装 Python。准备阶段联网下载，运行推理不调用云模型。默认三个人员/身份权重共 525,146,085 字节（约 525 MB）；显式选装 Qwen 才另外下载 3,333,461,920 字节（约 3.33 GB）。镜像、录像、转码缓存和备份另留空间。

#### 租户与私有凭据

先在当前租户安装或更新商城“视觉引擎”，准备真实 API HTTPS 来源、页面 HTTPS 来源和租户标识。由管理员通过 MCP `microi_create_my_access_key` 创建有到期日的**节点受限访问密钥**：只授予 `page:open`、`api-engine:run`，接口限定 `platform-vision-edge-relay`，表限定 `mci_vision_edge_job`，页面与回跳路径限定 `/micro-app/实际租户/microi-vision/workbench`。

节点签名值须与当前租户的 `Vision.Edge.SigningKey` 一致，由管理员通过受保护配置入口或 `microi_manage_server_private_secret` 核对。首次租户先完成签名配置；已有节点必须复用同一个值，不能安装第二台节点时覆盖。后面的脚本隐藏输入访问密钥与签名值，不将它们写入命令参数、Compose 或环境变量。Linux 输入需真实密钥，不能复制 Windows DPAPI 密文。

#### 手机直连与反向代理

手机直连 NAS 使用证书有效的 HTTPS。现场已实际验证 `https://hub.microi.net:1806` → `http://127.0.0.1:1807` → 容器 `61502` 的健康、证书、匿名鉴权与平台来源 CORS；这不代替模型精度或手机验收。通用准备器默认环回端口仍为 `61507`，不能混用。其它安装应按实际域名、端口和防火墙配置。Ollama、媒体管理端口、RTSP 凭据和节点签名均不对外暴露。

反代实际可达后，把完整 HTTPS 地址保存到普通 **系统设置 → 开发配置 → 视觉服务地址**，再在视觉页面选择“已登记节点直连”并检测。节点的当前租户、API 来源及允许的页面来源仍须正确，不能靠关闭证书校验或放宽来源解决连接失败。反代规则创建、地址保存和真实手机播放/识别应分别回读；HTTPS 中继继续作为另一个连接选项。

#### CPU 与硬件边界

**群晖 DS1821+：**官方处理器为 Ryzen V1500B，4 核 8 线程、2.2 GHz，该 SKU 没有集成 GPU；厂商公布的最大内存为 32 GB。现场安装的 48 GB 应以 DSM 识别与稳定性测试为准，不能由容量推导模型吞吐量或多路容量。[群晖规格](https://global.download.synology.com/download/Document/Hardware/ProductSpec/DiskStation/21-year/DS1821%2B/cht/Product_Spec_DS1821%2B_cht.pdf)、[AMD 型号表](https://www.amd.com/content/dam/amd/en/documents/products/embedded/ryzen/v1000-family-product-brief.pdf)

通用基础部署不运行 Qwen；DSM 离线三服务方案连接本地 Instruct 后可提交异步候选。安全帽、玩手机和可见拍摄仍没有该 NAS 的独立准确率验收，不宣称逐帧实时。人员检测不等待行为结果，行为保留原帧时刻；排队、超时、取消和未知分别记录。CPU 延迟、内存及单路覆盖率须先实测，再决定是否扩大使用；需要加速时可评估局域网 GPU 主机，全程可本地运行。[Ollama CPU 部署说明](https://docs.ollama.com/docker)

2026-11-03 的现场诊断中，修复 Ollama 只读模型目录缺少 `manifests` 后，一次蓝色安全帽候选任务运行到约 290 秒仍未产生分类结果，随后取消该任务；这不是行为识别验收通过。当前不能向 DS1821+ 承诺安全帽、玩手机或拍摄可用，更不能由内存容量推断准确率。基础人员和快速脸框须与行为模型分开验收。

### 可信公开录像时间轴的升级条件

下方编排固定到已发布并核验摘要的节点 1.9.8，不能仅替换前端就声称具备 v1.9.11 时间轴。公开对象证明从 API 8.8.8 起提供；大录像经有请求时限的网关上传、校验和登记时，应升级 API 8.8.9 及支持 `PrivateFileOperation/1` 的 MCP，使用可恢复后台任务。管理员须登记已经完成且公开回读成功的 FileServerBak H264 对象。当前商城发布链尚未投影 `ServerMinVersion` 安装门禁，须核验实际 API 版本和能力。现场 NAS 已升级至 1.9.8，但节点更新不等于录像、图库和行为已验收。部署包与辅助脚本使用下方逐字节核验过的固定下载信息，不使用浮动 latest。

正式媒体位于 FileServerBak；NAS节点只按需读取受授权对象块，用有界内存计算，不永久导入全片。时间轴首版需要已登记 HTTPS 直连，Ollama/MediaMTX仍仅内部访问。手机只播放一个视频并显示同PTS结果；固定每1秒连续分析，默认等待已分析区段，可在播放栏切换流畅预览。未知时段不计有效统计，不能延长旧框。默认单帧窗口，不把协议8帧上限当作弱CPU推荐批量。

人员推理、范围读取和行为复核必须在实际NAS分别测量；内存足够、health ready或模型已配置都不证明实时或90%准确率。历史报告、图库改名与准入核验也要分别回读，未填写录像发生时间时不判断历史邀请时段违规。

### 当前画面跟随候选（尚未正式上线）

应用 1.9.16 / 节点 1.9.9 开发候选增加 `/tracking-frames` 与独立 `VisionTrackingFrame/1`：服务器周期检测、KCF 像素跟踪与初始外观复核，前端呈现同一 JPEG 与坐标。默认采集长边最多 640、总像素最多 230400，以 200–500ms 节拍反馈调整；5fps 只是上限，新模式关闭手机 NCC 搜索/重放。完整 WebRTC 上传与同步视频回传尚未实现，也不代表原视频全帧分析。Linux/NAS、真实手机温控、连续跟随和逐项 90% 留出集仍分别待验；未合格行为继续候选或未知。仅改页面或选择下方 1.9.8 镜像不会启用此候选。

配套候选声明 `VisionTrackingBatch/1` 时，`/tracking-batches` 协议上限为 5 张/5MiB；当前客户端从 1 张起，按耗时预算最多升到 3 张，HTTP 单在途，全部阶段共用 10 槽。每张按原 PTS 显示同 JPEG 与框；满槽丢新图，缺口绑定下一实际采样，超过采集时刻 6 秒清图；局部过期不撤销另一批有效请求。不得放宽 .6 秒源间隔，或把此 HTTP 采样通路当作 WebRTC、百路容量或真机温控证明。

候选 v5 对人体/脸独立失跟在同帧真实复检；在源锚与最近有效像素均未超过 2.5 秒、当前 KCF/原外观/IoU 一对一复核均通过时，才允许新检测续接匿名轨迹，输出仍是新检测框。大近景脸按相对 ROI 采用 384 工作档，其余保留 640 档，原图摘要与坐标不改；无新检测不延长旧锚。既有整链仍暴露过连续编号重置，v5 的源码/像素回归不等于正式上线或整体精度达标。

后续候选增量对人体核心超预算保持未知、下帧复锚；普通失跟和人脸超预算仍可同图复检。身份层只复用连接，每个 HTTP 请求仍真实核验本次 Token/租户且拒绝 Cookie，不缓存权限。canvas 高精度时刻只在绘制成功后记录，清屏即撤销；候选接线、真实呈现、NAS 性能与商用精度仍分别验收，不因连接池优化承诺实时。

源码中的 CPU 候选 Dockerfile 已在 Python 启动前固定 `OPENBLAS_NUM_THREADS=1`、`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1`，限制第三方数值库线程，不属于 Microi API 业务环境变量。仅设置 `cv2.setNumThreads(1)` 不足以限制NumPy/OpenCV各自的OpenBLAS池。单例2CPU三帧对照中，保持原KCF框、NCC和250ms门，移动帧由284ms降至48ms；该结果仅为CPU方向验证，不代表NAS、真机、CUDA或整链通过。下方旧1.9.8固定编排保留原内容；RC4曾进入CPU候选通道，现已推进RC5；现场是否加载新版须按最新核对章节验收。

CUDA源码不再默认旧1.9.8基础镜像，构建方须显式传入已核验的固定CPU镜像摘要 `CPU_IMAGE`，并另验GPU依赖与运行；缺省参数被拒绝不等于摘要资格已自动验证。四张重复训练图的人员诊断亦未达交付：原图送同权重1280检出8/10，产品640/JPEG.78再送1280仅4/10且有误框。它们不是新专家盲验，不能把80%/40%或模型置信度当90%准确率，详见[视觉引擎验收边界](../system-engine/vision-engine.md)。

### 存量 CPU 镜像自动更新通道 {#vision-cpu-channel}

通用与 DSM Compose **仍保留固定1.9.8及摘要的历史完整示例**。`registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:cpu`初次接线与原1.9.8同摘要：`sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400`，作为原版回滚依据保留。下述RC2和后续RC4均是保留的历史不可变候选；2026-11-05通道已推进RC5，当前摘要和NAS待更新状态见“既有群晖的自动更新核对”，不能将通道发布推导为准确率合格。

已使用 Watchtower 的现场，可先保存当前项目与回滚摘要，再将实际 `vision` 服务镜像一次性改为 `registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:cpu`，保留原端口、挂载、私有配置和模型。原 Watchtower 命令的已有容器名单与参数按现场保留，仅追加该视觉节点的**实际容器名**；不要增加所有 `microi-vision-*` 项目，不把已停止项目自动认作垃圾。固定 `@sha256` 引用不会跟随新标签版本，不能只追加白名单而保留旧引用。

<details>
<summary>展开存量 Watchtower 最小修改示意</summary>

```yaml
# 只在原视觉项目中修改该行；其余现场配置保持。
services:
  vision:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:cpu
```

```text
原 Watchtower command 的全部已有参数与容器名  实际视觉节点容器名
```

</details>

Ollama、MediaMTX 和模型保持固定版本/摘要，不加入浮动更新名单。现场 NAS 的 `:cpu` 切换及运行已回读，Watchtower 保留原六项、仅加入实际视觉节点后重建启动。五个经过用途、归属、挂载与依赖核查的一次性旧项目及容器已删除，全部宿主目录、模型、数据与私有配置保留；原三服务项目继续常驻，不凭“已停止”批量清理。

正式商业版本仍须通过功能和独立准确率门禁；候选联调镜像须固定摘要并如实记录未验收项，不能称为商业合格版。历史同1.9.8摘要接线、RC4/RC5通道发布和现场真正加载分别留证。新安装保留本页固定编排与运维面板方案，不额外安装第二个更新器。

#### 现有节点的 RC2 跟随专项升级

2026-11-05已发布 `1.9.9-rc2`，通过生产依赖下248项回归和普通账号同帧显示专项；目标NAS、实体手机与独立准确率仍需验收。它更新现有视觉服务，不新增常驻容器。先保存原镜像和私有配置作回滚，再仅修改视觉服务镜像；其它挂载、端口和服务不变。

<details>
<summary>展开 RC2 镜像与配置增量</summary>

```yaml
# 替换现有 vision 服务的 image 行，不是可单独运行的完整编排。
image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.9-rc2@sha256:b030133e86a3ed4e5bf2f159470f6ac4b7eeee608b93df802f308c6c05cf6518
```

```json
{
  "current_person_model": "/models/yolox_s.onnx"
}
```

JSON仅为合入原 `node.json` 的新增项，不能覆盖整个原配置。保留 `face_models: "/models"` 与API、租户、签名文件路径、来源白名单及其它原值。现有DSM示例的实际挂载文件是 `runtime/private/node.nas-resume.json`，以自己Compose中映射到 `/run/config/node.json` 的源文件为准，不新建第二份猜测文件。不要打开、复制或重新生成签名密钥。

`yolox_s.onnx` 必须为35,858,002字节、SHA-256 `c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063`，加载器不匹配时拒绝启动。升级后回读 `ready`、`serverTrackingReady`、`serverTrackingBatchReady` 和 `faceDetectionReady` 全部为true，再验证应用1.9.16的实际画面。只看到 `nodeVersion=1.9.9` 不足；失败应回滚原1.9.8镜像和原配置。

</details>

#### 登记录像原生帧显示候选

后续源码候选新增 `VisionFileDisplayFrame/1`：服务器按登记对象及授权解码原生BGR帧，固定高清模型检测后，从同一帧生成小JPEG与框；手机不先缩图再送检。此能力要求 `fileFrameDisplayReady=true`，**RC2不包含这个通道，不要向RC2配置添加 `file_frame_person_model`**。它仍使用原三服务编排；模型和工作队列有上限，慢CPU按已显示的实际视频时刻推进，不贴旧框追赶隐藏的视频。

显示任务不写考勤、身份、图库或行为事实；正式历史分析继续独立运行，页面只按当前已显示PTS读取可信投影。当前原生来源为已登记H264播放件，不能称为H265原件。原生分辨率、1280输入及单帧出框都不证明90%，实际独立分项验收仍为发布前置。

#### 含人员模型的节点镜像候选

`Dockerfile.bundled`在独立模型层携带固定640人员模型及1280原生帧模型，合计约68.43MiB。权重不进Git、NuGet、应用私有源码或浏览器运行包；构建只从已校验的本机文件取字节，运行不联网下载，也不改NAS的只读模型挂载。镜像内固定路径 `/opt/microi-vision/models`，显式路径配置优先；缺省自动加载，私有节点配置 `bundled_models: "disabled"` 可关闭默认回退。JSON的null沿用旧启动器省略语义，不能作为关闭开关。

上述RC2及早期两个人员模型是保留的历史增量，不是90%验收结论。当前CPU通道已经推进RC5，包含两个默认人员模型及一个专用安全帽候选模型；实际镜像回归与通道回读已完成，NAS能力仍须另验。现有安装继续复用原三服务、`/volume1/docker/microi-vision`、签名/模型挂载及1806反代，不另开端口。手机使用和拍摄尚未通过各自专用模型验收，不能把安全帽就绪当成三项行为均可用。

### 既有群晖的自动更新核对 {#vision-nas-current-update}

2026-11-05，`cpu`通道已从历史RC4推进至不可变RC5（`1.9.9-rc5`），独立回读摘要为`sha256:ed22e1d719d97a0d23c8d704f7a939e280ad1d6c89b1da25a0244c61b6f677ca`。内置受控模型为三个：默认640人员、1280原生帧人员及专用安全帽ROI候选；沿用原三个服务、1806反代及`/volume1/docker/microi-vision`挂载，无需为这三个默认模型手工补路径。RC4、RC2及1.9.8固定示例继续作为历史/回滚依据保留。

通道推进不等于NAS已更新：2026-11-05 07:29:30 UTC现场健康仍返回1.9.8，`serverTrackingReady`、`fileFrameDisplayReady`和`helmetCandidateReady`三项新能力均未返回。前端v1.9.18已完成`ReleaseVerified`，仍为`Uncommitted`候选，正式运行入口仍是v1.9.15；必须分别验收节点更新、前端切换和真实显示，不能把任一项推导为商业达标。

既有NAS升级须同时核对两处：vision服务使用可更新的`:cpu`引用（不附`@sha256`固定摘要），Watchtower名单包含实际vision容器名。保存原项目/镜像与配置作回滚，只重建需要变更的服务，保留全部挂载和密钥；不重跑首次初始化，不删除数据卷。下面是既有项目的局部修改，完整三服务编排仍保留在下方。

<details>
<summary>展开既有 vision 镜像与 Watchtower 配置</summary>

```yaml
# 合入既有视觉项目；其余端口、挂载、配置、模型和服务保持原值。
services:
  vision:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:cpu
```

```yaml
version: '3.8'
services:
  watchtower:
    image: registry.cn-hangzhou.aliyuncs.com/microios/watchtower:latest
    container_name: watchtower
    restart: always
    privileged: true
    volumes:
      - /etc/localtime:/etc/localtime
      - /var/run/docker.sock:/var/run/docker.sock
    command: --cleanup --include-stopped --interval 10 microi-api microi-web microi-webos microi-doc mci-lsg-h5 mci-lxwb-h5 microi-vision-f482a4ce2091-vision
```

</details>

上例保留该现场原六个更新对象，仅追加有效vision容器；其它客户换为自己核实的名字。MediaMTX和可选Ollama仍固定版本，不把已停的一次性项目加入名单。Watchtower日志、实际容器镜像摘要、1806健康和普通用户能力须各自核对，不能仅凭YAML编辑器或镜像推送成功作部署回执。

专用CPU安全帽已随RC5成为可部署的实证候选，在同一视觉容器增加第三个受控模型，不另增常驻服务，也不等待Qwen。最终实际镜像完成328项Linux回归、17图kernel数值对齐、5个产品ROI场景和19项普通账号HTTP检查；这些是工程证据，不是独立准确率验收。原生人员/可信人脸附近ROI、同原帧候选及超时隔离见[视觉引擎说明](../system-engine/vision-engine.md#helmet-cpu-candidate)。NAS尚未返回新能力，手机/拍摄仍未通过；当前人员旧16图诊断召回率71.43%，各项90%尚未建立。

### 通用完整 CPU 编排（默认两个服务）

展开下方代码可复制全部三个服务定义，默认只运行其中两个。**先完成下方准备步骤**，生成模型、私有配置与 `.env` 后再启动。准备器也会生成等价的 `compose.yaml`，无需再手工粘贴一次；Container Manager 项目目录使用 `/volume1/docker/microi-vision`，项目名与 `.env` 保持一致。两个安装标识不是 API 密钥。

<details>
<summary>展开完整 CPU 编排的代码</summary>

```yaml
name: ${MICROI_VISION_PROJECT:?Run preparation first}
services:
  vision:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400
    platform: linux/amd64
    restart: unless-stopped
    labels:
      microi.vision.installation: ${MICROI_VISION_INSTALLATION:?Run preparation first}
    ports:
      - "127.0.0.1:61507:61502"
    volumes:
      - ./runtime/models:/models:ro
      - ./runtime/media:/data
      - ./runtime/private/node.json:/run/config/node.json:ro
      - ./runtime/private/streams.json:/run/config/streams.json:ro
      - ./runtime/private/signing.key:/run/secrets/signing.key:ro
      - ./runtime/private/relay.key:/run/secrets/relay.key:ro
    entrypoint: ["python", "-B", "/app/launch.py", "--config", "/run/config/node.json"]
    read_only: true
    tmpfs:
      - /tmp:size=256m
    security_opt:
      - no-new-privileges:true
    cap_drop: [ALL]
    depends_on: [media]
  behavior:
    profiles: [behavior]
    image: ollama/ollama:0.40.13@sha256:93c1376d651a9f1579ee40cc5763852f08b204466371e4bb64bca2a1d8d08e2d
    platform: linux/amd64
    restart: unless-stopped
    labels:
      microi.vision.installation: ${MICROI_VISION_INSTALLATION:?Run preparation first}
    environment:
      OLLAMA_HOST: 0.0.0.0:11434
      OLLAMA_MODELS: /models
      OLLAMA_NO_CLOUD: "true"
      OLLAMA_NOPRUNE: "true"
      OLLAMA_NUM_PARALLEL: "1"
      OLLAMA_MAX_LOADED_MODELS: "1"
      OLLAMA_KEEP_ALIVE: 1m
    volumes:
      - ./runtime/ollama-models:/models:ro
    read_only: true
    tmpfs:
      - /tmp:size=256m
      - /root/.ollama:size=16m
    security_opt:
      - no-new-privileges:true
    cap_drop: [ALL]
  media:
    image: bluenviron/mediamtx:1.21.3@sha256:a620222875948ed1a9c7706d8089a82a09bb33726e3b2cfbfddbc8959aee95dd
    platform: linux/amd64
    restart: unless-stopped
    labels:
      microi.vision.installation: ${MICROI_VISION_INSTALLATION:?Run preparation first}
    command: ["/run/config/mediamtx.yml"]
    volumes:
      - ./runtime/private/mediamtx.yml:/run/config/mediamtx.yml:ro
    read_only: true
    tmpfs:
      - /tmp:size=128m
    security_opt:
      - no-new-privileges:true
    cap_drop: [ALL]
```

</details>

节点只映射主机环回 `61507`；Ollama 和媒体服务仅编排内可访问。运行时模型只读，媒体目录按镜像 UID/GID `10001` 授予写权限，私有文件仅授予必要组读权限。群晖共享目录的继承 ACL 仍需现场核对，不能用公开整个共享目录解决权限问题。

### 五步完成通用 NAS 首次部署

#### 1. 下载准备脚本并核验

以下是通用 SSH 安装流程；使用下方 DSM 离线交付目录时不重复运行。下载到新目录，只有两项 SHA-256 均显示 `OK` 后才继续；不要将下载内容直接管道交给 Shell。准备和导入的临时 Python 容器使用 `--cpu-shares 256`，不要求 NAS 支持 CFS 硬配额。

```sh
set -eu
mkdir microi-vision-tools-1.9.8-r1
cd microi-vision-tools-1.9.8-r1
curl -fL https://microi.net/downloads/vision/prepare-nas.sh -o prepare-nas.sh
curl -fL https://microi.net/downloads/vision/import-nas.sh -o import-nas.sh
printf '%s\n' \
  '1a587343ab2d9fa9298fa52eb1d3a26b6efe71d0065b171c77bf661a7d431d91  prepare-nas.sh' \
  '81969e3629e3294e6ff2d069fb405050f33dc4e1a5094c26bf4eb01e18fa7a7b  import-nas.sh' | sha256sum -c -
```

脚本下载并逐文件核验已发布的[服务器部署包 v1.9.8-r1](https://file.microi.net/itdos/official/vision/deployment/1.9.8-r1/202611/microi-vision-server-1_9_8-r1.zip)（80,498 字节），包内含 `deploy.py`、固定模型清单、README、第三方通知和节点构建源码；13 个节点运行模块及依赖清单与已发布镜像逐字节一致。部署包 SHA-256：

```text
ada2b760476629b02711b1335887657a167bed4a9d8d7f1782ce7bfc8f664f72
```

#### 2. 准备配置和模型

`/volume1/docker` 须已存在；`/volume1/docker/microi-vision` 与 `/volume1/docker/microi-vision-installer-1.9.8-r1` 须尚未存在。脚本会依次询问 API、租户、页面来源，再隐藏输入两项凭据，下载并核对固定模型。已有安装会停止，不覆盖配置；已部署的用户应保留原目录和模型，按升级流程处理，不能直接再次运行首次安装命令。

```sh
sudo sh ./prepare-nas.sh prepare
```

准备完成后尚未启动常驻服务。仅模型下载中断、且安装配置已经通过校验时，用 `sudo sh ./prepare-nas.sh fetch-models` 继续；其它失败先保留现场排查，不删除目录后盲目重装。

部署包 1.9.8-r1 保持原 1.9.8 节点镜像，修复首次初始化时未同时创建 `runtime/ollama-models/manifests` 和 `manifests-v2` 的问题。正常运行仍只读挂载模型目录；已有安装不会由首次初始化命令覆盖。升级前应先核对实际目录与模型清单，保留 `blobs` 及两个清单目录；不能删除模型重新下载来掩盖目录缺失。

#### 3. 检查基础编排

```sh
sudo docker compose --project-directory /volume1/docker/microi-vision \
  --env-file /volume1/docker/microi-vision/.env \
  -f /volume1/docker/microi-vision/compose.yaml config --quiet && \
sudo docker compose --project-directory /volume1/docker/microi-vision \
  --env-file /volume1/docker/microi-vision/.env \
  -f /volume1/docker/microi-vision/compose.yaml config --services
```

新安装应只列出 `media` 和 `vision`，不应列出 `behavior`；此步骤只解析配置，不启动服务。若旧安装仍列出三个服务，说明它仍使用旧编排，不能覆盖用户配置后假称升级完成。默认流程无需运行 `import-nas.sh`。

#### 4. 启动两个基础服务

```sh
sudo docker compose --project-directory /volume1/docker/microi-vision \
  --env-file /volume1/docker/microi-vision/.env \
  -f /volume1/docker/microi-vision/compose.yaml config --quiet && \
sudo docker compose --project-directory /volume1/docker/microi-vision \
  --env-file /volume1/docker/microi-vision/.env \
  -f /volume1/docker/microi-vision/compose.yaml up -d
```

命令可在当前 SSH 目录执行，由 `sudo` 读取受保护的安装目录，无需普通用户先进入该目录或放宽目录权限。常驻运行只使用 `compose.yaml`，不要加入导入专用的 `compose.prepare.yaml`。

#### 5. 检查就绪并验证实际页面

```sh
sudo docker compose --project-directory /volume1/docker/microi-vision \
  --env-file /volume1/docker/microi-vision/.env \
  -f /volume1/docker/microi-vision/compose.yaml ps
curl --fail --silent --show-error http://127.0.0.1:61507/health
```

核对 `ready=true`、`identityModelReady=true`、`relayOnline=true`，且 `providers` 包含 `CPUExecutionProvider`。默认 `behaviorModelConfigured=false` 正常；只见 HTTP 200 或容器运行不能代替这些业务字段。

随后用实际手机打开原平台 HTTPS 视觉页面，验证默认手机摄像头、前后切换、暂停/后台释放，再上传私有录像检查播放、跟随框、默认全画面与可选工位。手机不连接自身的 `127.0.0.1`。持续使用的温控、真实监控接入及模型准确率分别验收。

### DSM 离线三服务编排（1.9.8） {#vision-nas-dsm}

这条路径用于已完成受控离线资料准备的 NAS：根目录固定为 `/volume1/docker/microi-vision`，实际安装在其 `deployment/` 下。它与上方通用两服务安装二选一，不对已有用户目录覆盖初始化。

1. 首次准备受控离线资料：3 个 ONNX、5 个 Ollama blob 和安装器，逐文件核验大小/SHA；已有密钥单独进入受限 `private-input/`，不进入公有 ZIP。固定 Instruct alias，不能用未知来源的同名 `qwen3-vl:4b`。
2. 在新安装根目录运行经核验的初始化器，读回完整成功回执；目录已存在或中断时先保留，按下方故障排查判断，不覆盖密钥或重新初始化。
3. 运行与当前安装回执匹配的最终化/升级工具，验证项目、配置和镜像摘要，取得固定运行 Compose 后创建常驻项目。已部署用户保留模型、私有配置和数据，只升级本安装的节点，不能重新创建一套同队列实例。

下方完整编排使用已正式发布并独立回读的 1.9.8 CPU 镜像。现场已从 1.9.7 升级至 1.9.8，原模型、私有配置、安装标识与数据保留，没有重跑首次初始化；快速脸框的有限诊断不等于行为、录像播放或准确率验收。一次性离线任务属于定向交付，不在通用 ZIP 内；没有完整材料时使用上方通用准备器。常驻编排不能独立下载模型或生成私密配置，准备回执是启动前提。

<details>
<summary>故障排查：DSM 旧内核与一次初始化中断的安全恢复</summary>

1. 受控离线资料包含原初始化包、3 个 ONNX、5 个 Ollama blob；已有密钥单独进入受限 `private-input/`，不放进公有 ZIP。模型必须逐文件校验大小与 SHA-256，固定 Instruct alias，不能改用未知来源的同名 `qwen3-vl:4b`。
2. 本次 DSM 已用兼容的 `incoming/patch-1.9.6-dsm1/compose.offline-init-dsm1.yaml` 创建初始化容器。它没有生成成功回执，第五个模型 projector 只写入 480,247,808 字节；原失败原因仍未知，不能因停止就认定 OOM，也不能清空目录重跑初始化。
3. 对这个已核实的中断点，使用 `incoming/resume-1.9.7-pre1/compose.resume.yaml` 的独立恢复任务：先核验原安装器、配置、完整模型及源文件 SHA，再逐字节比较已有前缀，仅续写这个 projector。原安装器、密钥和配置不覆写；检查根目录 `resume-attempt-*.json` 及 `offline-resume-receipt.json` 的真实成功状态。
4. 恢复回执成功后，运行 `incoming/finalize-1.9.7/compose.finalize.yaml`。它校验回执、新候选配置和模板摘要，生成 `deployment/compose.nas-1.9.7.yaml` 与 `offline-finalize-1.9.7.json`；只固定已发布镜像，不启动服务。最后才以 `deployment/` 和回执项目名创建三服务运行项目。

这些一次性任务属于定向离线交付，**不包含在上方通用服务器 ZIP 中**；未收到完整资料时使用上方通用安装，不凭文件名猜下载地址。一次性任务仅使用官方 Python 镜像、无网络和 Docker socket，只授予新安装目录所需 `CHOWN/FOWNER`；常驻服务不保留这些能力。

DSM 若报 `NanoCPUs can not be set`，说明容器请求中仍带 CFS 配额。该 NAS 的兼容编排不使用 `cpus/cpu_quota/cpu_period`。曾出现编辑器显示新值、重新打开仍载入旧 `cpus` 的情况；应退出重开核对持久化内容，必要时用独立新项目直接导入已校验 YAML，不能仅凭编辑器可见文本认定已生效。

恢复与最终化现已取得现场成功回执：8 项模型共 3,858,609,027 字节校验完成，原安装器/配置未修改，中继关闭；常驻节点随后已实际运行。原复制中断原因仍 Unknown，不归因为 OOM。这个恢复脚本只适用于它验证过的中断点，不能作为任意旧安装的通用覆盖工具。

</details>

下方为可复制的完整运行编排，供已有离线配置升级对照。两个变量须使用恢复回执中的 `project` 与 `installationId`，仅是安装标识；未完成的旧初始化不保证存在 `.env`。此前 finalizer 生成的 `compose.nas-1.9.7.yaml` 已写入实际标识，但仍固定旧镜像，不能称其为新版编排。将下方内容另存为 `compose.nas-1.9.8.yaml` 时，保留相同标识、容器名及全部挂载，仅在原项目内更新 `vision`；不创建重复项目，不重建 `behavior/media`，不启动旧 `compose.yaml` 或未固定镜像的模板。

<details>
<summary>展开 DSM 三服务完整编排（CPU、绝对路径、日志轮转）</summary>

```yaml
version: "3.8"
name: ${MICROI_VISION_PROJECT:?Use initialized project}
services:
  vision:
    container_name: ${MICROI_VISION_PROJECT:?Use initialized project}-vision
    cpu_shares: 256
    mem_limit: 4g
    memswap_limit: 4g
    pids_limit: 256
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400
    platform: linux/amd64
    restart: unless-stopped
    labels: {microi.vision.installation: "${MICROI_VISION_INSTALLATION:?Use initialized installation}"}
    ports: ["127.0.0.1:1807:61502"]
    volumes:
      - /volume1/docker/microi-vision/deployment/runtime/models:/models:ro
      - /volume1/docker/microi-vision/deployment/runtime/media:/data
      - /volume1/docker/microi-vision/deployment/runtime/private/node.nas-resume.json:/run/config/node.json:ro
      - /volume1/docker/microi-vision/deployment/runtime/private/streams.json:/run/config/streams.json:ro
      - /volume1/docker/microi-vision/deployment/runtime/private/signing.key:/run/secrets/signing.key:ro
    entrypoint: ["python", "-B", "/app/launch.py", "--config", "/run/config/node.json"]
    read_only: true
    tmpfs: ["/tmp:size=256m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
    depends_on: [media]
  behavior:
    container_name: ${MICROI_VISION_PROJECT:?Use initialized project}-behavior
    cpu_shares: 128
    mem_limit: 6g
    memswap_limit: 6g
    pids_limit: 256
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    image: ollama/ollama:0.40.13@sha256:93c1376d651a9f1579ee40cc5763852f08b204466371e4bb64bca2a1d8d08e2d
    platform: linux/amd64
    restart: unless-stopped
    labels: {microi.vision.installation: "${MICROI_VISION_INSTALLATION:?Use initialized installation}"}
    environment:
      OLLAMA_HOST: 0.0.0.0:11434
      OLLAMA_MODELS: /models
      OLLAMA_NO_CLOUD: "true"
      OLLAMA_NOPRUNE: "true"
      OLLAMA_NUM_PARALLEL: "1"
      OLLAMA_MAX_QUEUE: "1"
      OLLAMA_MAX_LOADED_MODELS: "1"
      OLLAMA_KEEP_ALIVE: 1m
    volumes: ["/volume1/docker/microi-vision/deployment/runtime/ollama-models:/models:ro"]
    read_only: true
    tmpfs: ["/tmp:size=256m", "/root/.ollama:size=16m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
  media:
    container_name: ${MICROI_VISION_PROJECT:?Use initialized project}-media
    cpu_shares: 64
    mem_limit: 256m
    memswap_limit: 256m
    pids_limit: 256
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    image: bluenviron/mediamtx:1.21.3@sha256:a620222875948ed1a9c7706d8089a82a09bb33726e3b2cfbfddbc8959aee95dd
    platform: linux/amd64
    restart: unless-stopped
    labels: {microi.vision.installation: "${MICROI_VISION_INSTALLATION:?Use initialized installation}"}
    command: ["/run/config/mediamtx.yml"]
    volumes: ["/volume1/docker/microi-vision/deployment/runtime/private/mediamtx.yml:/run/config/mediamtx.yml:ro"]
    read_only: true
    tmpfs: ["/tmp:size=128m"]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
```

</details>

`cpu_shares` 只控制争用时的相对权重，不是 CPU 使用率硬上限。保留 vision 4 GiB、behavior 6 GiB、media 256 MiB 内存上限；检测单并发、ONNX intra-op 为 4 线程、行为作业单并发，Ollama 同时只加载一个模型、最多等待一项。Ollama 单次推理线程仍自动选择，不将其描述为“限两线程”。 本次 DSM 已明确警告 `PIDs limit discarded`，因此编排保留的 `pids_limit` 在该 NAS 上没有实际强制生效；不能将其列为有效隔离保障，支持该控制器的其它宿主仍可执行此限制。[Docker 资源约束](https://docs.docker.com/engine/containers/resource_constraints/)

此恢复方案的新配置 `node.nas-resume.json` 使用 `behavior_mode=candidate`、`behavior_gpu_layers=0` 和已校验的 Instruct 摘要；模型目录在运行时只读。NAS 不挂载中继凭据，也不启动中继轮询，防止与现有节点争抢共享队列。因此此路径预期 `relayOnline=false`，与上方中继安装的健康口径不同。升级后健康须核对 `nodeVersion=1.9.8`、`ready=true`、`identityModelReady=true`、`behaviorModelConfigured=true` 和 `behaviorMode=candidate`，再验证已登录的 `/capabilities` 新时间轴/快脸能力、真实单帧检测和一个候选任务；仅配置了模型不等于模型已成功输出。

此前现场初始化恢复时已读回三服务和 1.9.7 CPU 节点的 HTTPS 健康、身份模型与 candidate 配置，这是历史诊断；同1.9.8摘要的CPU通道运行属于历史回读；当前RC5通道已推进，现场仍待按上方最新状态核对。完整检测单帧曾耗时约 20.5 秒；随后 18 次独立模型诊断测得 YuNet 63–70 ms、YOLOX-S 589–1024 ms、RF 全幅 9.89–15.61 s。YOLOX 存在真实误框/漏检，未替代默认 RF；RF 也未达到独立准确率验收。该结果不包含三模型并发、Range 解码或行为复核，不证明实时和 90%。

### 接入监控、普通 Linux 与 GPU 部署

没有监控时保留初始空清单，录像上传和手机入口仍可用。接海康等设备时，由运维在 `runtime/private/mediamtx.yml` 的 `paths` 写入实际 RTSP 来源与凭据，在 `runtime/private/streams.json` 登记同名路径、名称及授权角色/用户；保留自动生成的媒体内部读账号，内部来源为 `http://media:8888`。凭据不传给浏览器。优先配置 H.264；MediaMTX 不会自动将 H.265 转码，需要时另行配置并验收受控转码。

普通 Linux 若已有 Python 3.11+，可下载并核验同一部署包，按包内 README 使用 `deploy.py init` → `fetch-models`，然后 `docker compose up -d`；默认无需导入行为模型。CUDA 入口为 `init --provider cuda --image 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8-cuda@sha256:d3f809efe72558f40c5e31e8a763b9f4f3a3b3579eeaf8b65f843060332a7f27'`，需 NVIDIA 驱动、Container Toolkit 和 Compose 2.30+；CPU 使用上方固定摘要。不要仅替换镜像而遗漏 GPU 设备配置。接入与验收细节见[视觉引擎文档](../system-engine/vision-engine.md)及包内 README。

### 可选：下载并注册本地行为模型

仅在决定评估 Qwen 时执行，与上面的五步基础部署分开。下载和导入都不会自动启用行为判断。

<details>
<summary>展开可选 Qwen 下载与导入命令</summary>

```sh
sudo sh ./prepare-nas.sh fetch-models --include-behavior
sudo sh ./import-nas.sh
```

</details>

导入前先检查权重字节与 SHA-256，缺失或错误会停止，不启动行为服务。显式导入只启动本项目 `behavior` profile，临时允许模型目录写入，正常完成或捕获失败后检查并恢复只读；断电或强杀后，须按绝对项目路径使用主编排 `--profile behavior up -d --no-deps behavior`，并核对 `/models` 只读。固定注册官方 Instruct GGUF、视觉投影器和 `qwen3-vl-instruct` renderer，别名为 `microi-qwen3-vl:4b-instruct-hf`。`behavior-import.json` 记录真实模型摘要；**导入成功不会启用行为判断，也不是准确率回执**。导入后常驻服务才变为三个。

v1.9.5 起支持单并发异步候选任务，v1.9.8 保留这项能力并接入可信录像原帧时间轴。安全帽、手机使用和可见拍摄保留原帧时间，显示“疑似／需复核”，不计正式违规。候选评估和正式验收是两种状态；启用候选不能伪造 `Validated`，也不能将排队、超时或未知改成正常。人员定位、人脸框与工位流程不等待大模型；图库自动采集另外受当前租户管理员授权约束，详见[视觉引擎文档](../system-engine/vision-engine.md)。

### 准确率、许可与备份

预训练模型部署后即可推理，是否需要客户素材微调由场景评测决定。**通用安装默认不连接行为模型；已连接的候选复核也不代表正式验收。目前没有“全部能力在客户场景超过 90%”的交付结论。** 看不清、超时、身份不确定须保留未知；检测到手机不等于正在玩手机，普通监控无法证明是否实际按下快门，拍摄只按可见动作定义。员工人脸须授权录入，未匹配人脸不能直接断言是未获邀请的外部人员。

按独立视频/日期留出人工真值，分别验收人员、安全帽、手机使用、可见拍摄、人员授权与工位状态；每项至少 30 个正例、30 个反例、3 组独立场景，报告准确率、精确率、召回率、特异度、覆盖率及置信区间，未知保留分母。五项指标均严格超过 90% 后再宣布相应能力达标；离岗次数/时长另对照时间线，人脸另报误接受与误拒绝率。行为启用使用包内 `enable-behavior`，须提供同应用 `VisionAccuracy/1` 原始留出集、人工独立标签和导入模型摘要，工具重算 `noHelmet`、`phoneUse`、`photography` 三项，拒绝旧的一正一反汇总式回执。格式与命令见包内 README；程序检查不能替代人工真值审核，NAS CPU 参数使用 `--gpu-layers 0`。

锁定的 RF-DETR Large、SFace、官方 Qwen3-VL Instruct 为 Apache-2.0，YuNet、Ollama、MediaMTX 为 MIT，无需另购这些权重的商业授权。保留包内 `licenses/THIRD-PARTY-NOTICES.md` 及实际分发义务；镜像 FFmpeg 构建含 GPL 组件，CUDA/cuDNN 另遵守 NVIDIA 条款，不将其它受限权重替换进来。

升级前记录固定镜像摘要，停止本项目写入后备份 Compose、`.env`、`deployment.json`、整个 `runtime/` 和导入/验收回执；安装目录内 `input-secrets/` 同样按秘密管理。Ollama 必须备份整个 `runtime/ollama-models`，包括 `blobs`、`manifests` 与 `manifests-v2`。新版本验收后再替换摘要，失败恢复原编排与配套配置，保留媒体数据；不执行 `down -v` 或全局清理。

目前已验证 Linux 初始化权限、现有目录保护、编排语法，以及上述 DS1821+ 实际初始化/健康/逐模型诊断；手机温控、多路容量、行为分类及独立 90% 准确率仍未通过。

## 🔧 Docker 手动编排部署 {#docker-手动编排部署}

下面恢复各个环境的独立编排，保留原来的栏目、参数和中文注释。每个服务都可以单独保存为 `compose.yaml`，在宝塔、1Panel 的编排界面或 Linux SSH 中使用；无需先运行一键安装器。

**选择一种安装路径即可。** 已由一键安装器创建的 `microi-install-*` 服务应维护其原编排，不要再按本节创建第二套数据库。手动示例沿用原来的 `1000/1001/1306/1307` 等端口，与一键安装的 `61600` 起始端口不同。

### 手动部署方式与私有镜像登录

MySQL 可由服务器面板原生安装，也可以使用下方 Compose；Redis、MongoDB 同样按现有运维方式选择。数据库版本应由业务兼容性与支持周期决定，不能仅凭服务器高低配决定。只有创建并验证过 `microi.slice` 的 systemd 宿主才能启用编排中的共享资源池注释；群晖等 NAS 默认按容器独立运行。

历史上 Ubuntu 24 + 宝塔原生 Redis / MongoDB 曾出现安装失败或修改端口、密码后无法启动的情况。先检查具体版本与日志；需要改用 Docker 时先备份并验证恢复，确认迁移完成后再处理旧服务，不能直接卸载或删除数据。

镜像地址可替换为自己的仓库。非公开仓库先执行交互式登录，密码由 Docker 提示输入；不要把密码写入 `--password` 参数：

```bash
docker login --username '你的镜像仓库账号' registry.cn-hangzhou.aliyuncs.com
```

### 手动编排的共同准备

使用 Compose V2。独立编排之间通过同一个 Docker bridge 网络互访；先创建共享网络：

```bash
docker network inspect microi-manual >/dev/null 2>&1 || docker network create microi-manual
```

所有编排中的密码只从服务器上的私有环境文件读取，不使用文档中的固定密码。新建 `/microi/manual/private.env`，设为仅管理员可读；已有文件直接编辑，不能覆盖。下列空值必须填写，留空时 Compose 会报错停止：

<details>
<summary>展开手动编排的共同准备的代码</summary>

```dotenv
# 仅保存在服务器私有文件中，不提交到 Git、不发送到聊天。
# 密码建议使用至少 32 位随机十六进制字符，避免连接串/URI 中的特殊字符转义。
MYSQL_ROOT_PASSWORD=
REDIS_PASSWORD=
MONGO_ROOT_PASSWORD=
MINIO_ROOT_PASSWORD=
OS_CLIENT=
MYSQL_DATABASE=
# MySQL 5.7 改为 microi-mysql5.7；8.0 为 microi-mysql8.0，二选一。
MYSQL_HOST=microi-mysql8.0
MYSQL_PORT=3306
REDIS_DATABASE=5
# 浏览器可访问的 API 域名；例如 https://api.example.com
API_BASE=
# 可选服务，使用时再填写。
LIBRETRANSLATE_API_KEY=
QDRANT_API_KEY=
```

</details>

私有文件与目录权限分别为 `600`、`700`。在每个编排的目录中执行以下命令，先校验再启动；`config --quiet` 避免把展开的密码输出到终端：

```bash
docker compose --env-file /microi/manual/private.env config --quiet
docker compose --env-file /microi/manual/private.env up -d
docker compose --env-file /microi/manual/private.env ps
```

管理端口默认只绑定服务器 `127.0.0.1`，远程管理可用 SSH 隧道。API、Web、MinIO 文件端点经服务器 HTTPS 反向代理提供浏览器访问；容器互访使用服务名和内部端口。外部数据库部署应填写 API 容器实际可达的 IP/DNS，并单独配置来源限制。

API 与主数据库保留原来的 `cgroup_parent` 行，默认注释。**只有已创建并验证 `microi.slice` 的 systemd 宿主才取消注释**，并核验 Docker cgroup 驱动；`cgroupfs` 使用 `/microi.slice`。群晖 NAS 或未配置共享资源池的宿主保持注释，默认让容器独立运行，不要求创建 `microi.slice`。本页前面的共享资源池说明仍适用于满足前提的服务器；手动部署不会自动创建或计算资源池，不要把示例内存参数当成任意服务器的通用参数。其它服务不加入 API + 主数据库共享池。

公开镜像无需 Docker 登录；使用私有镜像时，通过 `docker login --password-stdin` 输入凭据。生产变更应先记录实际镜像 digest、备份数据和原编排，不用 `latest` 变化替代升级验收。

### 编排转换成一行 SSH 命令 {#compose-to-ssh}

不使用宝塔、1Panel 的编排界面时，可把下面完整脚本保存为 `一键编排生成.sh`。它保留原来的 Windows Git Bash / WSL 启动器、macOS / Linux、文件输入、交互粘贴、剪贴板及 `.txt` 命令文件功能；生成阶段不连接服务器、不启动 Docker。

Windows 请在 Git Bash / WSL 中运行，macOS / Linux 使用 Bash。粘贴模式以 `MICROI_COMPOSE_END` 单独一行结束，YAML 内部空行会保留。工具生成的是**新部署命令**：默认远端 `/microi/manual/new-project/docker-compose.yml`，已有目标文件会停止；更新已有部署应先备份并维护其原 Compose。

<details>
<summary>展开编排转换成一行 SSH 命令的代码</summary>

```bash
# 文件、远端目录、编排名、Compose 命令、服务器私有环境文件
bash 一键编排生成.sh app.yml /microi/manual/my-app compose.yaml "docker compose" /microi/manual/private.env --save --clip
```

</details>

服务器需有 `base64`、`sha256sum` 及 Compose。按“共同准备”先在服务器创建私有环境文件。无变量的独立 YAML 可把第五个参数写为 `-`。Base64 只是编码，生成命令和 `.txt` 中会包含整个 YAML；只输入引用环境变量的模板，不嵌入密码或访问密钥。文件模式会归一化末尾换行，以生成命令中的 SHA-256 验证实际传输内容，再执行 `config --quiet` 和 `up -d`。

<details>
<summary>展开完整编排生成器（保留原跨平台工具）</summary>

```bash
:<<'WIN'
@echo off
chcp 65001 2>nul
setlocal EnableDelayedExpansion
rem ════════════════════════════════════════════════════════════════
rem  Docker 编排 → 一行 SSH 命令生成器 - Windows 自动启动器
rem  自动查找 Git Bash 或 WSL 并执行此脚本
rem ════════════════════════════════════════════════════════════════
set "BASH_EXE="
if exist "%ProgramFiles%\Git\bin\bash.exe"           set "BASH_EXE=%ProgramFiles%\Git\bin\bash.exe"
if exist "%ProgramFiles(x86)%\Git\bin\bash.exe"      if not defined BASH_EXE set "BASH_EXE=%ProgramFiles(x86)%\Git\bin\bash.exe"
if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe"  if not defined BASH_EXE set "BASH_EXE=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
if exist "C:\Git\bin\bash.exe"                       if not defined BASH_EXE set "BASH_EXE=C:\Git\bin\bash.exe"
if exist "C:\msys64\usr\bin\bash.exe"                if not defined BASH_EXE set "BASH_EXE=C:\msys64\usr\bin\bash.exe"
if not defined BASH_EXE (
    for /f "delims=" %%i in ('where bash 2^>nul') do (
        echo %%i | findstr /i "System32" >nul || if not defined BASH_EXE set "BASH_EXE=%%i"
    )
)
if defined BASH_EXE goto :bash_run
where wsl >nul 2>nul
if %ERRORLEVEL% equ 0 goto :wsl_run
echo.
echo   ════════════════════════════════════════════════════════
echo   ERROR: 未找到 Git Bash 或 WSL！请安装以下任意一种:
echo     1. Git for Windows: https://git-scm.com/download/win
echo     2. WSL2: 在管理员 PowerShell 中运行 wsl --install
echo   ════════════════════════════════════════════════════════
echo.
pause
exit /b 1
:bash_run
echo   ^> Bash: !BASH_EXE!
"!BASH_EXE!" "%~f0" %*
set EC=!ERRORLEVEL!
echo.
pause
exit /b !EC!
:wsl_run
echo   ^> WSL: 执行中...
for /f "delims=" %%p in ('wsl wslpath -u "%~f0"') do set "WSLP=%%p"
wsl bash "!WSLP!" %*
set EC=!ERRORLEVEL!
echo.
pause
exit /b !EC!
WIN
#!/usr/bin/env bash
# 如果用户在 macOS/Linux 上用 `sh 一键编排生成.sh` 启动，
# 这里先切回 bash；脚本后续依赖数组、case 等 bash 特性。
if [ -z "${BASH_VERSION:-}" ]; then
    if command -v bash >/dev/null 2>&1; then
        exec bash "$0" "$@"
    fi
    printf '%s\n' "ERROR: 未找到 bash，请安装 bash 后执行: bash $0" >&2
    exit 1
fi
set +o posix 2>/dev/null || true

# ════════════════════════════════════════════════════════════════
#  Docker 编排 → 一行 SSH 命令生成器
#  把任意 docker-compose 编排文件 / 编排内容 转成可在 SSH 终端
#  直接粘贴运行的一行命令：
#      mkdir -p <目录> && echo '<b64>' | base64 -d > <目录>/<文件> \
#          && cd <目录> && <compose命令> up -d
#
#  使用场景：
#      A 电脑有编排文件 → 一键生成一行命令 → 复制粘到 B 电脑的 SSH
#      终端 → 在 C 服务器(CentOS)上一键拉起所有编排容器。
#
#  两种调用方式：
#      [1] 双击 / 无参数    → 交互模式（输入路径或粘贴内容，生成 .txt 文件）
#      [2] bash 一键编排生成.sh <编排文件> [...选项]
#                          → 命令行模式（直接输出命令到屏幕）
#
#  平台支持：
#      macOS / Linux:  bash 一键编排生成.sh [选项]
#      Windows:        在 Git Bash / WSL 执行；双击需要已配置文件关联
#                      或 Git Bash 终端中执行同样的 bash 命令
# ════════════════════════════════════════════════════════════════
set -e
set -o pipefail

# 切换到脚本所在目录（确保编排文件相对路径可用，也是生成 .txt 文件的输出目录）
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

# Windows (Git Bash / WSL) 下：异常退出也暂停等待用户确认，避免窗口一闪而过
if [[ -t 0 ]] && [[ "$OSTYPE" == "msys" || "$OSTYPE" == "cygwin" || -n "${WINDIR:-}" ]]; then
    trap 'echo ""; read -r -p "  按回车键关闭窗口..." _w' EXIT
fi

# ──────────────────────────────────────────────────────────────
# 工具函数
# ──────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

print_banner() {
    echo ""
    echo -e "${BOLD}${CYAN}╔══════════════════════════════════════════════════════════════╗${NC}"
    printf "${BOLD}${CYAN}║${NC}  ${BOLD}%-58s${NC}${BOLD}${CYAN}║${NC}\n" "$1"
    echo -e "${BOLD}${CYAN}╚══════════════════════════════════════════════════════════════╝${NC}"
    echo ""
}

print_step() {
    echo -e "  ${CYAN}▸${NC} $1"
}

print_success() {
    echo -e "  ${GREEN}[OK]${NC} $1"
}

print_fail() {
    echo -e "  ${RED}[ERR]${NC} $1" >&2
    echo ""
    echo -e "  ${RED}════════════════════════════════════════════════════════════${NC}" >&2
    echo -e "  ${RED}脚本中止！${NC}" >&2
    echo -e "  ${RED}════════════════════════════════════════════════════════════${NC}" >&2
    exit 1
}

print_warning() {
    echo -e "  ${YELLOW}[WARN]${NC} $1"
}

# 跨平台 base64 编码（Linux 用 -w0，macOS BSD base64 没有 -w）
b64_encode() {
    if echo "test" | base64 -w0 >/dev/null 2>&1; then
        base64 -w0
    else
        base64 | tr -d '\n'
    fi
}

# 跨平台复制到剪贴板
copy_to_clipboard() {
    local content=$1
    if command -v pbcopy >/dev/null 2>&1; then
        printf '%s' "$content" | pbcopy
        print_success "已复制到剪贴板 (pbcopy)"
    elif command -v xclip >/dev/null 2>&1; then
        printf '%s' "$content" | xclip -selection clipboard
        print_success "已复制到剪贴板 (xclip)"
    elif command -v wl-copy >/dev/null 2>&1; then
        printf '%s' "$content" | wl-copy
        print_success "已复制到剪贴板 (wl-copy)"
    elif command -v clip.exe >/dev/null 2>&1; then
        printf '%s' "$content" | clip.exe
        print_success "已复制到剪贴板 (clip.exe)"
    elif command -v powershell.exe >/dev/null 2>&1; then
        printf '%s' "$content" | powershell.exe -NoProfile -Command '$input | Set-Clipboard'
        print_success "已复制到剪贴板 (PowerShell Set-Clipboard)"
    else
        print_warning "未检测到任何剪贴板命令（pbcopy / xclip / wl-copy / clip.exe / powershell.exe），请手动复制"
    fi
}

# Windows 路径转 Git Bash 路径：d:\Work\a.txt → /d/Work/a.txt
# 同时把反斜杠全部转为正斜杠
normalize_path() {
    local p=$1
    # 先把所有 \ 替换为 /
    p="${p//\\//}"
    # 把盘符前缀 X: 转为 /x（小写）
    if [[ "$p" =~ ^([A-Za-z]):(/|$) ]]; then
        local drive
        drive=$(printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]')
        local rest="${p:2}"
        if [[ -n "${WSL_DISTRO_NAME:-}" ]]; then
            p="/mnt/${drive}${rest}"
        else
            p="/${drive}${rest}"
        fi
    fi
    printf '%s' "$p"
}

# ──────────────────────────────────────────────────────────────
# 核心：把内容编码并写入 gen-cmdline-<timestamp>.txt 到 SCRIPT_DIR
# 入参: $1=内容字符串  $2=源描述(用于注释)  $3=是否复制到剪贴板(true/false)
# 副作用: 创建 .txt 文件,打印命令,可选复制剪贴板
# ──────────────────────────────────────────────────────────────

# 生成器只准备新编排；不覆盖已有文件，不把 YAML 当作 Shell 执行。
# 第五个位置参数为服务器私有环境文件；无变量的独立 YAML 可显式传 -。
build_remote_command() {
    local encoded=$1 content=$2 digest target env_args=""
    [[ "$REMOTE_DIR" =~ ^/[A-Za-z0-9_./-]+$ && "$REMOTE_DIR" != / ]] || { echo '远程目录必须是明确的绝对路径' >&2; return 1; }
    [[ "/${REMOTE_DIR}/" != *'/../'* && "/${REMOTE_DIR}/" != *'/./'* ]] || return 1
    [[ "$COMPOSE_FILE" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*\.ya?ml$ ]] || { echo '编排文件名必须是单个 .yml/.yaml 文件名' >&2; return 1; }
    [[ "$COMPOSE_CMD" == 'docker compose' || "$COMPOSE_CMD" == 'docker-compose' ]] || { echo '只支持 docker compose 或 docker-compose' >&2; return 1; }
    if [[ "$ENV_FILE" != '-' ]]; then
        [[ "$ENV_FILE" =~ ^/[A-Za-z0-9_./-]+$ && "/${ENV_FILE}/" != *'/../'* && "/${ENV_FILE}/" != *'/./'* ]] || return 1
        env_args="--env-file '$ENV_FILE' "
    fi
    if command -v sha256sum >/dev/null 2>&1; then
        digest=$(printf '%s' "$content" | sha256sum | awk '{print $1}')
    else
        digest=$(printf '%s' "$content" | shasum -a 256 | awk '{print $1}')
    fi
    [[ "$digest" =~ ^[a-f0-9]{64}$ ]] || return 1
    target="${REMOTE_DIR}/${COMPOSE_FILE}"
    printf '%s' "umask 077 && mkdir -p -- '$REMOTE_DIR' && test ! -e '$target' && test ! -L '$target' && (set -C; printf '%s' '$encoded' | base64 -d > '$target') && printf '%s  %s\n' '$digest' '$target' | sha256sum -c - && cd -- '$REMOTE_DIR' && $COMPOSE_CMD ${env_args}-f '$COMPOSE_FILE' config --quiet && $COMPOSE_CMD ${env_args}-f '$COMPOSE_FILE' up -d"
}

generate_sh_file() {
    local content=$1
    local source_desc=$2
    local copy_clip=${3:-false}

    local content_len
    content_len=$(printf '%s' "$content" | wc -c | tr -d ' ')
    local timestamp
    timestamp="$(date +%Y%m%d-%H%M%S)-$$"
    local output_file="${SCRIPT_DIR}/gen-cmdline-${timestamp}.txt"

    # Base64 编码（用 printf 确保不加末尾换行）
    local b64
    b64=$(printf '%s' "$content" | b64_encode)
    local b64_len=${#b64}

    # 拼成最终一行命令（base64 用单引号包裹）
    local cmd
    cmd=$(build_remote_command "$b64" "$content") || return 1
    local cmd_len=${#cmd}

    # 写入新的 .txt 文件（纯文本，方便用记事本/VSCode 直接打开）
    cat > "$output_file" <<HEADER
# ════════════════════════════════════════════════════════════════
#  一行 SSH 命令 - 由 一键编排生成.sh 自动生成
#  生成时间:  $(date '+%Y-%m-%d %H:%M:%S')
#  源:        ${source_desc}
#  内容字节:  ${content_len}
#  Base64:    ${b64_len} 字符
#  写入远程:  ${REMOTE_DIR}/${COMPOSE_FILE}
#  启动命令:  ${COMPOSE_CMD} up -d
#  文件路径:  ${output_file}
# ════════════════════════════════════════════════════════════════
#
#  用法 (任选其一):
#    1) 在 B 电脑的 SSH 终端(C 服务器)直接粘贴下面这一行命令
#    2) 在 A 电脑执行: cat 此文件 | ssh root@C服务器
#    3) 用文本编辑器打开此文件,复制下面这一行命令

${cmd}
HEADER

    # 显示信息
    echo ""
    echo -e "${BOLD}${GREEN}================ 一行 SSH 命令 (复制后粘到 B 电脑 SSH 终端) ================${NC}"
    echo ""
    echo "$cmd"
    echo ""
    echo -e "${BOLD}${GREEN}================ 信息 ================${NC}"
    echo "  源:        $source_desc"
    echo "  内容字节:  $content_len"
    echo "  Base64:    $b64_len 字符"
    echo "  命令总长:  $cmd_len 字符"
    echo "  写入远程:  ${REMOTE_DIR}/${COMPOSE_FILE}"
    echo "  启动命令:  ${COMPOSE_CMD} up -d"
    echo ""
    echo -e "${BOLD}${YELLOW}📁 已生成可重复使用的命令文件:${NC}"
    echo -e "  ${BOLD}${output_file}${NC}"
    echo ""
    echo -e "  💡 以后想再次部署,直接用文本编辑器打开该文件,复制里面那一行命令粘到 SSH 终端即可。"
    echo ""

    if [ "$copy_clip" = true ]; then
        copy_to_clipboard "$cmd"
    fi
}

# ──────────────────────────────────────────────────────────────
# 交互模式（双击 / 无参数 / -i）
# ──────────────────────────────────────────────────────────────
interactive_mode() {
    print_banner "Docker 编排 → 一行 SSH 命令生成器  [交互模式]"

    echo "  请选择输入方式:"
    echo ""
    echo "    [1] 输入编排文件路径 (支持绝对/相对路径)"
    echo "    [2] 直接粘贴编排内容 (YAML 多行,以 MICROI_COMPOSE_END 单独一行结束)"
    echo ""
    echo -n "  请输入选项 [1/2] (直接回车 = 1): "
    IFS= read -r choice
    choice="${choice:-1}"

    case "$choice" in
        2)
            # ─── 内容粘贴模式 ───
            echo ""
            echo "  ┌──────────────────────────────────────────────────────────────┐"
            echo "  │ 请粘贴 docker-compose 编排内容 (YAML)                        │"
            echo "  │ 粘贴完成后,单独输入 MICROI_COMPOSE_END 即可结束           │"
            echo "  └──────────────────────────────────────────────────────────────┘"
            echo ""
            local content=""
            local line_count=0
            local first_line=1
            while IFS= read -r line; do
                # 明确终止标记；保留 YAML 中的空行
                if [ "$line" = MICROI_COMPOSE_END ]; then
                    break
                fi
                first_line=0
                # 保留正文中的空行；只以明确结束标记退出
                if [ $line_count -eq 0 ]; then
                    content="$line"
                else
                    content="$content"$'\n'"$line"
                fi
                line_count=$((line_count + 1))
            done

            if [ -z "$content" ]; then
                print_fail "未粘贴任何编排内容"
            fi

            echo ""
            print_success "已接收编排内容 (${#content} 字符, $line_count 行)"

            # 可选复制
            echo -n "  是否同时复制生成的命令到剪贴板? [y/N]: "
            IFS= read -r copy_choice
            local want_clip=false
            [[ "$copy_choice" =~ ^[Yy]$ ]] && want_clip=true

            generate_sh_file "$content" "直接粘贴的编排内容 (${line_count} 行)" "$want_clip"
            ;;

        *)
            # ─── 文件路径模式 ───
            echo ""
            echo "  请输入编排文件路径 (支持 Windows 路径 d:\\... 或 POSIX 路径 /d/...):"
            echo ""
            echo -e "  ${DIM}提示: 当前目录 = ${SCRIPT_DIR}${NC}"
            echo -e "  ${DIM}      相对路径示例: ./程序编排.txt  或  程序编排.txt${NC}"
            echo ""
            echo -n "  文件路径: "
            IFS= read -r file_path

            if [ -z "$file_path" ]; then
                print_fail "未输入文件路径"
            fi

            # 去掉首尾空白与可能附带的引号
            file_path="${file_path#"${file_path%%[![:space:]]*}"}"  # 去前导空格
            file_path="${file_path%"${file_path##*[![:space:]]}"}"  # 去尾部空格
            file_path="${file_path%\"}"  # 去尾部引号
            file_path="${file_path#\"}"  # 去前导引号

            # 路径规范化: Windows 路径转 Git Bash 风格
            local normalized
            normalized=$(normalize_path "$file_path")

            # 多候选位置尝试解析(用户输入相对路径时,智能匹配)
            local resolved=""
            if [[ "$normalized" =~ ^/ ]] || [[ "$normalized" =~ ^[A-Za-z]: ]]; then
                # 绝对路径,直接用
                [ -f "$normalized" ] && resolved="$normalized"
            else
                # 相对路径,按顺序尝试以下候选位置,哪个能找到就用哪个:
                local -a candidates=(
                    "$normalized"                          # 1) 原值(纯文件名,依赖 CWD)
                    "${SCRIPT_DIR}/${normalized}"          # 2) 脚本所在目录(最常见,用户双击时)
                    "$(pwd)/${normalized}"                 # 3) 当前工作目录
                    "${SCRIPT_DIR}/../${normalized}"       # 4) 脚本的父目录(可能在 ToDesk 上层)
                    "${SCRIPT_DIR}/../../${normalized}"     # 5) 上两级目录
                    "${HOME:-}/${normalized}"               # 6) 用户 HOME 目录
                )
                for cand in "${candidates[@]}"; do
                    if [ -f "$cand" ]; then
                        resolved="$cand"
                        break
                    fi
                done
                [ -z "$resolved" ] && resolved="${SCRIPT_DIR}/${normalized}"
            fi

            if [ -z "$resolved" ] || [ ! -f "$resolved" ]; then
                echo ""
                echo "  ${RED}[ERR]${NC} 文件不存在: $file_path"
                echo ""
                echo "  已尝试解析为以下路径,均未找到文件:"
                echo "    - $file_path (原始输入)"
                echo "    - ${normalized} (规范化后)"
                if [[ ! "$normalized" =~ ^/ ]] && [[ ! "$normalized" =~ ^[A-Za-z]: ]]; then
                    echo "    - ${SCRIPT_DIR}/${normalized}  (脚本目录)"
                    echo "    - $(pwd)/${normalized}  (当前目录)"
                    echo "    - ${SCRIPT_DIR}/../${normalized}  (上级目录)"
                    echo "    - ${HOME:-}/${normalized}  (HOME)"
                fi
                echo ""
                echo "  当前工作目录: $(pwd)"
                echo "  脚本目录:     ${SCRIPT_DIR}"
                echo ""
                echo "  提示:"
                echo "    1) 直接粘贴文件的完整绝对路径(Windows 路径可: d:\\... 或 /d/...)"
                echo "    2) 确认文件名拼写正确,以及文件确实存在"
                echo "    3) 或者选 [2] 直接粘贴编排内容"
                echo ""
                exit 1
            fi

            local file_size
            file_size=$(wc -c < "$resolved" | tr -d ' ')
            print_success "编排文件: $resolved (${file_size} 字节)"

            # 读取文件内容
            local content
            content=$(cat "$resolved")

            # 可选复制
            echo -n "  是否同时复制生成的命令到剪贴板? [y/N]: "
            IFS= read -r copy_choice
            local want_clip=false
            [[ "$copy_choice" =~ ^[Yy]$ ]] && want_clip=true

            generate_sh_file "$content" "文件: $normalized (${file_size} 字节)" "$want_clip"
            ;;
    esac
}

# ──────────────────────────────────────────────────────────────
# 帮助信息
# ──────────────────────────────────────────────────────────────
print_usage() {
    cat <<EOF

${BOLD}用法:${NC}
  bash 一键编排生成.sh                       [交互模式: 输入路径或粘贴内容]
  bash 一键编排生成.sh <编排文件> [...选项]  [命令行模式]

${BOLD}位置参数 (命令行模式):${NC}
  <编排文件>       必填。要转换的 docker-compose 编排文件路径。
  [远程目录]       可选。远程服务器目标目录，默认 /microi/manual/new-project。
  [compose文件名]  可选。远程服务器上落地的文件名，默认 docker-compose.yml。
  [compose命令]    可选。远程服务器上的 compose 命令，默认 docker compose。

${BOLD}选项 (放任意位置):${NC}
  -i, --interactive   强制进入交互模式。
  [私有环境文件]      第五个位置参数，默认 /microi/manual/private.env；无变量 YAML 可传 -。
  --save              同时把生成的一行命令保存为 .txt 文件到本脚本同目录。
  --clip              复制到剪贴板。
  -h, --help          显示帮助。

${BOLD}典型示例:${NC}
  # 1) 无参数 → 交互模式；Windows 请先打开 Git Bash / WSL
  bash 一键编排生成.sh

  # 2) 命令行: 转换编排文件
  bash 一键编排生成.sh 程序编排.txt

  # 3) 命令行 + 自定义参数 + 保存 + 复制
  bash 一键编排生成.sh app.yml /opt/app docker-compose.yml "docker compose" --save --clip

  # 4) 强制交互
  bash 一键编排生成.sh -i
EOF
}

# ──────────────────────────────────────────────────────────────
# 主入口
# ──────────────────────────────────────────────────────────────
# 先解析选项
FORCE_INTERACTIVE=false
SAVE_TO_FILE=false
COPY_CLIP=false
POSITIONAL=()

for arg in "$@"; do
    case "$arg" in
        -h|--help)
            print_usage
            exit 0
            ;;
        -i|--interactive)
            FORCE_INTERACTIVE=true
            ;;
        --save)
            SAVE_TO_FILE=true
            ;;
        --clip)
            COPY_CLIP=true
            ;;
        *)
            POSITIONAL+=("$arg")
            ;;
    esac
done

# 默认参数 (远端目录 / compose 文件名 / compose 命令)
REMOTE_DIR="${POSITIONAL[1]:-/microi/manual/new-project}"
COMPOSE_FILE="${POSITIONAL[2]:-docker-compose.yml}"
COMPOSE_CMD="${POSITIONAL[3]:-docker compose}"
ENV_FILE="${POSITIONAL[4]:-/microi/manual/private.env}"

# 决定模式
if [ "$FORCE_INTERACTIVE" = true ] || [ ${#POSITIONAL[@]} -eq 0 ]; then
    # ── 交互模式 ──
    interactive_mode
else
    # ── 命令行模式 ──
    FILE="${POSITIONAL[0]}"

    # 路径规范化
    FILE=$(normalize_path "$FILE")
    if [[ ! "$FILE" =~ ^/ ]] && [[ ! "$FILE" =~ ^[A-Za-z]: ]]; then
        FILE="${SCRIPT_DIR}/${FILE}"
    fi

    if [ ! -f "$FILE" ]; then
        print_banner "Docker 编排 → 一行 SSH 命令生成器  [命令行模式]"
        print_fail "找不到编排文件: ${POSITIONAL[0]}\n  解析后路径: $FILE"
    fi

    FILE_BYTES=$(wc -c < "$FILE" | tr -d ' ')
    print_banner "Docker 编排 → 一行 SSH 命令生成器  [命令行模式]"
    print_step "读取编排文件: $FILE"
    print_success "编排文件: $FILE (${FILE_BYTES} 字节)"

    print_step "Base64 编码中..."
    CONTENT=$(cat "$FILE")
    B64=$(printf '%s' "$CONTENT" | b64_encode)
    B64_LEN=${#B64}
    print_success "Base64 长度: $B64_LEN"

    # 拼成最终一行命令
    CMD=$(build_remote_command "$B64" "$CONTENT") || exit 1
    CMD_LEN=${#CMD}

    echo ""
    echo -e "${BOLD}${GREEN}================ 一行 SSH 命令 (复制后粘到 B 电脑 SSH 终端) ================${NC}"
    echo ""
    echo "$CMD"
    echo ""
    echo -e "${BOLD}${GREEN}================ 信息 ================${NC}"
    echo "  编排文件:    $FILE"
    echo "  文件字节:    $FILE_BYTES"
    echo "  Base64 长度: $B64_LEN"
    echo "  命令总长度:  $CMD_LEN"
    echo "  写入远程:    ${REMOTE_DIR}/${COMPOSE_FILE}"
    echo "  启动命令:    ${COMPOSE_CMD} up -d"
    echo ""

    if [ "$COPY_CLIP" = true ]; then
        copy_to_clipboard "$CMD"
    fi

    if [ "$SAVE_TO_FILE" = true ]; then
        generate_sh_file "$CONTENT" "文件: $FILE (${FILE_BYTES} 字节)" "$COPY_CLIP"
    fi
fi

# Windows (Git Bash / WSL) 下：正常结束时也给用户看一眼结果再关闭窗口
if [[ -t 0 ]] && [[ "$OSTYPE" == "msys" || "$OSTYPE" == "cygwin" || -n "${WINDIR:-}" ]]; then
    echo ""
    read -r -p "  按回车键关闭窗口..." _w
fi
```

</details>

### 1️⃣ 安装 MySQL

::: tip 推荐
推荐使用服务器面板进行**原生安装 MySQL**。
:::

::: danger Ubuntu 24 + MySQL 8.0 注意
使用宝塔面板在 Ubuntu 24 上原生安装的 MySQL 8.0，可能遇到修改 3306 端口为其它端口后无法启动的问题，先检查实际日志和监听配置；保留 3306 时仍需核对冲突和来源限制。
:::

**安装后操作：**

1. 按服务器内存、现有业务与并发预算调整数据库配置
2. 新数据目录初始化前，在 `[mysqld]` 中设置 `lower_case_table_names = 1`；不要对已有 MySQL 8.0 数据目录直接更改大小写规则
3. 尝试使用服务器面板的数据库管理进行还原数据库

::: warning 还原数据库失败？
若面板还原失败（如视图之间存在关联 SQL），可使用 Navicat 的**数据传输**功能，并核对表、视图及导入错误。若遇到视图关联问题，请依次单个还原视图。
:::

还原数据库仅用于经过确认的新空库或独立恢复副本。已运行客户库不要重新导入；系统名称、主租户连接、Redis、文件存储与任务启用状态应按当前租户逐项核验。此处不再给出无 WHERE 条件的整表 UPDATE，以免把客户的全部租户或定时任务一起改掉。

还原后先核对下面各项，避免把模板连接带进生产：

| 原手写资料中的操作 | 当前做法 |
| --- | --- |
| `sys_config.SysTitle`、API / 文件访问地址 | 在目标系统设置中修改并回读，浏览器验证地址可达 |
| `sys_osclients.OsClient/ClientName`、数据库、Redis 与文件存储 | 只维护目标租户；主租户数据库与 Redis 启动连接遵守 API 十项白名单，子租户从 SaaS 配置读取 |
| 暂停恢复库中的任务 | 独立恢复副本启动前检查 `diy_schedule_job.Status` 与 `microi_job_triggers.TRIGGER_STATE`，由管理员按明确任务清单暂停，避免恢复后向外部系统重复执行 |
| 管理员密码、角色与业务数据 | 自定义恢复库保留原值；不能把标准空库凭据或全表 UPDATE 应用到客户库 |

```bash
# 使用实际容器名；密码在提示中输入，不写在命令参数中。
docker exec -it microi-mysql8.0 mysql -u root -p
```

```sql
-- 进入经过确认的恢复库后，只读核验，不能把示例库名直接用于生产。
SHOW DATABASES;
USE `你的恢复库名`;
SELECT Id, SysTitle FROM sys_config;
SELECT Id, OsClient, ClientName FROM sys_osclients;
```

下方 MySQL 配置保留原来的 **16 GiB、4 核、SSD 示例**。`innodb_buffer_pool_size=5120M` 等值不能原样用于低内存 NAS；先按资源预算调整，再创建空数据目录。MySQL 5.7 与 8.0 二选一，存量数据库版本升级另做备份与兼容验证，不能共用数据目录。

#### MySQL 5.7 编排

先把下方 `microi_mysql.cnf` 保存为宿主机普通文件 `/microi/mysql5.7/config/microi_mysql.cnf`，再启动；路径不存在时不能让 Docker 自动把它创建成目录。

::: tip 配置建议
请按现有数据库兼容要求选择 5.7 或 8.0；下面的内存参数专指 16 GiB 示例。
:::
<details>
<summary>展开MySQL 5.7 编排的代码</summary>

```yaml
version: '3.8'
services:
  microi-mysql5.7:
    image: registry.cn-hangzhou.aliyuncs.com/microios/mysql:5.7
    container_name: microi-mysql5.7
    restart: always
    # 仅已创建并验证共享资源池的宿主取消注释；群晖 NAS 默认不启用。
    # cgroup_parent: "${MICROI_CGROUP_PARENT:-microi.slice}"
    tty: true
    stdin_open: true
    ports:
      - "127.0.0.1:1306:3306"
    environment:
      - MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD:?请在私有环境文件填写MySQL密码}
      - MYSQL_TIME_ZONE=Asia/Shanghai
    volumes:
      - /microi/mysql5.7/data:/var/lib/mysql
      - /microi/mysql5.7/config/microi_mysql.cnf:/etc/mysql/conf.d/microi_mysql.cnf
    logging:
      options:
        max-size: 10m
        max-file: "10"

networks:
  default:
    name: microi-manual
    external: true
```

</details>

MySQL 5.7 数据库配置文件 `microi_mysql.cnf`：
<details>
<summary>展开 MySQL 配置文件</summary>

```ini
[mysqld]
# Microi 自适应配置：RAM=16384MB, physical=4, logical=4, disk=ssd
lower_case_table_names = 1
character_set_server = utf8mb4
collation_server = utf8mb4_unicode_ci
max_allowed_packet = 512M
skip_name_resolve = ON
sql_mode = ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION

# 连接与表缓存（此 16GiB 示例推荐 500；低内存按预算降级，最高 800）
max_connections = 500
max_connect_errors = 100000
thread_cache_size = 32
table_open_cache = 1024

# 全局内存；每连接缓冲保持保守值，避免高并发 OOM
innodb_buffer_pool_size = 5120M
innodb_log_buffer_size = 64M
key_buffer_size = 64M
tmp_table_size = 64M
max_heap_table_size = 64M
sort_buffer_size = 512K
read_buffer_size = 512K
read_rnd_buffer_size = 512K
join_buffer_size = 512K
thread_stack = 512K

# 按物理核心与 SSD/HDD 自动调节的 InnoDB I/O
innodb_buffer_pool_instances = 5
innodb_log_file_size = 320M
innodb_log_files_in_group = 2
innodb_io_capacity = 2000
innodb_io_capacity_max = 4000
innodb_flush_method = O_DIRECT
innodb_flush_neighbors = 0
innodb_read_io_threads = 4
innodb_write_io_threads = 4
innodb_purge_threads = 2
innodb_adaptive_flushing = ON

# 默认采用安全持久化；不要为降低资源占用而牺牲事务一致性
innodb_flush_log_at_trx_commit = 1
sync_binlog = 1
innodb_doublewrite = 1
log_bin_trust_function_creators = ON
performance_schema = ON
query_cache_type = 0
query_cache_size = 0
```

</details>

---

#### MySQL 8.0 编排

先把下方 `microi_mysql8.0.cnf` 保存为宿主机普通文件 `/microi/mysql8.0/config/microi_mysql8.0.cnf`，再启动；路径不存在时不能让 Docker 自动把它创建成目录。

::: tip 配置建议
请按数据库兼容要求选择版本；新建环境和存量升级分别验收。
:::
<details>
<summary>展开MySQL 8.0 编排的代码</summary>

```yaml
version: '3.8'
services:
  microi-mysql8.0:
    image: registry.cn-hangzhou.aliyuncs.com/microios/mysql:8.0
    container_name: microi-mysql8.0
    restart: always
    # 仅已创建并验证共享资源池的宿主取消注释；群晖 NAS 默认不启用。
    # cgroup_parent: "${MICROI_CGROUP_PARENT:-microi.slice}"
    tty: true
    stdin_open: true
    ports:
      - "127.0.0.1:1307:3306"
    environment:
      - MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD:?请在私有环境文件填写MySQL密码}
      - MYSQL_TIME_ZONE=Asia/Shanghai
    volumes:
      - /microi/mysql8.0/data:/var/lib/mysql
      - /microi/mysql8.0/config/microi_mysql8.0.cnf:/etc/mysql/conf.d/microi_mysql8.0.cnf
    logging:
      options:
        max-size: 10m
        max-file: "10"

networks:
  default:
    name: microi-manual
    external: true
```

</details>

MySQL 8.0 数据库配置文件 `microi_mysql8.0.cnf`：
<details>
<summary>展开 MySQL 配置文件</summary>

```ini
[mysqld]
# Microi 自适应配置：RAM=16384MB, physical=4, logical=4, disk=ssd
lower_case_table_names = 1
character_set_server = utf8mb4
collation_server = utf8mb4_unicode_ci
max_allowed_packet = 512M
skip_name_resolve = ON
sql_mode = ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION

# 连接与表缓存（此 16GiB 示例推荐 500；低内存按预算降级，最高 800）
max_connections = 500
max_connect_errors = 100000
thread_cache_size = 32
table_open_cache = 1024

# 全局内存；每连接缓冲保持保守值，避免高并发 OOM
innodb_buffer_pool_size = 5120M
innodb_log_buffer_size = 64M
key_buffer_size = 64M
tmp_table_size = 64M
max_heap_table_size = 64M
sort_buffer_size = 512K
read_buffer_size = 512K
read_rnd_buffer_size = 512K
join_buffer_size = 512K
thread_stack = 512K

# 按物理核心与 SSD/HDD 自动调节的 InnoDB I/O
innodb_buffer_pool_instances = 5
innodb_log_file_size = 320M
innodb_log_files_in_group = 2
innodb_io_capacity = 2000
innodb_io_capacity_max = 4000
innodb_flush_method = O_DIRECT
innodb_flush_neighbors = 0
innodb_read_io_threads = 4
innodb_write_io_threads = 4
innodb_purge_threads = 2
innodb_adaptive_flushing = ON

# 默认采用安全持久化；不要为降低资源占用而牺牲事务一致性
innodb_flush_log_at_trx_commit = 1
sync_binlog = 1
innodb_doublewrite = 1
log_bin_trust_function_creators = ON
performance_schema = ON
default_authentication_plugin = mysql_native_password
```

</details>

---

### 3️⃣ Redis 编排

::: warning 注意
编排中两处密码引用同一个 `REDIS_PASSWORD`，与 API 的 Redis 密码保持一致。
:::

一键安装、吾码面板新装及下方手动编排均关闭自动 RDB 定时快照，使用 AOF 每秒刷盘并由 `/data` 持久卷恢复。AOF 文件仍会自动重写。需要独立备份的环境应按维护窗口制定备份和恢复验证计划。

平台 API 和 Web 镜像升级会保留已有 Redis 编排。若升级后仍出现大量磁盘写入，请分别核对 API 的版本以及运行中 Redis 的 RDB 快照计数和 AOF 状态。

已有 Redis 应先核对 `CONFIG GET save appendonly appendfsync`、`INFO persistence` 和 `/data` 的挂载。只有 AOF 已启用且最近写入状态正常时，才可用 `CONFIG SET save ""` 在线关闭自动快照。再将 `--save ""` 保存到实际启动 Redis 的编排或配置，避免重建后恢复旧策略。切换前保存原配置和 `save` 值，切换后核对新配置、AOF 写入状态与正常业务请求。使用独立备份策略的实例继续按原恢复要求执行。

<details>
<summary>展开3️⃣ Redis 编排的代码</summary>

```yaml
version: '3.8'
services:
  microi-redis:
    image: registry.cn-hangzhou.aliyuncs.com/microios/redis:7.4.2
    container_name: microi-redis
    volumes:
      - /etc/localtime:/etc/localtime
      - /usr/share/fonts:/usr/share/fonts
      - /microi/redis/data:/data
    environment:
      - REDIS_PASSWORD=${REDIS_PASSWORD:?请在私有环境文件填写Redis密码}
    ports:
      - "127.0.0.1:1379:6379"
    command:
      - redis-server
      - "--requirepass"
      - "${REDIS_PASSWORD:?请在私有环境文件填写Redis密码}"
      - "--maxmemory"
      - "2gb"            # Redis 自身的缓存上限；不计入 API + 主数据库共享池
      - "--maxmemory-policy"
      - "allkeys-lru"
      - "--timeout"
      - "300"
      - "--tcp-keepalive"
      - "300"
      - "--tcp-backlog"
      - "511"
      - "--maxclients"
      - "10000"
      - "--loglevel"
      - "notice"
      - "--databases"
      - "16"
      - "--save"
      - ""
      - "--stop-writes-on-bgsave-error"
      - "no"
      - "--rdbcompression"
      - "yes"
      - "--rdbchecksum"
      - "yes"
      - "--dbfilename"
      - "dump.rdb"
      - "--appendonly"
      - "yes"
      - "--appendfilename"
      - "appendonly.aof"
      - "--appendfsync"
      - "everysec"
      - "--no-appendfsync-on-rewrite"
      - "no"
      - "--auto-aof-rewrite-percentage"
      - "100"
      - "--auto-aof-rewrite-min-size"
      - "64mb"
      - "--aof-load-truncated"
      - "yes"
      - "--aof-use-rdb-preamble"
      - "yes"
      - "--lua-time-limit"
      - "5000"
      - "--lazyfree-lazy-eviction"
      - "no"
      - "--lazyfree-lazy-expire"
      - "no"
      - "--lazyfree-lazy-server-del"
      - "no"
      - "--replica-lazy-flush"
      - "no"
      - "--slowlog-log-slower-than"
      - "10000"
      - "--slowlog-max-len"
      - "128"
      - "--hz"
      - "10"
      - "--dynamic-hz"
      - "yes"
      - "--aof-rewrite-incremental-fsync"
      - "yes"
      - "--rdb-save-incremental-fsync"
      - "yes"
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"
    restart: always
    tty: true
    stdin_open: true

networks:
  default:
    name: microi-manual
    external: true
```

</details>


---

### 4️⃣ MongoDB 编排

::: warning 注意
在私有环境文件填写随机强密码；首次初始化后，修改环境变量不会自动修改已有数据库帐号密码。
:::

MongoDB 的数据文件、索引、日志和连接共享文件描述符上限。若容器反复重启且 WiredTiger 报
`Too many open files`，先核对实际 `mongod` 进程的 `Max open files`、已打开文件数和重启次数。
新安装显式设置 `nofile` 的软硬上限为 `64000`。存量部署请备份原编排，在现有 MongoDB 服务上补同样的
`ulimits`，校验编排后使用原镜像和数据卷只重建该服务。重建后检查 `/proc/1/limits`（`mongod` 为 PID 1
时）、数据库 `ping`，并在自然业务流量下核对重启计数和日志队列积压。只重启旧容器会沿用旧的上限。

<details>
<summary>展开4️⃣ MongoDB 编排的代码</summary>

```yaml
version: '3.8'
services:
  microi-mongodb:
    image: registry.cn-hangzhou.aliyuncs.com/microios/mongo:latest
    container_name: microi-mongodb
    restart: always
    ulimits:
      nofile:
        soft: 64000
        hard: 64000
    tty: true
    stdin_open: true
    ports:
      - "127.0.0.1:1017:27017"
    environment:
      - MONGO_INITDB_ROOT_USERNAME=root
      - MONGO_INITDB_ROOT_PASSWORD=${MONGO_ROOT_PASSWORD:?请在私有环境文件填写MongoDB密码}
    volumes:
      - /microi/mongodb/data:/data/db
      - /etc/localtime:/etc/localtime
      - /usr/share/fonts:/usr/share/fonts
    logging:
      options:
        max-size: 10m
        max-file: "10"

networks:
  default:
    name: microi-manual
    external: true
```

</details>

---

### 5️⃣ MinIO 编排

::: warning 使用私有环境文件中的随机强密码
:::

| 端口 | 说明 |
| :--: | ---- |
| 1011 (9001) | MinIO 后台管理面板，安装后需添加公有桶 `mci-public`（按业务需要仅开放匿名下载）和私有桶 `mci-private` |
| 1010 (9000) | Endpoint 端口，用于 SaaS 引擎配置 EndPoint，如 `192.168.31.199:1010` |

::: danger MinIO 反向代理注意
保留 `proxy_set_header Host $http_host`，并验证签名 URL 的协议、主机和端口一致。OSS、CDN、负载均衡也需按实际签名规则验证，详见本页“MinIO 注意事项”。
:::
<details>
<summary>展开5️⃣ MinIO 编排的代码</summary>

```yaml
version: '3.8'
services:
  microi-minio:
    image:  registry.cn-hangzhou.aliyuncs.com/microios/minio:latest
    container_name: microi-minio
    volumes:
      - /etc/localtime:/etc/localtime
      - /usr/share/fonts:/usr/share/fonts
      - /microi/minio/data:/data
      - /microi/minio/config:/root/.minio
    environment:
      - MINIO_ROOT_USER=root
      - MINIO_ROOT_PASSWORD=${MINIO_ROOT_PASSWORD:?请在私有环境文件填写MinIO密码}
    command: server /data --console-address ":9001"
    ports:
      - "127.0.0.1:1010:9000"
      - "127.0.0.1:1011:9001"
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"
    restart: always
    tty: true
    stdin_open: true

networks:
  default:
    name: microi-manual
    external: true
```

</details>

---

### 6️⃣ 低代码平台程序编排（Api + Web）

::: tip 说明
- 请将所有参数修改为实际参数，以下镜像均为公开开源版镜像
- `microi-client` 编排的 `OsClient` 可不指定，默认为空（SaaS 模式）
- API 容器只允许下面十个启动引导配置：`OsClient`、`OsClientType`、`OsClientNetwork`、`OsClientDbType`、`OsClientDbConn`、`OsClientRedisHost`、`OsClientRedisPort`、`OsClientRedisPwd`、`OsClientRedisDataBase`、`OsClientDbMongoConn`。其它后端运行参数统一在主租户 SaaS 引擎中动态维护，不要再增加 `MICROI_*` 或自定义 `AppSettings` 环境变量。`ASPNETCORE_*` / `DOTNET_*` 仅属于 .NET 宿主配置。
- 本节同机部署使用共享 bridge 网络 `microi-manual`，API 通过对应容器 DNS 与内部端口连接。外部数据库部署需填写真实可达的外部 IP/DNS 与端口。无论哪种方式，都不要把 API 容器中的 `127.0.0.1` / `localhost` 当成其它容器。
:::
<details>
<summary>展开6️⃣ 低代码平台程序编排（Api + Web）的代码</summary>

```yaml
version: '3.8'
services:
  microi-api:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest
    container_name: microi-api
    # 仅已创建并验证共享资源池的宿主取消注释；群晖 NAS 默认不启用。
    # cgroup_parent: "${MICROI_CGROUP_PARENT:-microi.slice}"
    volumes:
      - /etc/localtime:/etc/localtime
      - /usr/share/fonts:/usr/share/fonts
    environment:
      - OsClient=${OS_CLIENT:?请填写与数据库一致的租户标识}
      - OsClientType=Product
      - OsClientNetwork=Internal
      - OsClientDbType=MySql
      - OsClientDbConn=Data Source=${MYSQL_HOST:-microi-mysql8.0};Database=${MYSQL_DATABASE:?请填写已初始化数据库名};User Id=root;Password=${MYSQL_ROOT_PASSWORD:?请填写MySQL密码};Port=${MYSQL_PORT:-3306};Convert Zero Datetime=True;Allow Zero Datetime=True;Charset=utf8mb4;Max Pool Size=500;sslmode=none;
      - OsClientRedisHost=microi-redis
      - OsClientRedisPort=6379
      - OsClientRedisPwd=${REDIS_PASSWORD:?请填写Redis密码}
      - OsClientRedisDataBase=${REDIS_DATABASE:-5}
      - OsClientDbMongoConn=mongodb://root:${MONGO_ROOT_PASSWORD:?请填写MongoDB密码}@microi-mongodb:27017/${OS_CLIENT:?请填写租户标识}?authSource=admin
    ports:
      - "127.0.0.1:1000:80"
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"

    restart: always
    tty: true
    stdin_open: true

  microi-client:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-web:latest
    container_name: microi-client
    volumes:
      - /etc/localtime:/etc/localtime
      - /usr/share/fonts:/usr/share/fonts
    environment:
      - OsClient=
      - ApiBase=${API_BASE:?请填写浏览器可达的API完整地址}
    ports:
      - "127.0.0.1:1001:80"
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"
    restart: always
    tty: true
    stdin_open: true

networks:
  default:
    name: microi-manual
    external: true
```

</details>

### 服务器运维面板：平台更新兼容入口 {#平台运维中心-microi-ops-独立升级入口}

[Watchtower 上游](https://github.com/containrrr/watchtower) 已于 **2025 年 12 月 17 日**归档，并声明不再维护。新安装不再部署 Watchtower，改由 **Microi.Panel / 吾码服务器运维面板**提供 API/Web 的手动更新、定时检查、下载、维护窗口更新、状态与日志。现有 Watchtower 保留现场和启停选择，完成受管范围核对后再迁移；不能同时让两个更新器改同一个 API/Web。

Microi.Panel 是独立 .NET 10 容器，页面使用吾码 UI。本节说明继承自 Microi.Ops 的平台更新兼容模式，因此保留旧 `OPS_*` 参数、日志来源和 `/microi/ops` 目录；独立安装面板使用本文开头的新安装命令。即使 API/Web 正在更新或已经停止，独立登录、任务进度、本地日志仍可使用。系统引擎菜单通过 iframe 打开它，同时展示访问 URL、复制地址和新窗口链接。请将地址加入书签，反向代理也必须独立于被更新的 API/Web 容器。

#### 安装与两套登录

新版一键安装检测到已有 Panel 或旧 Ops 时会保留并复用；尚未安装时，才在核心平台就绪后尝试部署 Microi.Panel 的兼容编排。面板安装失败会报告警告，核心平台继续运行。编排位于 `/microi/ops/docker-compose.yml`，账号和随机密码保存在 `/microi/ops/config/ops.env`（权限 600），不输出到安装日志。Ops 帐号默认名为 `opsadmin`，密码无通用默认值。已有配置不会被再次安装覆盖。

已有平台可用一次性引导生成独立编排，下面容器名适用于一键安装；手工部署须改为实际 `microi-api`、`microi-client`。API/Web 应共享用户自建 Docker 网络，域名须改为自己的实际地址。

```bash
docker run --rm --name microi-ops-bootstrap --memory 256m --cpus 1 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /microi/ops:/microi/ops -v /microi/logs/ops:/microi/logs/ops \
  -e OPS_BOOTSTRAP_API_NAME=microi-install-api \
  -e OPS_BOOTSTRAP_WEB_NAME=microi-install-client \
  -e OPS_PUBLIC_URL=https://ops.example.com \
  -e OPS_PLATFORM_API_URL=https://api.example.com \
  -e OPS_ALLOWED_FRAME_ORIGINS=https://web.example.com \
  registry.cn-hangzhou.aliyuncs.com/microios/microi-panel:v2.0.0 --bootstrap
docker compose -f /microi/ops/docker-compose.yml config --quiet
docker compose -f /microi/ops/docker-compose.yml up -d
```

默认宿主机监听为 `127.0.0.1:61880`，通过独立 HTTPS 反向代理开放访问。代理转发 `Host` 和 `X-Forwarded-Proto`；`OPS_TRUSTED_PROXY_IPS` 填 Ops 实际看到的代理 IP，多个用分号。引导默认登记共享 Docker 网络网关；代理在容器中时改用其固定 IP。`OPS_PUBLIC_URL` 与浏览器实际访问地址保持一致。示例仅放入已配置好证书的 Ops 域名 HTTPS `server` 块：

<details>
<summary>展开安装与两套登录的代码</summary>

```nginx
location / {
    proxy_pass http://127.0.0.1:61880;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
}
```

</details>

在「SaaS 引擎 → 后端运行配置」填写 `MicroiOpsUrl`，更新「SaaS引擎」「系统日志/监控」「应用商城」后，从「系统引擎 → 服务器运维面板」进入；配置项显示为「服务器运维面板地址」，兼容字段仍为 `MicroiOpsUrl`。入口和平台连接信息都不包含运维密码。允许嵌入的 Web Origin 填入 `OPS_ALLOWED_FRAME_ORIGINS`，以分号分隔；推荐平台与 Ops 使用同站点的不同 HTTPS 子域名。浏览器阻止跨站 iframe Cookie 时使用新窗口入口。

内置「服务器更新」支持主租户交互式管理员查看宿主检查回执、手动触发检查和调整启用策略。该入口需要部署支持对应协议的宿主执行器，并使用专用 Unix socket 接入吾码 API。检查成对核对 API/Web 的版本与镜像摘要。执行器只提供观察时，后台会显示「仅检查」，自动更新按钮保持不可用。允许自动切换的执行器须在 API/Web 重启期间继续运行，并负责切换前排空、数据恢复及切换后验证。

独立面板登录成功后，可在「平台连接」再次登录吾码平台。该登录读取当前系统设置、RSA 密码公钥、`EnableCaptcha` 和隐私协议；开启验证码时显示验证码，设置读取失败时不会绕过验证。平台账号只用于必要日志回传，不取代独立运维权限。平台密码不持久保存，DiyToken 在 Ops 本地加密，解除连接后移除。

#### 目录、日志与保留策略

| 宿主机目录 | 用途 |
|---|---|
| `/microi/ops/config` | 账号、部署清单、可选私有镜像仓库凭据 |
| `/microi/ops/data` | SQLite 任务账本、待投递日志、加密凭据和密钥；须整体备份 |
| `/microi/logs/ops` | Ops TXT 文件，按 UTC 日期和 10 MiB 分卷，默认保留 30 天 |
| `/microi/logs/exports` | 指定容器标准输出的人工导出文件 |
| `/microi/compose/...` | 原平台编排及 Ops 写入的镜像摘要覆盖文件 |

`OPS_LOG_DIR` 指定 **Ops 容器内** TXT 路径，卷映射指定服务器实际目录。例如 `-v /microi/logs/ops:/microi/logs/ops` 配合 `OPS_LOG_DIR=/microi/logs/ops`。`OPS_LOG_RETENTION_DAYS` 控制 1–365 天保留期；清理只针对 Ops 自己的 TXT 和已投递旧事件，不删除待投递记录、任务账本、数据库、上传文件或其它容器卷。不要把整个 `/microi` 当成日志目录清理。

必要事件先提交 Ops 独立 SQLite，再写 TXT；平台恢复时通过 `platform-ops-event-ingest` 写入现有 **MongoDB 系统日志**。平台确认 MongoDB 持久化后才回执，稳定 EventId 防止断线重试重复写日志。在「系统日志/监控」选择「平台运维」，查询 `Category=Operations / Source=Microi.Ops`。API 需要包含新增的 `IngestOpsEvent` 原子方法；旧 API 返回升级提示时，日志仍保留在 Ops 等待补投。

所有吾码自行维护的应用日志建议放入 `/microi/logs/<组件>`，但各组件的容器内真实文件路径须按其程序配置映射。[Docker 标准输出日志](https://docs.docker.com/engine/logging/configure/)由 logging driver 管理：Ops 编排设置 `max-size=10m / max-file=3`，其它容器保持原配置并可按容量调整。不要移动 Docker data-root、直接截断 `/var/lib/docker/containers` 日志或为统一目录搬迁存量数据库卷。

#### 更新、恢复和旧 Watchtower

在线初次安装为 **检查并通知**，离线初次安装为 **仅手动**；策略保存在持久卷中，重启后不重新开启自动更新。页面还支持自动下载和维护窗口自动更新。默认每小时检查、Asia/Shanghai 02:00–05:00，支持跨午夜。引导仅给 Web 开启自动更新与兼容回退资格，API 的数据库兼容性需要管理员审查后在部署清单明确声明。

对于必须一起验收的镜像，支持分组观察的面板可在宿主机 `deployment.json` 中配置 `releaseObservationGroups`。每组登记同一发布回执、完整服务清单、当前及目标镜像摘要。容器配置仍用同仓 `latest` 等标签时，面板按运行镜像 ID 的同仓 `RepoDigest` 核对实际版本。成员缺失、停止、摘要漂移或同仓摘要不唯一时整组拒绝。升级面板并确认 `/ops-api/snapshot` 返回 `releaseObservationOnly: true` 后再使用此配置。观察模式只检查和通知，即使以前保存过自动策略，也会拒绝下载、切换、回退和启动旧更新器。生产切换前仍需完成在途任务排空及数据恢复演练。

每次更新先生成固定镜像摘要的计划，拉取全部镜像后才停止旧服务；任务显示当前阶段、下载字节和可计算的预计时间。API 启动后还要通过 `platform-ops-readiness` 验证租户数据库、Redis 与 V8。单副本切换会短暂中断，未知阶段不显示假倒计时。Ops 重启会恢复同一任务，成功的相同镜像不会再升级。原来停止的容器仍保持停止，匿名卷和挂载数据保留。

成功切换会在真实 API/Web Compose 目录写入 `docker-compose.ops.yml`。新版一键安装/修复自动加载它；宝塔或手工 Compose 也必须同时加载原文件和覆盖文件，避免后续重建退回旧镜像：

```bash
docker compose -f docker-compose.yml -f docker-compose.ops.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.ops.yml up -d
```

旧容器以 `*-ops-old-<任务>` 保留，关闭自动重启。声明兼容时健康检查失败会恢复旧容器；存在数据库不兼容或外部并发改动时保留现场等待人工处理。**镜像恢复不等于数据库恢复**，Ops 不自动清库、降级数据库、更新数据库容器或清理全机旧镜像。

存量 Watchtower 只有在管理范围明确且只覆盖本次 API/Web 时，才允许通过 Ops 暂停或恢复；管理其它应用的实例须先在原编排拆分范围。恢复 Watchtower 前将 Ops 改为仅手动，暂停后同步原编排防止其它工具重建。Ops 提供吾码所需的更新能力，v1 不承诺完整兼容 Watchtower 任意 cron、钩子或通知插件，也不支持 Swarm/Kubernetes/多主机。

Ops 自身更新使用宿主机上独立 Compose，不能在正在运行的控制器内自行替换自己。若 Ops 也无法使用，先确认无活动任务并停止该控制器，再执行命令行一键修复；主机或 Docker 守护进程故障仍须通过 SSH/服务器面板处理。Ops 拥有 Docker socket 管理权限，仅向主机运维管理员开放，不向普通平台用户和可编辑 V8 暴露通用 Docker 命令。

#### 容器更新后，同一域名的首页与 API 路由互换 {#web-api-gateway-routing}

共用域名时，更新后从用户实际访问的域名和端口检查三个 GET 请求。首页 `/` 应返回 PC 页面并引用可下载的前端入口 JS。`/api/Diagnostics/health` 应返回 JSON，包含 `Code=1` 和 `Data.Contract=microi-api-host/health-v1`。`/apiengine/platform-sys-config` 应返回业务 JSON。三条路由都可能返回 HTTP 200，需同时检查内容。

如果首页显示 API 欢迎页，而健康接口返回带前端 JS 的 `Loading...` 页面，先在网关容器内按 Compose 服务名直连 Web 和 API。以下命令使用示例服务名和容器内的 HTTP 端口，按现场名称调整。

```sh
docker exec microi-gateway wget -qO- http://microi-install-client:80/ | sed -n '/<title>/p' | head -1
docker exec microi-gateway wget -qO- http://microi-install-api:80/api/Diagnostics/health
```

若直连目标正确，在网关执行 `docker exec microi-gateway nginx -t && docker exec microi-gateway nginx -s reload`，随后从公网复验上述三条路由。若仍互换，用 `docker exec microi-gateway nginx -T` 检查网关实际加载的 `location` 和 `proxy_pass`。

有外层反代时，可以在宿主机保留公网域名、端口和 TLS SNI，单独请求网关映射端口。例如公网 HTTPS 端口为 616、网关宿主机端口为 61600 时，将以下域名换成现场域名。此处若返回正确的健康 JSON，而普通公网请求仍返回前端 HTML，应检查外层入口。

```sh
domain=app.example.com
curl -fsS --max-time 10 --noproxy '*' --connect-to "$domain:616:127.0.0.1:61600" "https://$domain:616/api/Diagnostics/health"
```

Compose 重建服务时可以重新分配容器 IP。容器化的开源 Nginx 1.27.3 及以上可在 `http` 上下文给两个上游分别配置共享区与动态解析。下面假定 Docker 网络的 DNS 为 `127.0.0.11`，可在网关内读取 `/etc/resolv.conf` 确认。

```nginx
upstream microi_pc {
    zone microi_pc 64k;
    resolver 127.0.0.11 valid=10s;
    server microi-install-client:80 resolve;
}
upstream microi_backend {
    zone microi_backend 64k;
    resolver 127.0.0.11 valid=10s;
    server microi-install-api:80 resolve;
}
```

在现有首页和前端静态资源代理中使用 `http://microi_pc`，在现有 `/api/`、`/apiengine/` 等后端代理中使用 `http://microi_backend`。沿用原路径、尾部斜线和转发头。HTTPS/SNI 分流、WebSocket、下载及文件存储按原有专用路由处理。旧版 Nginx 可在每次重建上游后校验并平滑重载网关。

#### 大文件上传的 nginx 反向代理配置

SaaS 引擎中的“单文件上限 MB”和“单次总量上限 MB”只在请求进入吾码 API 后生效，不能放大 nginx 的请求体上限。普通上传默认允许 500 MB，可在 SaaS 引擎系统设置中调整为 1024 MB 或 2048 MB；若 nginx 先返回 `413 Content Too Large`，请在 **API 域名对应的 `server` 块**中配置相匹配的请求体上限。下面示例覆盖平台 2 GB 硬顶并为 multipart 封装留出余量。`proxy_*` 指令可以放在 `server` 层由真实代理 `location` 继承；如果 `location` 或宝塔 `include` 中重复配置，以更近层级的值为准，必须确认没有重新开启请求缓冲或缩短超时：

<details>
<summary>展开大文件上传的 nginx 反向代理配置的代码</summary>

```nginx
server {
  # 支持平台2GB硬顶，并为multipart封装留出余量；禁止配置为0取消保护
  client_max_body_size 2112m;

  # 慢速大文件上传：这是两次读取请求体数据之间的超时，不是整个上传总时长
  client_body_timeout 600s;

  # 大文件直接流式转发给吾码API，避免nginx先把整个请求体落到代理临时目录
  proxy_request_buffering off;

  # HTTP/1.1可避免分块请求在关闭request buffering后仍被强制缓冲
  proxy_http_version 1.1;
  proxy_connect_timeout 60s;
  proxy_send_timeout 600s;
  proxy_read_timeout 600s;

  error_page 413 = @microi_upload_too_large;
  location @microi_upload_too_large {
      default_type application/json;
      charset utf-8;
      add_header Cache-Control "no-store" always;
      # 若Web与API跨域，必须在这里显式复用正常API代理的CORS白名单/include。
      # 请求已被nginx拒绝，不会进入ASP.NET Core，因此不能依赖后端补CORS响应头。
      return 200 '{"Code":0,"Data":null,"Msg":"上传请求超过了反向代理允许的最大容量。SaaS引擎中的上传额度不能放大nginx或API启动级上限，请联系运维同步提高client_max_body_size以及吾码API请求体上限。","DataAppend":{"ErrorType":"UploadRequestTooLarge","Layer":"ReverseProxy"}}';
  }
}
```

</details>

吾码 API 已内置统一的 2048 MB HTTP/Multipart 接收硬顶，不需要再为上传大小增加额外环境变量；真正的单文件、单次文件数、单次总量及帐号/租户日额度统一在 SaaS 引擎中配置。`proxy_request_buffering off` 只关闭 nginx 的请求体预缓冲，不代表绕过吾码 API 的 Multipart、权限、配额和 HDFS 校验，也不能用响应方向的 `proxy_buffering off` 代替。

“创建 SaaS 租户”的数据库 ZIP 使用专用断点续传协议，不再把整个文件提交给 `/api/HDFS/UniappUpload`：

- 浏览器默认按 16 MB 分片上传；服务端单片最多 32 MB，请求接收上限 64 MB。每片都会校验 SHA-256 并持久记录，刷新页面或网络中断后，重新选择同一文件只补传服务器缺失分片。
- 合并完成后再次校验整包 SHA-256，并流式解压、读取和执行 SQL，不把 2 GB ZIP 或解压后的 SQL 整体载入内存。连续 `INSERT` / `REPLACE` 按最多 500 条或 1 MB 合并为一个事务批次，避免几十万次独立往返和提交。
- 后台任务显示 ZIP/SQL 已读取量、批次数、已执行语句数、平均吞吐和动态预计剩余时间。当前状态最多每 2 秒或每增加 16 MB 更新一次；执行记录只在阶段变化或 SQL 进度跨越 5% 时追加，并受日志总长上限约束，不会按每行数据推送到浏览器。

因此，即使代理仍保留 100 MB 请求体限制，数据库 ZIP 也能上传至当前租户配置额度；CDN/WAF 仍需允许 64 MB 请求并提供足够的单片空闲超时。

修改后先执行 `nginx -t`，确认成功再 reload nginx。若仍返回原生 413 HTML，请继续检查宝塔生成的全局配置和 `include` 文件中是否存在更小的 `client_max_body_size`；若大文件上传到固定时长后中断，则继续检查 CDN、WAF、负载均衡、Ingress 及宝塔上游是否还有独立的请求体或空闲超时限制。

#### HTTPS 必须配置完整证书链

API 域名的 nginx `ssl_certificate` 必须指向包含“站点证书 + 中间证书”的 `fullchain.pem`，不能只配置单张叶子证书。浏览器可能通过系统缓存或 AIA 自动补齐中间证书，看起来访问正常，但 Node.js、MCP、容器任务和部分移动端会严格按服务器实际发送的证书链校验，并报 `unable to verify the first certificate`。这类错误与吾码 Token、OsClient 或接口权限无关。

<details>
<summary>展开HTTPS 必须配置完整证书链的代码</summary>

```nginx
server {
  listen 443 ssl http2;
  server_name api.example.com;

  # 必须是站点证书在前、中间证书在后的完整链文件
  ssl_certificate     /www/server/panel/vhost/cert/api.example.com/fullchain.pem;
  ssl_certificate_key /www/server/panel/vhost/cert/api.example.com/privkey.pem;
}
```

</details>

修改后先执行 `nginx -t`，成功后 reload，再从一台没有浏览器证书缓存的机器验证服务器确实发送完整链：

```bash
openssl s_client -connect api.example.com:443 -servername api.example.com -showcerts </dev/null
```

输出末尾应为 `Verify return code: 0 (ok)`，并能看到站点证书和中间证书；若仍为 `unable to get local issuer certificate`，应在 nginx/宝塔证书配置中修复 `fullchain.pem`，不要在吾码、MCP 或 Node.js 中关闭 TLS 校验。首次一键安装后的正式验收应同时检查 Web 与 API 域名的证书链。

#### ESA 自定义域名：记录创建后还要验收真实 HTTPS

SaaS 开通流程自动创建阿里云 ESA CNAME 后，控制面回读成功只表示记录和代理配置已经写入，不表示公网用户已经能够访问。安装或开库验收必须继续执行数据面检查：从源站网络之外访问租户 HTTPS 域名，确认 DNS 已进入 ESA、回源 Host/SNI 正确、证书链有效，并得到真实的非 5xx 响应；CNAME 存在、ESA 控制台显示启用、TCP 能连接或源站本机返回 200，都不能单独标记为 Ready。

如果页面返回 `HTTP 522`，含义是 ESA 节点与源站建立连接超时，不是 DNS 记录创建失败。请依次检查：

1. 在 ESA【安全防护 → 源站防护】分别取得当前生效和最新待启用的 IPv4/IPv6 CIDR 清单，计算 `最新 - 当前` 差集。先将差集加入所有白名单并暂时保留两份清单的并集，再在 ESA 确认启用最新清单；不要先删除当前清单，也不要在本文硬编码会变化的 IP 段。
2. 将 ESA 回源 CIDR 加入 ECS 安全组入方向、阿里云云防火墙、宝塔/第三方安全软件和主机 `firewalld` / `nftables` / `iptables` / `ufw`。源站经 HTTP 跳转并使用 HTTPS 回源时，TCP 80、443 都要允许；若只使用一个端口，ESA 配置必须完全一致。使用云防火墙联动时开启 ESA“自动启用最新回源 IP 列表”，同时人工核对其它非联动层。
3. 在源站执行监听检查，并用真实源站域名和 SNI 绕过 ESA 验证源站；源站地址不能再指向另一个 ESA 加速域名：

```bash
ss -lntp | grep -E ':(80|443)\b'
curl -sS -o /dev/null -w '%{http_code}\n' --resolve origin.example.com:443:203.0.113.10 https://origin.example.com/
```

4. HTTPS 源站的 nginx 必须使用上一节所示 `fullchain.pem`。边缘证书可用不代表回源证书链完整；继续使用 `openssl s_client -connect origin.example.com:443 -servername origin.example.com -showcerts` 验证源站发送的完整链。
5. 放行和证书修复后，从公网执行真实 GET，而不是只做 DNS/TCP 探测。仅当状态码为非 5xx、响应内容属于目标租户，且源站日志能看到 ESA 回源请求时，才将域名标记为 Ready。动态 IP 清单与错误定义以阿里云当前的 [ESA 源站防护](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/origin-protection) 和 [522 源站连接超时](https://help.aliyun.com/zh/edge-security-acceleration/esa/support/522-error-origin-connection-timeout) 文档为准。

如果数据库导入、`sys_osclients` 唯一租户记录、按 `OsClient` 的 API 登录和系统设置回读均已成功，应保留已创建租户及其后台任务记录，只修复 DNS、ESA、防火墙、反向代理或证书链。522、证书错误和 DNS 传播中都不是删除租户、重复导入大数据库的依据。SaaS 控制面与数据面状态定义详见 [SaaS 引擎](../system-engine/saas-engine)。


---

### 7️⃣ PaddleX / PaddleOCR 文字识别服务编排（默认安装）

Microi API 内置统一 OCR 网关，模型推理由独立的 PaddleX 服务承载。一键安装使用吾码杭州镜像源中的固定版本 `PaddleX 3.6.1 + PaddlePaddle 3.2.2` CPU 镜像，并已在发布镜像阶段预置默认 OCR 产线模型。PaddlePaddle 3.3.0 当前存在 CPU oneDNN PIR 推理兼容问题，请勿自行替换为 3.3.0。因此服务器只需拉取一个经过固定版本验证的镜像，不再现场安装 Python 依赖或重新下载模型。

:::: tip 一键安装会自动完成
一键安装会先部署并验收数据库、Redis、MongoDB、MinIO、API 与 Web，确认 API liveness、完整 `ServerVersion` 升级链和 readiness 后，再尝试创建 `microi-install-ocr` 独立编排并等待容器进入 `healthy`。OCR 健康后，脚本回读 API Upgrade29 创建的 9 个物理字段，每秒一次、最多 15 秒；只有全部字段、唯一主租户和写入后回读都通过，才设置 `OcrEnabled=1` 与正确内网地址并重启 API 使配置生效。脚本不会绕过 Upgrade29 直接伪造元数据。OCR 镜像拉取、架构、内部网络、容器健康或 SaaS 配置失败时，会保留容器与日志、明确显示“OCR 未启用”，但核心平台继续运行，最终命令仍以核心平台安装成功结束并列出附加能力警告。
::::

当前公开基线为 `linux/amd64`。建议整机至少 4 核 16 GB 内存，并根据真实图片尺寸、PDF 页数及并发压测调整；ARM64 主机会自动跳过这项附加能力而继续安装核心平台。ARM64 或 GPU 服务器如需 OCR，应使用仓库 Dockerfile/官方 Paddle 镜像构建对应架构版本，不要强行运行 amd64 CPU 镜像。

手动部署可使用以下 Compose：

<details>
<summary>展开7️⃣ PaddleX / PaddleOCR 文字识别服务编排（默认安装）的代码</summary>

```yaml
name: microi-ocr

services:
  microi-ocr:
    image: registry.cn-hangzhou.aliyuncs.com/microios/paddlex-ocr:3.6.1-paddle3.2.2-cpu
    container_name: microi-ocr
    init: true
    restart: unless-stopped
    ports:
      # 仅允许宿主机访问；不要直接暴露到公网。
      - "127.0.0.1:18080:8080"
    shm_size: "4gb"
    stop_grace_period: 90s
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    volumes:
      - microi-ocr-models:/home/microi/.paddlex
    healthcheck:
      test: ["CMD", "python", "-c", "import socket; s=socket.create_connection(('127.0.0.1',8080),3); s.close()"]
      interval: 30s
      timeout: 5s
      retries: 10
      start_period: 10m
    logging:
      driver: json-file
      options:
        max-size: 20m
        max-file: "3"
    networks:
      - microi-ocr

volumes:
  microi-ocr-models:
    name: microi-ocr-models

networks:
  microi-ocr:
    name: microi-ocr
    driver: bridge
```

</details>

启动并检查健康状态：

```bash
docker compose up -d
docker compose ps
docker inspect microi-ocr --format '{{.State.Health.Status}}'
```

如果 Microi API 也在 Docker 中，将下面片段保存为原 API 编排目录的 `compose.ocr.yaml`，合并到原编排，不作为另一套 API 启动。保留 `default` 共享网络，避免加入 OCR 后断开数据库和 Redis：

<details>
<summary>展开7️⃣ PaddleX / PaddleOCR 文字识别服务编排（默认安装）的代码</summary>

```yaml
services:
  microi-api:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest
    # 仅已创建并验证共享资源池的宿主取消注释；群晖 NAS 默认不启用。
    # cgroup_parent: "${MICROI_CGROUP_PARENT:-microi.slice}"
    networks:
      - default
      - microi-ocr

networks:
  default:
    name: microi-manual
    external: true
  microi-ocr:
    external: true
    name: microi-ocr
```

</details>

在原 API 编排目录用 `docker compose --env-file /microi/manual/private.env -f compose.yaml -f compose.ocr.yaml config --quiet` 校验；备份原配置后再使用相同参数执行 `up -d microi-api`，API 重建会短暂中断。

随后在 `SaaS引擎 → OCR识别` 设置：`OcrEnabled=1`、`OcrProvider=PaddleX`、`OcrEndpoint=http://microi-ocr:8080/ocr`、`OcrTimeoutSeconds=120`、`OcrMaxFileMB=20`、`OcrMaxPages=10`、`OcrMinConfidence=0`。若 API 运行在宿主机，则端点改为 `http://127.0.0.1:18080/ocr`。`OcrApiKey` 和 `OcrHeadersJson` 仅在接入自建鉴权代理时配置，不应写进 V8 脚本。

V8 接口引擎通过租户绑定网关调用，不直接接触 OCR 地址或密钥：

```javascript
var result = await V8.OCR.Recognize({
  FileByteBase64: V8.FilesByteBase64.invoice,
  FileName: 'invoice.png',
  TextRecScoreThresh: 0.5,
  ReturnWordBox: false
});
return result;
```

完整参数、PDF/图片格式、统一返回结构与安全边界见 [V8.OCR 官方文档](/doc/v8-engine/v8-server.html#v8-ocr)。PaddleX 的基础服务接口为 `POST /ocr`，官方服务化方式及协议可参考 [PaddleX Serving 文档](https://www.paddleocr.ai/main/en/version3.x/inference_deployment/serving/serving.html)。

---
### 8️⃣ LibreTranslate 开源翻译服务编排（默认安装）

LibreTranslate 用于动态内容翻译，不影响 `diy_lang` 固定界面词条。加载的语言越多，首次下载模型的时间和磁盘占用越大，因此建议从基础套餐开始：

| 套餐 | 语言 |
| ---- | ---- |
| 1（推荐） | 简体中文 `zh`、繁体中文 `zt`、英语 `en` |
| 2 | 套餐 1 + 日语 `ja`、韩语 `ko`、越南语 `vi`、泰语 `th`、印度尼西亚语 `id`、马来语 `ms`、菲律宾语 `tl` |
| 3 | 全部支持语言 |

全部可选语言如下：

| 中文名 | Key | 中文名 | Key | 中文名 | Key |
| ---- | ---- | ---- | ---- | ---- | ---- |
| 简体中文 | `zh` | 繁体中文 | `zt` | 英语 | `en` |
| 日语 | `ja` | 韩语 | `ko` | 越南语 | `vi` |
| 泰语 | `th` | 印度尼西亚语 | `id` | 马来语 | `ms` |
| 菲律宾语 | `tl` | 印地语 | `hi` | 乌尔都语 | `ur` |
| 阿拉伯语 | `ar` | 俄语 | `ru` | 德语 | `de` |
| 法语 | `fr` | 西班牙语 | `es` | 葡萄牙语 | `pt` |
| 意大利语 | `it` | 荷兰语 | `nl` | 土耳其语 | `tr` |
| 波兰语 | `pl` | 乌克兰语 | `uk` |  |  |

一键安装脚本默认尝试安装 LibreTranslate：安装选择直接按 Enter 等同于 `1`，语言套餐直接按 Enter 等同于基础套餐 `1`（简体中文、繁体中文、英语）。因此用户一路按 Enter 就会使用吾码官方推荐组合；明确不安装时在第一处提示输入 `0`。默认在线安装的基础套餐已在国内镜像中预装中英双向模型和分句模型，启动时无需访问外部模型站点。脚本会先检查三种语言并携带随机密钥完成英译中测试，通过后才启用租户翻译。改选套餐 2/3 或增加语言时仍需从上游下载相应模型。翻译服务的诊断端口只绑定 `127.0.0.1`。核心平台通过 liveness、完整升级链与 readiness 后，脚本生成并回读随机 API Key 数据库、启动翻译容器，并回读 Upgrade31 的 4 个翻译物理字段，每秒一次、最多 15 秒。字段齐全后脚本才通过内部 Docker 地址写入唯一主租户并回读验证，兼容没有 `TranslateProvider` 等新列的旧恢复库，且不会绕过 Upgrade31 直接伪造元数据。

字段前置迁移完成不等于整条平台升级链成功，因此一键安装会在部署 LibreTranslate 前先回读 `sys_config.ServerVersion` 至少达到脚本要求的版本。核心升级链或 API readiness 失败时仍会明确停止并返回非零；LibreTranslate 镜像、Key 初始化、容器运行、Upgrade31 字段或配置回读失败时，只会保留现场并把翻译能力标记为未启用，不会删除数据、回滚或中断已经可用的核心平台。只有至少一项附加能力配置成功回读时才重启 API；没有成功配置时保持现有 API 运行状态。

手动部署时，将下面的完整编排保存到 ASCII 目录 `/microi/compose/libretranslate/compose.yaml`；不用从不存在的旁路 YAML 文件复制。首次启动前创建模型和密钥数据库目录，并按后面的命令初始化 API Key。使用 `-p microi-libretranslate` 显式指定项目名，避免中文目录名导致项目名为空。

下面是适用于 `/microi` 目录的等价编排：

<details>
<summary>展开8️⃣ LibreTranslate 开源翻译服务编排（默认安装）的代码</summary>

```yaml
services:
  microi-translate:
    image: registry.cn-hangzhou.aliyuncs.com/microios/libretranslate:1.9.6-basic-v1
    container_name: microi-translate
    user: "0:0"  # 沿用此固定镜像的数据目录写入身份；宿主目录仅授权管理员管理
    volumes:
      - /microi/libretranslate/models:/home/libretranslate/.local
      - /microi/libretranslate/api-keys:/app/db
    environment:
      - LT_UPDATE_MODELS=false
      - LT_LOAD_ONLY=zh,zt,en
      - LT_API_KEYS=true
      - LT_API_KEYS_DB_PATH=/app/db/api_keys.db
      # LibreTranslate 入口使用 LT_THREADS 控制 Gunicorn worker；LT_WORKERS 不生效。
      - LT_THREADS=1
      - ARGOS_INTER_THREADS=1
      - ARGOS_INTRA_THREADS=1
      - OMP_NUM_THREADS=1
      - OPENBLAS_NUM_THREADS=1
      - MKL_NUM_THREADS=1
      - NUMEXPR_NUM_THREADS=1
      - LT_TIMEOUT=120
    ports:
      - "127.0.0.1:1469:5000"
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "10"
    restart: unless-stopped
    tty: true
    stdin_open: true

networks:
  default:
    name: microi-manual
    external: true
```

</details>

启动前独立创建密钥数据库，避免原脚本把密钥初始化失败吞掉。下列命令从标准输入接收私有环境文件中的密钥，命令本身不包含密钥值；初始化失败即停止。基础套餐使用镜像内的模型。手动增加语言时，编排和密钥初始化命令都使用 `1.9.6-microi1` 镜像，并在编排中配置 `LT_UPDATE_MODELS=true` 和所需的 `LT_LOAD_ONLY`。

```bash
mkdir -p /microi/libretranslate/models /microi/libretranslate/api-keys
set -o pipefail
python3 -c 'import sys; from pathlib import Path; rows=Path("/microi/manual/private.env").read_text().splitlines(); key=next((r.split("=",1)[1].strip() for r in rows if r.startswith("LIBRETRANSLATE_API_KEY=")), ""); assert len(key)>=32 and key.isascii() and key.isalnum(), "请在私有环境文件填写至少32位随机字母数字密钥"; sys.stdout.write(key)' | docker run --rm -i --user '0:0' -v /microi/libretranslate/api-keys:/app/db --entrypoint ./venv/bin/python registry.cn-hangzhou.aliyuncs.com/microios/libretranslate:1.9.6-basic-v1 -c 'import sys; from libretranslate.api_keys import Database; key=sys.stdin.read(); assert key; db=Database("/app/db/api_keys.db"); db.add(1000000,key); assert db.lookup(key) is not None' >/dev/null && docker compose -p microi-libretranslate --env-file /microi/manual/private.env up -d
```

本手动示例不默认关闭宿主机 AppArmor。若现场安全策略拒绝镜像所需操作，应定位日志后配置最小放行规则，不把 `apparmor=unconfined` 当作通用启动参数。此固定镜像仍保留历史的 root 用户目录兼容方式，不能据此认为它是无特权服务。

Microi API 不需要增加翻译环境变量。请在 SaaS 引擎主租户记录中设置 `TranslateProvider=LibreTranslate`、`TranslateUrl=http://microi-translate:5000`、`TranslateApiKey=与上面一致的随机强密钥`、`TranslateTimeout=120`；保存后由 SaaS 引擎刷新共享 Redis 配置。一键安装脚本会自动写入并回读验证这些字段。

---

### 9️⃣ Ollama 编排（不推荐，仅兼容特殊场景）

:::: warning 新装环境请跳过本节
Microi 默认 NL2SQL/NL2V8/在线 AI 数据分析已经由内置的关键词扩展、权限感知 Schema/Skill 搜索和精确字段回读完整承接，不再推荐部署 Ollama、`nomic-embed-text` 与 Qdrant。仅当已有系统必须兼容旧向量链路，或独立召回评测证明内置能力无法满足特殊语义检索时，才同时部署本节和下一节。

如确需在同一宿主机部署 Ollama 与 Qdrant，它们也不加入 API + 主数据库的 `cgroup_parent`，本方案不会为它们新增 Docker CPU / 内存硬限制。模型加载仍可能挤压整机资源，生产环境更建议使用独立服务器，或由运维人员根据实际模型单独规划资源。
::::

>* Docker会自动创建所需的数据目录，无需手动创建
>* 通过docker编排部署
<details>
<summary>展开9️⃣ Ollama 编排（不推荐，仅兼容特殊场景）的代码</summary>

```yaml
version: '3.8'
services:
  # Ollama AI 服务（使用阿里云镜像加速）
  microi-ollama:
    image: registry.cn-hangzhou.aliyuncs.com/microios/ollama:latest  # 使用阿里云镜像，也可使用日期版本如 :20260129
    container_name: microi-ollama
    ports:
      - "127.0.0.1:1434:11434"  # 如需修改端口，直接改这里，如 "8080:11434"
    volumes:
      - /microi/ollama/data:/root/.ollama  # 持久化模型数据（统一存储在/microi目录下）
    restart: always  # 开机自动启动
    environment:
      - OLLAMA_HOST=0.0.0.0:11434
    healthcheck:
      test: ["CMD", "/bin/sh", "-c", "ollama list || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s
    networks:
      - microi-ollama-network

networks:
  microi-ollama-network:
    driver: bridge

# =====================================================
# Microi.net 专用 Ollama + DeepSeek 部署方案
# 使用阿里云镜像加速
# =====================================================
#
# 【验证部署】
#   curl http://localhost:1434/api/tags
#   docker exec microi-ollama ollama list
#
# 【测试AI对话】
#   curl http://localhost:1434/v1/chat/completions \
#     -H "Content-Type: application/json" \
#     -d '{
#       "model": "deepseek-r1:1.5b",
#       "messages": [{"role": "user", "content": "你好"}]
#     }'
#
# 【下载其他模型】
#   docker exec microi-ollama ollama pull deepseek-r1:7b # 下载7B模型
#   docker exec microi-ollama ollama pull deepseek-coder:1.3b # 下载Coder模型
#   docker exec microi-ollama ollama pull deepseek-coder:6.7b # 下载Coder 6.7B模型
#   docker logs -f microi-ollama # 查看下载进度
#   docker exec microi-ollama ollama list # 查看已安装模型
# =====================================================
```

</details>

>* 拉取 nomic-embed-text 模型（当前 Microi Ollama HTTP 向量链路使用 768 维，用于中英文文本）
```shell
docker exec microi-ollama ollama pull nomic-embed-text
```

>* 测试API
```
curl http://localhost:1434/v1/embeddings \
  -H "Content-Type: application/json" \
  -d '{"model": "nomic-embed-text", "input": "测试"}'
```

### 🔟 Qdrant 向量数据库编排（不推荐，仅兼容特殊场景）
<details>
<summary>展开🔟 Qdrant 向量数据库编排（不推荐，仅兼容特殊场景）的代码</summary>

```yaml
version: '3.8'
services:
  # Qdrant向量数据库服务
  microi-qdrant:
    image: registry.cn-hangzhou.aliyuncs.com/microios/qdrant:latest
    container_name: microi-qdrant
    restart: unless-stopped

    # 端口映射
    ports:
      - "127.0.0.1:1333:6333"      # HTTP API端口
      - "127.0.0.1:1334:6334"      # gRPC端口（可选，高性能场景）

    # 数据卷挂载（持久化存储）
    volumes:
      - /microi/qdrant/storage:/qdrant/storage          # 主存储目录
      - /microi/qdrant/snapshots:/qdrant/snapshots      # 快照目录
      - /microi/qdrant/config:/qdrant/config            # 配置文件目录（可选）

    # 环境变量配置（所有优化配置）
    environment:
      # 安全配置（生产环境建议启用）
      - QDRANT__SERVICE__API_KEY=${QDRANT_API_KEY:?请填写Qdrant随机密钥}
      - QDRANT__SERVICE__ENABLE_TLS=false               # TLS加密（本地部署可关闭）

      # 核心配置
      - QDRANT__SERVICE__HTTP_PORT=6333
      - QDRANT__SERVICE__GRPC_PORT=6334

      # 性能优化配置
      - QDRANT__STORAGE__PERFORMANCE__MAX_SEARCH_THREADS=4          # 搜索线程数
      - QDRANT__STORAGE__PERFORMANCE__MAX_OPTIMIZATION_THREADS=2    # 优化线程数
      - QDRANT__STORAGE__PERFORMANCE__UPDATE_QUEUE_SIZE=100         # 更新队列大小

      # HNSW索引优化（提升搜索速度）
      - QDRANT__STORAGE__HNSW_INDEX__M=16                           # HNSW图的连接数（默认16）
      - QDRANT__STORAGE__HNSW_INDEX__EF_CONSTRUCT=100               # 构建时的搜索深度（默认100）

      # 内存优化
      - QDRANT__STORAGE__ON_DISK_PAYLOAD=true                       # 将Payload存储到磁盘（节省内存）
      - QDRANT__STORAGE__MMAP_THRESHOLD_KB=102400                   # 100MB以上使用mmap（减少内存占用）

      # 持久化与恢复
      - QDRANT__STORAGE__WAL__WAL_CAPACITY_MB=32                    # WAL日志容量（MB）
      - QDRANT__STORAGE__WAL__WAL_SEGMENTS_AHEAD=0                  # 提前创建WAL段数
      - QDRANT__STORAGE__SNAPSHOT_PATH=/qdrant/snapshots            # 快照路径

      # 日志配置
      - QDRANT__LOG_LEVEL=INFO                                      # 日志级别: TRACE, DEBUG, INFO, WARN, ERROR

      # 集群配置（单机部署可忽略）
      - QDRANT__CLUSTER__ENABLED=false                              # 是否启用集群模式

      # 资源限制（防止OOM）
      - QDRANT__STORAGE__OPTIMIZERS__MEMMAP_THRESHOLD_KB=102400     # mmap阈值
      - QDRANT__STORAGE__OPTIMIZERS__INDEXING_THRESHOLD_KB=20480    # 索引阈值（20MB）

    # 健康检查（可选，如不需要可删除）
    # Docker healthcheck 只报告状态，不会因 unhealthy 自动重启；按实际镜像所含工具配置。
    # healthcheck:
    #   test: ["CMD", "curl", "-f", "http://localhost:6333/healthz"]
    #   interval: 30s
    #   timeout: 10s
    #   retries: 3
    #   start_period: 40s

    # 网络配置
    networks:
      - microi-qdrant-network

    # 标签（便于管理）
    labels:
      - "com.microi.service=qdrant"
      - "com.microi.description=Qdrant Vector Database for AI"
      - "com.microi.version=1.0"

# 网络定义
networks:
  microi-qdrant-network:
    driver: bridge  # 简单桥接网络，无需固定IP

# http://localhost:1333/healthz # 健康检查接口
# 管理界面: http://localhost:1333/dashboard
# 检查向量数据是否已初始化：
# http://localhost:1333/collections/microi_schema
# 查看 points_count 是否>0
```

</details>

---

### 其它数据库与旧自动更新器说明

一键安装器可按实际版本支持 SQL Server、达梦、PostgreSQL，具体镜像、恢复流程和内部端口由安装器生成；本页历史手工编排没有这三类数据库的完整 YAML。RabbitMQ、Elasticsearch、OnlyOffice 也不是本页原有独立编排，不把不存在的历史内容冒充恢复。

更早版本的 API + Web 中曾包含 Watchtower。当前使用[吾码面板](#吾码服务器运维面板)管理更新。已有 Watchtower 的迁移按上面的面板说明处理，升级前保留回滚镜像和数据备份。

Ollama/Qdrant 仅供旧场景兼容，不属于核心必装环境；其独立网络保留原格式。需要 API 内网访问时，在现有 API Compose 中合并对应 external 网络，不能把容器内 localhost 当作另一容器。视觉引擎使用本页独立轻量编排，默认两服务、行为服务显式选装，不依赖旧 Qdrant，也不要求重复安装本节 Ollama。

### 较早手写资料与当前版本的对应关系

旧资料中有些参数已被后续版本正式替代。下面保留其用途、入口与迁移关系，避免把不同年代的安装步骤混用；需要核对原始文本时，可查看 [2026 年 9 月历史页](https://gitee.com/ITdos/microi.net/blob/aff8484110f0927962091387aa8742e55303862d/microi.doc/docs/doc/getting-started/docker-run.md)。

| 较早资料 | 当前用法与兼容边界 |
| --- | --- |
| `microi-offline-prepare.sh`、`install-microi-offline.sh`、`microi-offline.zip` 三文件离线流程 | 已由本页经过校验的单个自解压 ZIP 和 `offline/prepare.py` 取代；旧包要求预装 Docker / Compose / unzip / OpenSSL，不应把这些旧前提套到新版包。上传仍可用 scp / SFTP，完成字节校验后按对应版本入口安装 |
| 默认 `7000` / `7100` 端口段、Ollama / Qdrant 自动安装 | 当前安装器从 `61600` 顺序选段，默认跳过平台 Schema 向量服务；旧现场继续按原 Compose 端口访问，不因读到新文档就改端口或卸载已有模型 |
| Watchtower 每 10 秒自动更新、更新停止容器并清理镜像 | 已由 Microi.Panel 受管更新、维护窗口与回滚取代，保留原启停状态和迁移说明，不恢复旧危险默认；离线环境使用本地镜像，不把启动更新器当作已经升级 |
| 批量截断 Docker 内部日志、按占用直接 `rm -rf` | 使用本页日志轮转、指定容器日志导出与磁盘安全回收；不写入 Docker 内部日志文件，不删除未知归属数据 |
| 全部吾码容器统一加入 `microi.slice` | 当前共享池仅用于 API 与新建主数据库；面板独立限额，其它服务按各自配置运行。NAS 不默认启用 systemd Slice |
| MySQL “8 GB 优化”固定 `5G` 缓冲、较大连接/IO参数 | 当前保留完整 16 GiB 示例并按预算调整。旧 `innodb_flush_log_at_trx_commit=2` / `sync_binlog=1000` 代表持久化取舍，SSD 不会使延迟刷盘天然无风险；不能把旧套餐直接覆盖生产配置 |
| 翻译服务通过额外 API 环境变量配置 | 已改为 SaaS 引擎的翻译 Provider / URL / Key；生产 API 仍只接受本页十项启动配置。独立翻译服务的自身环境变量继续按其 Compose 配置 |
| Vue 2 / .NET 8、旧 `microi-os` / `microi-client` 镜像名 | 仅用于原版本维护。当前源码使用 .NET 11、Vue 3、`microi-web` 和下文的打包目录 |

已有项目确需保留 Schema 向量增强时，部署 Ollama、`nomic-embed-text` 与 Qdrant 后，还需由管理员在 **AI 引擎 → 向量数据库（可选）** 配套核对 `EnableVectorDatabase`、`EmbeddingApiUrl`、`QdrantHost`、`QdrantPort`、`QdrantApiKey`。默认关闭或字段为空时不连接、初始化或同步向量服务；安装容器不会自动打开开关，也不会批量改写 `mic_ai`。HTTP 与旧 gRPC 的 collection / 向量维度要与实际模型输出一致，不能沿用早期把 `nomic-embed-text` 一概写成 384 维的描述。详见 [AI 引擎的 Schema 检索与可选向量配置](../system-engine/ai-engine.md)。这条兼容链路与视觉行为模型无关。


## 本地 Docker 环境与镜像打包

### 本地安装 Docker Desktop

- 下载地址：[Docker Desktop](https://docs.docker.com/get-started/get-docker/)。Windows 使用满足官方要求的 WSL 2 / 虚拟化环境；Windows 家庭版可运行 Linux 容器，不能沿用旧文“家庭版完全不支持”的结论。Windows 容器与 Linux 容器的版本要求不同，见 [Windows 安装要求](https://docs.docker.com/desktop/setup/install/windows-install/)。本页吾码镜像使用 Linux 容器。
- 镜像仓库可选择[阿里云容器镜像服务](https://cr.console.aliyun.com/cn-hangzhou/instances)，或自行搭建 [Harbor](https://goharbor.io/)。账号套餐、区域与访问权限以实际开通情况为准。
- 官方平台版本统一通过源码根目录 `Microi一键编译发布.sh` 发布；下面保留手工打包知识，用于自己的镜像仓库和独立测试，不替代官方版本检查、验收与回滚流程。

### 本地打包并上传 Docker 镜像：后端

当前 API 使用 .NET 11，运行镜像包含 ASP.NET Core 11。先使用 Release 的 `dotnet publish` 生成可运行产物，再使用 `Microi.Server/Microi.net.Api/Dockerfile.runtime`。当前最小构建目录为 `Microi.net.Api/bin/Release/`，其中放置 `Dockerfile` 与 `publish/`。 旧版 .NET 8 的 `COPY net8.0/` 不适用于当前项目。构建目录使用 `dotnet publish` 的可运行输出。

下面是当前运行时 Dockerfile。构建机需已有依赖访问权限；Node 运行时也是现有后端运行依赖，不能只留下 .NET 基础镜像。

<details>
<summary>展开本地打包并上传 Docker 镜像：后端的代码</summary>

```dockerfile
ARG MICROI_NODE_IMAGE=docker.io/library/node:22-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
ARG MICROI_ASPNET_IMAGE=registry.cn-hangzhou.aliyuncs.com/microios/dotnet-aspnet:11.0.0
FROM ${MICROI_NODE_IMAGE} AS node-runtime
FROM ${MICROI_ASPNET_IMAGE} AS base
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY publish/ /app
WORKDIR /app
EXPOSE 80
RUN ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && echo 'Asia/Shanghai' >/etc/timezone
CMD ["dotnet", "Microi.net.Api.dll", "--urls", "http://0.0.0.0:80"]
```

</details>

在源码根目录打开 Bash，准备独立构建产物；共享开发机上不要同时覆盖正在发布的目录：

<details>
<summary>展开本地打包并上传 Docker 镜像：后端的代码</summary>

```bash
dotnet publish Microi.Server/Microi.net.Api/Microi.net.Api.csproj -c Release -o Microi.Server/Microi.net.Api/bin/Release/publish
cp Microi.Server/Microi.net.Api/Dockerfile.runtime Microi.Server/Microi.net.Api/bin/Release/Dockerfile
```

</details>

在 `Microi.Server/Microi.net.Api/bin/Release/` 保存并执行自己的 `publish.sh`。先填写真实仓库与版本，交互式登录输入密码；脚本成功推送仍需独立回读镜像摘要及部署验收。

<details>
<summary>展开本地打包并上传 Docker 镜像：后端的代码</summary>

```bash
set -eu
registry='registry.cn-hangzhou.aliyuncs.com'
namespace='你的镜像命名空间'
read -r -p '请输入镜像仓库账号：' registry_user
read -r -p '请输入本次 API 版本号：' release_version
case "$release_version" in ''|*[!A-Za-z0-9_.-]*) exit 1;; esac
docker login --username "$registry_user" "$registry"
docker build -t "$registry/$namespace/microi-api:$release_version" .
docker push "$registry/$namespace/microi-api:$release_version"
# 只有确认需要更新该仓库的浮动标签时，再执行下面两行。
# docker tag "$registry/$namespace/microi-api:$release_version" "$registry/$namespace/microi-api:latest"
# docker push "$registry/$namespace/microi-api:latest"
```

</details>

### 本地打包并上传 Docker 镜像：前端

- 在 `Microi.Client` 使用 `npm ci` 安装锁定依赖，再执行 `npm run build`，默认面向 Chrome / Edge 107+、Firefox 104+、Safari 16+。
- 只有明确需要兼容 Chrome 49 的存量客户才使用 `npm run build:legacy`；它会额外生成 legacy 包，显著增加构建时间和体积，交付前必须在客户真实旧浏览器验证。
- 当前发布目录为 `Microi.Client/bin/Release/`，最小构建上下文为 `Dockerfile`、`default.conf`、`dist/`。正式流程会生成这些文件；手工打包时从当前源码构建输出准备同样的目录，不复制旧产物。

保留前端 Dockerfile 与运行时地址替换方式。旧文的 Vue 2 与 Vue 3 两段 `FROM` 是历史二选一示例；不要拼在一个文件里，也不要把旧 `window.OsClient` 替换规则套在当前 `var OsClient` 模板上。

<details>
<summary>展开本地打包并上传 Docker 镜像：前端的代码</summary>

```dockerfile
# 使用当前发布配置选定的 Nginx 镜像。
ARG MICROI_NGINX_IMAGE=registry.cn-hangzhou.aliyuncs.com/microios/nginx:acs-sample-20260909
FROM ${MICROI_NGINX_IMAGE}
COPY dist/ /usr/share/nginx/html/
COPY default.conf /etc/nginx/conf.d/default.conf
CMD ["/bin/bash", "-c", "sed -i \"s@var OsClient = '';@var OsClient = '$OsClient';@;s@var ApiBase = '';@var ApiBase = '$ApiBase';@;s@var FileServer = '';@var FileServer = '$FileServer';@;s@var OsClientType = '';@var OsClientType = '$OsClientType';@;s@var ApiCustom = '';@var ApiCustom = '$ApiCustom';@\" /usr/share/nginx/html/index.html && nginx -g \"daemon off;\""]
```

</details>

`default.conf` 保留单页应用的路由回退。下方为最小可用配置；正式发布目录中的配置还包括 Gzip、缓存与扫描拦截，应优先沿用。`OsClient`、`ApiBase` 等部署参数必须是经过校验的真实标识与地址，不能包含任意 Shell / sed 字符。

<details>
<summary>展开本地打包并上传 Docker 镜像：前端的代码</summary>

```nginx
server {
    listen 0.0.0.0:80;
    root /usr/share/nginx/html;
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
    }
    location ~* \.html$ {
        expires -1;
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }
}
```

</details>

旧文示例对静态资源设置 `Access-Control-Allow-Origin '*'`，仅用于允许跨源读取静态资源；它不能代替 API 的租户鉴权或带凭据 CORS。需要时在实际反向代理的静态资源规则中配置，不能把它作为全站 API 放行策略。

前端镜像发布与后端相同，使用当前产品镜像名 `microi-web`；旧 `microi-os` / `microi-client` 名称仅用于旧仓库兼容。

<details>
<summary>展开本地打包并上传 Docker 镜像：前端的代码</summary>

```bash
set -eu
registry='registry.cn-hangzhou.aliyuncs.com'
namespace='你的镜像命名空间'
read -r -p '请输入镜像仓库账号：' registry_user
read -r -p '请输入本次 Web 版本号：' release_version
case "$release_version" in ''|*[!A-Za-z0-9_.-]*) exit 1;; esac
docker login --username "$registry_user" "$registry"
docker build -t "$registry/$namespace/microi-web:$release_version" .
docker push "$registry/$namespace/microi-web:$release_version"
# 确认发布后才更新浮动标签。
# docker tag "$registry/$namespace/microi-web:$release_version" "$registry/$namespace/microi-web:latest"
# docker push "$registry/$namespace/microi-web:latest"
```

</details>

Bash 脚本在 Git Bash / WSL / Linux 中运行；Windows CMD 不能直接解释 `read`、`$变量` 或 Bash 的 `case`。如维护 `.bat`，需单独使用 CMD 语法，不能只改扩展名。

### 登录 Docker 容器镜像服务

```bash
docker login --username '你的账号' registry.cn-hangzhou.aliyuncs.com
```

按 Docker 提示输入密码。自动化发布使用受保护凭据源和 `--password-stdin`；不用明文 `--password=...` 参数。不要将本机 Docker 凭据目录打进镜像或部署包。

## 服务器安装 Docker 环境 {#服务器安装-docker-环境}

可通过 Linux 官方仓库、宝塔、1Panel 等面板准备 Docker。吾码一键安装器会检查并复用可用的 Docker 与 Compose V2，不必重复安装；群晖使用 Container Manager，不执行下方 systemd 命令。各发行版手工安装参考 [Docker Engine 官方说明](https://docs.docker.com/engine/install/)。

保留原来的便利脚本方式，但先保存并检查下载内容；已有生产 Docker 不用便利脚本覆盖升级：

<details>
<summary>展开服务器安装 Docker 环境的代码</summary>

```bash
# 仅用于已确认需要新装的 Linux 宿主；先检查脚本内容与目标发行版。
curl -fsSL https://get.docker.com -o get-docker.sh
less get-docker.sh
sudo sh get-docker.sh --mirror Aliyun
sudo systemctl start docker
sudo systemctl enable docker.service
docker version
docker compose version
```

</details>

## Docker 常用命令 {#docker-常用命令}

在实际 Compose 目录执行，服务名以现场编排为准。先看日志，再判断故障；不要为腾空间删除数据库目录、持久卷或整体清空 Docker 缓存。

<details>
<summary>展开Docker 常用命令的代码</summary>

```bash
docker compose ps
docker compose logs --tail=100 microi-api
docker stats --no-stream
# Docker 标准输出通过 logging.max-size / max-file 控制轮转。
# 导出明确指定的容器日志，不修改 Docker 内部日志文件；日志文件只给管理员读取。
umask 077
mkdir -p /microi/logs/exports
docker logs --since 24h --timestamps microi-api > /microi/logs/exports/microi-api.txt 2>&1

# 按需要单独执行；用现场核验的精确容器名替换。
# docker restart 容器名称     # 重启这一容器，会中断其服务
# docker stop 容器名称        # 停止这一容器
# docker rm 容器名称          # 删除已停止容器，先核对数据挂载与重建方式
# docker inspect 容器名称     # 含环境变量，可能有秘密，不对外粘贴完整输出
# docker exec -it 容器名称 sh # 进入容器；镜像不一定包含 bash/vim

# 只盘点明确的数据目录；跨文件系统或未知归属目录另行核对。
du -h --max-depth=1 /microi | sort -h
find /microi -xdev -type f -size +100M -exec ls -lh {} \;
ls -lh
pwd
find . -maxdepth 1 -type f -exec du -m {} \; | sort -n
docker system df -v
docker image ls --filter dangling=true
docker info --format '{{.DockerRootDir}}'
df -h
df -i
```

</details>

历史资料中的 `docker rm -f` 会强制中断并删除运行中容器，不是例行诊断命令。容器内临时 `apt-get install vim` 或编辑文件会随重建丢失；正式配置应修改挂载文件或镜像源码。确需在已有 Vim 中操作时，按 `i` 编辑，按 Esc 后输入 `:wq` 保存退出。旧 `find` 示例缺少的 `\;` 已补齐；`rm -rf`、卸载 RPM 或全局 prune 不作为按空间大小自动处理的建议。

### 磁盘容量与安全回收

频繁更新镜像后，旧镜像可能继续占用空间。Docker 日志、数据库数据、备份和构建缓存
也可能是主要占用来源，应先盘点实际 Docker 数据盘、数据库数据盘的字节与 inode。
`docker system df` 中的可回收估算不等于最终腾出的文件系统空间。

| 命令 | 实际作用 | 生产使用边界 |
| --- | --- | --- |
| `docker image prune` | 清理没有标签且没有容器引用的镜像 | 仍可能包含其它项目的镜像，先核对归属 |
| `docker image prune -a` | 清理没有任何容器引用的镜像，包括带标签的镜像 | 可能清掉本地回滚镜像、预拉取镜像，不作为默认定时策略 |
| `docker volume prune` | 清理符合条件的未引用数据卷 | 未引用不代表数据无价值，不自动执行 |
| `docker builder prune` | 清理构建缓存 | 仅拉取镜像的运行服务器通常收益有限，构建机另配保留策略 |

`-f` 的含义是跳过交互确认。连续执行三次 `docker image prune -a -f` 仍然只处理镜像，
不会因此清理数据卷或构建缓存。数据库卸载、重建期间暂时未引用的数据卷应继续保留。

**磁盘治理安装候选已实现，必须实际运行新版安装器后才会启用；旧服务器不会仅因文档更新而自动开启：**

| 位置 | 职责 |
| --- | --- |
| `install-microi.sh` | 安装独立宿主维护任务、登记本部署资源、配置日志轮转并检查拉取所需空间 |
| 宿主维护任务 | 使用一份主机策略和独占锁，即使业务 API 停机仍能监测并回收符合条件的历史应用镜像 |
| 吾码服务器面板 | 编辑同一策略、预览具体镜像、手动执行及展示回执、预警和任务健康 |
| 业务 API | 展示诊断或告警、连接面板入口；不取得 Docker socket，不重复调度主机删除任务 |

新版默认开启安全回收：每 15 分钟检测，北京时间每天 03:00 回收；使用率达到 85% 或可用空间不足
5 GiB 时提前预警；达到 90% 或更新空间预算不足时暂停新的下载与自动更新。
阈值还须结合磁盘大小、镜像展开峰值、备份、数据库增长和 inode 调整，不能保证永不满盘。

自动回收仅限登记的吾码 API/Web 历史镜像：保留当前版本和至少两个不同历史版本，另外保留最近验证通过的回滚版本；首次接入的历史候选不会冒充已验证版本，
连续未使用满 7 天后才进入候选。保留所有容器（包括已停止容器）引用的镜像、预拉取目标、
未结束更新任务及恢复计划的镜像。删除前再次核对完整镜像 ID、标签、引用、任务锁和策略版本，
使用不带强制标志的精确镜像删除；状态变化则跳过，不改成全局清理。

默认不自动删除任何数据卷、停止容器、数据库文件、备份或其它项目镜像，也不直接截断
Docker 内部日志。当前一键安装已对 API/Web 的 `json-file` 配置 `10m × 10` 日志轮转；
它限制容器标准输出，不限制数据库自身日志或挂载目录内的应用日志。
回收后分别核对实际可用字节、inode、应用和数据库健康，空间不足时继续告警、扩容或迁移数据。

新版安装器内置同一份宿主维护源码，不依赖业务 API 的定时任务。现有平台只安装磁盘维护时，
在已核对的新版脚本目录执行 `sudo bash install-microi.sh --disk-guard-install`，不会进入数据库初始化。
该命令也用于升级旧版宿主磁盘维护服务。新版直接沿用原 SQLite 账本、维护策略、历史镜像登记、操作保护和任务回执。验收失败时恢复原服务定义，保留原账本。宿主机先有 Docker 和 systemd，使用 `sudo /opt/microi-disk-guard/current/microi-disk-guard status` 核验服务版本及监测状态。
常规安装、更新和镜像拉取复用 `microi-disk-guard.service` 的主机锁与容量预检；达到保护线先尝试
原规则内的小批量回收，仍不足则停止本次客户端，不关闭数据库。外部 Watchtower 或手工 Docker 命令
不会自动受该入口拦截，应迁移到面板更新流程并处理其它增长来源。

在新面板“磁盘与安全清理”中查看策略、真实采样、候选与保留原因、手动任务和回执。
数据持久化在 `/var/lib/microi-disk-guard`，root 控制 socket 位于 `/run/microi-disk-guard/control.sock`，
不开放 TCP 端口。已关闭的自动清理策略在升级时保持关闭，监测继续；关闭页面或面板容器不停止宿主任务。
系统盘、Docker 数据盘及登记容器的可写绑定盘均参与监测。默认余量 5 GiB、闲置 7 天和两版历史保护可在页面调整。

宿主巡检、容量拦截、清理回执和策略变更由 `Microi.net.Api` 写入主租户的 MongoDB 系统日志，可按 `Source=Microi.HostDiskGuard` 查询。MongoDB 或 API 暂不可用时，事件保存在宿主的持久目录里。API 恢复后继续按原事件编号和发生时间补传，MongoDB 确认后才清除本地待传文件。

API 收到新文件通知后批量投递，空闲时每 5 分钟补扫。MongoDB 故障期间逐步延长重试间隔，恢复后每批最多处理 64 个文件，批次之间至少间隔 1 秒。

新版一键安装和应用修复会为本机主 API 配置日志目录。手工编排先安装或升级宿主维护服务，再将以下绑定加入该 API 的 `volumes`。一个宿主只给同一个主租户的 API 配置这个目录，并确认容器运行帐号可读写。

```yaml
volumes:
  - type: bind
    source: /var/lib/microi-disk-guard/logs
    target: /app/host-disk-guard-logs
    bind:
      create_host_path: false
```

既有自定义容器名需先由管理员明确登记，不能凭名字包含 microi 扩大删除范围。仅 `api/web` 参与
对应仓库历史镜像回收；`data` 只监测数据盘。失败与待恢复任务的保护不自动过期，核对并完成原任务后才释放。
发布状态与安装候选验收见[吾码面板说明](#吾码服务器运维面板)。


## MySQL 注意事项 {#mysql-注意事项}

### 版本、大小写与恢复配置

可通过服务器面板原生安装，或使用本页 MySQL Compose。按业务兼容性与维护周期选择版本。新建空数据目录时设置 `lower_case_table_names = 1`，以兼容表名大小写；已有 MySQL 8.0 数据目录不能直接改此项。旧“删除全部数据库再重建”做法不适用于客户生产库：先备份，在独立新实例恢复验证，再安排迁移。

Ubuntu 24 + 宝塔 MySQL 8.0 的历史案例曾在修改 3306 端口后无法启动。先检查真实日志、监听和访问规则；如保留 3306，仍须核对冲突和来源限制，不能假定所有安装都有该问题。

### 1615：Prepared statement needs to be re-prepared

宝塔 MySQL 5.7 的旧“48–64 GB”优化套餐曾出现 `table_open_cache=4096` 而 `table_definition_cache=400`。遇到 1615 时先回读参数、表数量和日志；下面保留历史调整示例，`2000` 不是所有服务器的固定答案：

```sql
SHOW GLOBAL VARIABLES LIKE 'table_open_cache';
SHOW GLOBAL VARIABLES LIKE 'table_definition_cache';
-- 确认内存预算和原因后，由 DBA 临时调整；重启后仍需配置文件持久化。
-- SET GLOBAL table_definition_cache = 2000;
```

<details>
<summary>展开1615：Prepared statement needs to be re-prepared的代码</summary>

```ini
# 经验证后合并到实际 MySQL 配置，不能覆盖其它配置。
[mysqld]
table_definition_cache = 2000
```

</details>

### Navicat 数据传输与数据库还原报错

出现 `Incorrect datetime value: '0000-00-00 00:00:00'` 时，先查询下列值并核对旧数据。优先清理或转换零日期；确需兼容导入时，在独立恢复会话按版本调整 SQL mode，导入后恢复原策略，不默认放宽整个生产实例：

```sql
SELECT @@GLOBAL.sql_mode, @@SESSION.sql_mode;
-- 仅为经过确认的独立恢复会话保留原值；完成后还原。
SET @previous_sql_mode = @@SESSION.sql_mode;
-- DBA 在此按数据与 MySQL 版本设定所需的 SESSION sql_mode 后导入。
-- SET SESSION sql_mode = '经过确认的兼容模式列表';
-- 导入结束或放弃时执行：
SET SESSION sql_mode = @previous_sql_mode;
```

原文建议移除 `NO_ZERO_DATE` / `NO_ZERO_IN_DATE`；是否足够还取决于严格模式和数据。旧 MySQL 5.7 配置中的 `NO_AUTO_CREATE_USER` 已从 MySQL 8.0 移除，不能照抄，否则会产生新错误。参见 [MySQL 8.0 SQL mode](https://dev.mysql.com/doc/refman/8.0/en/sql-mode.html)。

还原出现 `Dumping data for table [SQL] Process terminated` 时，先检查客户端和服务端完整错误；如果确认为大包限制，可按预算调整下面的历史示例值，并在恢复后回读验证：

<details>
<summary>展开Navicat 数据传输与数据库还原报错的代码</summary>

```ini
[mysqld]
max_allowed_packet = 512M
net_buffer_length = 16384
```

</details>

### root 连接权限与运行诊断

宝塔安装后 root 无法从 API 所在网络登录时，先从服务器交互式登录并查询实际账号与授权。连接密码只在提示中输入：

```bash
mysql -u root -p
```

```sql
SHOW DATABASES;
SELECT CURRENT_USER(), USER();
SELECT User, Host FROM mysql.user;
SHOW GRANTS;
-- 当前连接数、明细、活跃来源与历史峰值。
SHOW STATUS LIKE 'Threads_connected';
SHOW PROCESSLIST;
SELECT user, host, db, command, time, state, info
FROM information_schema.processlist
WHERE command != 'Sleep';
SHOW STATUS LIKE 'Max_used_connections';
```

主租户安装器所需的 root 授权见“复用已有 MySQL / MinIO”。由数据库管理员给实际 Docker 网络来源配置所需权限；不恢复旧 `UPDATE mysql.user SET Host='%' WHERE User='root'` 的全来源开放操作。数据库端口应受内网、防火墙或 SSH 隧道限制，不能依赖“上线以后再关”保护已有数据。

### 连接达到上限时的处理

从 9.3.5 起，打开连接失败的日志包含 `Provider`。`SqlServer` 的 `DriverNumber=0` 表示驱动返回了编号 0，具体定位还要结合 `Reason`。`OpenMs` 记录实际等待时长。`MySQL` 的 `DriverNumber=1045` 表示目标数据库拒绝认证，可按 `PoolId` 核对对应租户连接的账号、凭据和来源主机授权。后台任务的 `Stage=Schema` 和 `Stage=Claim` 分别标识检查任务表与领取任务，记录中的租户是实际访问的租户。

`Too many connections` 是数据库实例总容量不足，`obtaining a connection from the pool`
是应用连接池借用超时。200 是否过低取决于节点数、池数和其它客户端；几百个 `Sleep`
可能是正常池复用，不能据此认定泄漏。比较两个业务窗口的新增拒绝次数、历史峰值、
活跃事务和连接来源，再确定是容量、慢 SQL、长事务还是连接未归还。

新安装器在内存允许时推荐 500，最高 800，不再把低核数直接当连接容量限制。
它先服从数据库自身的容器内存硬帽，以约 40% 规划 buffer pool，另保留约 25% 给查询，
扣除日志、key buffer 与固定开销，再以 8 MiB/连接作容量估计；内存不足会降低并显示实际值。
该估计不保证所有连接同时执行大临时表等重查询，需要结合真实负载验证。

升级框架后，未显式设置的 MySQL 业务池默认上限为 100，最小池为驱动默认的 0；
显式 `Max Pool Size`、`Min Pool Size` 和 `Connection Lifetime` 保持原值。
MySQL 业务连接从启动起即可使用连接串的完整 `Max Pool Size`。例如配置 500 时，第 65 个借用继续由驱动处理。池随业务按需打开连接，实例采样、拒绝计数和驱动错误不会自动降低配置额度。数据库暂不可达时，每池独立退避并由一次探测恢复；自动升级在同一池内为在线请求预留容量。管理员显式配置的“同时打开连接数”只在建连期间生效。

`MaximumPoolSize` 和 `EffectiveAdmissionLimit` 反映当前 MySQL 池的驱动上限。`OpenedByOrm`／`AdmittedConnections` 是 ORM 观测到的已打开连接。前台不经过 ORM 二次借用队列，`WaitingForAdmission` 为 0；驱动自己的等待不在此计数中。`AdmissionDenials` 统计维护因资源竞争而让出的次数。

读写池、Quartz、多个租户/节点和其它客户端都可能独立占用同一实例：合计配置上限
应小于服务器 `max_connections`，并留出管理员、备份和滚动发布余量。例如两节点各有
100 的业务池和 100 的 Quartz 池，合计 400；另有独立读池时必须继续计入。

在已有 SaaS 主/读数据库连接串中按预算设置池参数，不添加 API 环境开关。
`Connection Lifetime=300` 是归还时淘汰过龄连接，不是空闲超时。
MySql.Data 会周期回收空闲连接；设置较大的 `Min Pool Size` 会保留相应连接。
详见 [Connector/NET 连接池说明](https://dev.mysql.com/doc/connector-net/en/connector-net-connections-pooling.html)。

已有数据库不会随安装器或平台升级自动放大上限。先检查主机内存、连接来源与各节点
池预算，备份当前数据库配置，再由数据库管理员调整并回读实际值和后续拒绝增量。
程序不因拒绝连接自动扩容、杀事务或重放 SQL；池故障可以使用
[MCP 在线连接池诊断与恢复](../system-engine/system-observability.md#连接池耗尽时通过-mcp-在线恢复)。

API 更新后，主租户的签名、登录元数据、受管接口和必需物理字段先完成校验。宿主开始监听后才逐租户维护商城。同版本基础包只有接口漂移时，定向修复并回读接口、菜单、页面和运行资产；仍有缺项才导入完整恢复包。全新租户开通继续验收商城入口。

业务请求报 `Database connection admission limit reached` 时，同时查看故障节点的 `EffectiveAdmissionLimit`、`AdmittedConnections`、`WaitingForAdmission` 和实例计数。自动升级共享原有驱动池，池有多个名额时为普通请求保留容量。`DatabaseMaintenanceDeferred` 表示本轮维护让出名额，协调器先处理其余租户，再有限次退避重试。MQTT 权限开关读库失败时暂停服务，恢复后自动重读。

```sql
SELECT @@hostname, @@port, @@GLOBAL.max_connections;
SHOW GLOBAL STATUS WHERE Variable_name IN
  ('Uptime','Threads_connected','Threads_running','Max_used_connections','Connection_errors_max_connections');
```

在故障期间对同一实例采样两次。数据库重启会改变这些计数的观察窗口。MySQL 1042 表示建立连接失败；结合 API 的 `PoolId`、`DiagnosticId`、驱动错误及租户主库/读库地址判断。Redis 续租积压时，留意重试和租约丢失记录。HTTP 网关排查应从 API 容器向 `127.0.0.1:80` 请求同一业务路径，带上原请求的 Host 和租户信息，再与公网响应对照。


## Redis 注意事项 {#redis-注意事项}

API 通过容器 DNS 与内部端口连接，密码与实际 Redis 保持一致；不要将 Redis 暴露到公网。保留原来的运行状态、监控和连接数诊断，改用隐藏密码提示，修正原示例把 Redis 端口写成 MySQL `3306` 的错误：

<details>
<summary>展开Redis 注意事项的代码</summary>

```bash
# 检查 Redis 运行状态；使用现场容器名。
docker exec -it microi-redis redis-cli --askpass INFO stats
# 检查连接数。
docker exec -it microi-redis redis-cli --askpass INFO clients
# 确需排查命令时短时间监控，Ctrl+C 结束；输出可能包含业务数据。
docker exec -it microi-redis redis-cli --askpass MONITOR
# 原生 Redis 的本机连接，端口按现场配置修改。
redis-cli -h 127.0.0.1 -p 6379 --askpass MONITOR
```

</details>

使用 ACL 用户时另加 `--user 实际用户`；启用 TLS 的实例使用相应证书与 `--tls` 参数。`MONITOR` 会增加负载并暴露命令内容，只对有权限的短时排查使用，不长期后台运行或对外分享原始输出。见 [Redis CLI 认证说明](https://redis.io/docs/latest/develop/tools/cli/)。

## MinIO 注意事项 {#minio-注意事项}

私有桶禁止匿名访问，公有桶仅按需要开放下载；`ApiBase`、`FileServer` 和公有端点使用浏览器可访问地址，容器互访使用服务 DNS，容器内 `localhost` 只指向自己。

MinIO 反向代理应保留原始 Host，避免上传可用但签名下载失败。将下面指令合并到实际代理 `location`，不要覆盖现有 upstream、HTTPS 或大文件限制：

<details>
<summary>展开MinIO 注意事项的代码</summary>

```nginx
proxy_set_header Host $http_host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

</details>

签名请求的主机、协议和端口要与生成 URL 一致。OSS、CDN、负载均衡也应按各自签名和代理规则验证，不能沿用旧文“默认不会有问题”的绝对结论；验收分别覆盖私有桶授权下载、公有桶下载与大文件上传。

## 发行维护

### 发行机的依赖镜像同步

安装器与平台构建使用同一阿里云 `microios` 镜像源，包括 SQL Server、PostgreSQL、
MySQL、Redis、MongoDB、MinIO、.NET 和 Nginx。上游版本与摘要统一维护在源码
`Microi.Server/tools/dependency-images.json`，不要求客户逐次从 Docker Hub/MCR 下载。

有发布权限的联网发行机执行：

```bash
bash Microi一键编译发布.sh --mirror-dependencies
node Microi.Server/tools/dependency-images.mjs verify
```

脚本读取本机私有 `Microi一键编译发布配置.json` 的 Region、Namespace、Username、Password，
以标准输入登录，不把密码写入命令或日志。需先安装官方 `regctl`；Windows 可通过
`MICROI_RELEASE_REGCTL` 指向已核验的工具路径。只同步一类可用 `--scope=build|test|install`。
网络受限时可设置发行脚本进程变量 `MICROI_RELEASE_SOURCE_MIRROR=daocloud`，但仍固定并验证
原始 SHA-256，不接受不同版本替代；复制保留源镜像支持的全部 CPU 架构。
回执保存在 `.tmp/dependency-images/`。商业数据库镜像仍需相应许可和再分发授权。


### 自行制作离线包 {#自行制作离线包}

普通部署直接使用[本页上方的离线安装包](#离线一键安装吾码)。需要重新冻结在线安装器和镜像时，在有互联网、Python 3.11+ 和至少 25 GiB 可用空间的管理机取得完整官方源码，在源码根目录执行：

```sh
python3 '数据库、案例、文档、资料/offline/prepare.py' --output-dir /data/microi-offline-build --refresh-inputs
```

制包机器不要求 Docker。构建器下载并校验镜像层、Docker/Compose、宿主工具和标准空库，生成 `microi-offline-linux-x86_64.zip`、同名 `.sha256`、`release.json` 与包内清单。网络中断后可沿用同一目录续做；不传 `--refresh-inputs` 时继续使用上次冻结的脚本输入。不要把校验文件、制包结束或镜像成功导入视为实装通过，重新制包后仍须在目标操作系统执行真实断网安装验收。

离线入口复用包内冻结的 `install-microi.sh`，沿用其端口、主租户初始化、空库导入和健康检查；所有镜像只允许本地加载，缺失或身份不符立即停止。首次安装服务器面板采用「仅手动」更新策略。缺少 Docker/Compose 时使用包内环境，已有健康 Docker 时只复用，不覆盖原配置或其它容器。

---


</div>
