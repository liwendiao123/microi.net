---
outline: [2, 2]
---

# Docker 部署

在 Linux 服务器安装 Microi吾码。**新装选 ①，已有环境更新选 ②；③ 是移除容器，请谨慎操作。**

<div class="mci-docker-guide">

## 最重要的 3 条命令 {#最重要的-3-条命令}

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

<div class="mci-docker-command is-remove">

<span class="mci-docker-command__number">03</span>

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

**附加能力**：服务器运维面板、OCR、翻译。[视觉引擎使用独立三服务编排](#vision-engine-compose)。附加能力失败只警告，不回滚已就绪的核心平台。

**手动安装**：[展开各组件独立编排](#docker-手动编排部署)，包含 MySQL、Redis、MongoDB、MinIO、API / Web 及可选服务。

</div>

<details>
<summary>下载失败？使用 GitHub 镜像</summary>

将新装或更新命令中的下载地址替换为 [GitHub 安装脚本](https://github.com/ITdos/microi.net/blob/master/数据库、案例、文档、资料/install-microi.sh) 的 Raw 地址；其余参数不变。[GitHub 源码](https://github.com/ITdos/microi.net) · [GitHub 安装说明](https://github.com/ITdos/microi.net/tree/master/数据库、案例、文档、资料)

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

## 其它安装方式

<details class="mci-docker-detail">
<summary>独立安装服务器运维面板</summary>

### 独立安装吾码服务器运维面板 {#独立安装吾码服务器运维面板}

只需要面板时执行下列命令；已有面板不必重复安装。默认端口 61890、账号 paneladmin，随机密码保存在 `/microi/panel/config/admin-password`。完整用法见[服务器运维面板](/doc/server-panel/overview.html)。

```bash
panel_url=https://gitee.com/ITdos/microi.net/raw/master/%E6%95%B0%E6%8D%AE%E5%BA%93%E3%80%81%E6%A1%88%E4%BE%8B%E3%80%81%E6%96%87%E6%A1%A3%E3%80%81%E8%B5%84%E6%96%99/install-microi-panel.sh; (if command -v curl >/dev/null 2>&1; then curl -fSL -o install-microi-panel.sh "$panel_url"; else wget -O install-microi-panel.sh "$panel_url"; fi) && sed -i 's/\r$//' install-microi-panel.sh && bash install-microi-panel.sh
```

</details>

<details class="mci-docker-detail">
<summary>完全断网：下载离线自解压安装包</summary>

### 离线一键安装吾码 {#离线一键安装吾码}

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

## 更新、维护与常见问题

<details class="mci-docker-detail">
<summary>已有环境怎样更新？</summary>

使用上方第 ② 条命令，一键更新/修复 **API 与 Web 前端**。修复器先备份 Compose、容器元数据及旧镜像；保留数据库、Redis、MongoDB、MinIO、外部服务和全部数据卷。失败会尝试恢复旧镜像，更新期间有短暂中断。

普通帐号会在步骤 1 之前请求一次 `sudo`；没有 sudo 时先用 `su -` 切到 root。遇到 `mkdir: Permission denied`，先核对执行账号和目标目录权限，不要重新安装或删除数据。

提示“数据库连接串被截断”时，先核对原 Compose 备份和 API 的数据库连接，再使用修复命令恢复；不要重新导入空库。

Microi.Panel / 旧 Microi.Ops 正在运行时，先确认无活动任务并切为手动；不要让面板任务、旧 Watchtower 与命令行救援同时更新。原本关闭的自动更新器不会被开启。

</details>

<details class="mci-docker-detail">
<summary>已有 MySQL / MinIO：复用与凭据填写</summary>

#### 复用已有 MySQL / MinIO

- 选择 MySQL 5.7 或 MySQL 8.0 后，可选择“使用已有 MySQL 服务”，再填写 IP/DNS、端口、`root` 帐号和该帐号的真实密码。IP 直接按 Enter 表示本机服务，容器通过 `host.docker.internal` 的 host-gateway 访问；安装器会实测连接和服务端版本，只接受与所选项一致的 MySQL 5.7.x / 8.0.x，不接受 MariaDB，也不存在“MySQL 5.8”这个版本选项。
- MySQL 主租户的安装导入、API `OsClientDbConn` 及运行时主库/读库连接统一使用 `root` 和同一密码。新装 MySQL 使用本次生成的随机 root 密码；已有 MySQL 使用输入的 root 密码，不能填写仅有单个业务库权限的普通帐号。`MICROI_EXTERNAL_MYSQL_USER` 省略或为空时默认 root，显式设置为其它帐号会在交互阶段停止。SQL Server、达梦、PostgreSQL 继续使用各自的 `sa`、`SYSDBA`、`postgres` 管理帐号。
- root 名称本身不代表权限完整：安装器从 API 所在的 `microi` Docker 网络，以真实认证到的 `root@Host` 只读检查全部库级权限、`CREATE USER`、`GRANT OPTION`、帐号查询权限和主库可写状态，并拒绝 MySQL 8.0 的库级部分撤权。导入前先检查，导入后在启动 API 前再打开主租户库复核；已有服务权限不足时停止并提示管理员处理，不自动修改已有服务的授权。授权依据见 [MySQL 官方权限说明](https://dev.mysql.com/doc/refman/8.0/en/privileges-provided.html)。
- 主租户数据库连接由 API 的十项启动配置提供，不把 root 密码复制到 `sys_osclients.DbConn/DbReadConn`。子租户继续使用平台为其分配的独立数据库帐号。已安装环境不会因下载新脚本而自动更换凭据：若现场 API 仍使用普通帐号，应先备份编排，把 `OsClientDbConn` 更新为可从 Docker 网络登录、授权完整的 root 连接，再按下方 `--repair-app` 流程更新应用；不要重新导入或删除已有业务数据库。
- MySQL 连接信息确认后，仍可选择吾码官方标准空业务数据库，或指定服务器上的自定义 SQL ZIP。目标数据库不存在时会创建，已存在但为空时会导入；若已经含有表、视图、存储过程或事件，安装器为保护客户数据会停止，不覆盖、不合并、不删除。
- 数据库初始化包选定后，可选择“使用已有 MinIO 服务”，填写 API IP/DNS、端口、HTTP/HTTPS、Access Key、Secret Key、私有桶、公有桶、浏览器可访问地址和可选 Region。安装器使用临时 `mc` 客户端验证凭据，创建或复用两个桶，并确保私有桶禁止匿名访问、公有桶允许匿名下载，然后把端点和桶配置写回当前 SaaS 主租户。
- 本机已有 MySQL/MinIO 不能只监听 `127.0.0.1`，必须允许 Docker host-gateway 到达；远程服务还需提前放通来自安装服务器的网络和帐号权限。客户已有服务的密码/密钥不会在安装结果或失败恢复摘要中回显。

自动化运行可预置以下选择，其余既有提示仍按脚本要求提供输入：

- MySQL：`MICROI_DATABASE_CHOICE=1|2`、`MICROI_MYSQL_SERVICE_MODE=external`、`MICROI_EXTERNAL_MYSQL_HOST`、`MICROI_EXTERNAL_MYSQL_PORT`、`MICROI_EXTERNAL_MYSQL_USER`、`MICROI_EXTERNAL_MYSQL_PASSWORD`。
- MinIO：`MICROI_MINIO_SERVICE_MODE=external`、`MICROI_EXTERNAL_MINIO_HOST`、`MICROI_EXTERNAL_MINIO_PORT`、`MICROI_EXTERNAL_MINIO_USE_SSL`、`MICROI_EXTERNAL_MINIO_ACCESS_KEY`、`MICROI_EXTERNAL_MINIO_SECRET_KEY`、`MICROI_EXTERNAL_MINIO_PRIVATE_BUCKET`、`MICROI_EXTERNAL_MINIO_PUBLIC_BUCKET`、`MICROI_EXTERNAL_MINIO_PUBLIC_ENDPOINT`、`MICROI_EXTERNAL_MINIO_REGION`。

密码和 Secret Key 应只通过当前安装进程的临时环境注入，不要写入命令历史或长期配置文件。

</details>

<details class="mci-docker-detail">
<summary>端口分配、容器网络和 MQTT / TCP 启用条件</summary>

### 📋 端口分配表（默认从 61600 开始）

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

<details class="mci-docker-detail">
<summary>CPU / 内存保护：共享池、低内存降级与旧安装补配</summary>

### 🛡️ 宿主机 CPU / 内存保护

Docker 的 `cpus`、`mem_limit` 是**单容器**上限。如果给 API 和数据库各写“整机 95%”，两个容器并发时仍可能把宿主机耗尽；如果按固定比例拆分，又会出现 16 GiB 服务器上的 API 只能使用 2 GiB 之类的不合理限制。

当前一键安装使用 **共享父 cgroup**，但只把 **吾码 API + 本脚本创建的主数据库** 放入同一个 `microi.slice`。CPU、内存只限制这两者的合计，不给 API 和数据库固定拆分份额：数据库空闲时 API 可以使用整个共享池，API 空闲时数据库也可以使用整个共享池；两者同时繁忙时，合计仍不能突破父级硬上限。

- CPU 总预算：`宿主机逻辑 CPU 数 × 95%`，留出 5% 给宿主机和宝塔等进程。
- 内存总预算：`向下取整(宿主机总内存 MiB × 95%)`，剩余部分留给宿主机。计算后的 API + 主数据库共享预算不足 1 GiB 时，安装器会停止。
- 安装器创建持久化的 `/etc/systemd/system/microi.slice`。Docker 使用 `systemd` cgroup 驱动时，Compose 写入 `cgroup_parent: microi.slice`；使用 `cgroupfs` 时写入 `cgroup_parent: /microi.slice`。
- 当前一键安装只支持由宿主机 systemd 管理的 rootful Docker；检测到 rootless Docker 或不具备 CPU/内存 cgroup 控制器时，会在写入 Slice 和启动新容器前停止。
- cgroup v2 会设置父级 `MemoryMax`、`CPUQuota` 和 `MemorySwapMax=0`；cgroup v1 会设置 `MemoryLimit`、`CPUQuota`，内核启用 swap accounting 时再把父级内存与 Swap 合计限制为同一数值。
- Redis、MongoDB、Web、MinIO、Ollama、Qdrant 以及临时工具容器不加入这个共享池，也不由本方案新增 Docker CPU/内存硬限制；OCR 和 LibreTranslate 使用下述独立模型限制。
- Microi.Panel（兼容原 Microi.Ops）使用独立编排和独立资源限制（默认 512 MiB / 1 CPU），不加入 API/主数据库共享池，避免平台升级或该池耗尽时连带中断运维入口。
- OCR 和 LibreTranslate 使用独立内存保护：实际物理内存低于 **7680 MiB**（兼容标称 8 GiB 主机的内核保留量），或模型启动前可用内存低于 **2048 MiB** 时，安装器直接跳过模型拉取、初始化和启动；已有同名安装容器会停止并关闭自动重启。当前安装一旦降级，即使停止模型后空闲内存增加也不会重新启动。
- 低内存时，唯一活动主租户回读后设置 `OcrEnabled=0`、`TranslateProvider=None`，保留端点、密钥、模型和数据。禁用配置写后回读成功才刷新 API；禁用失败会明确警告，不能把“容器已停止”当成“租户配置已关闭”。`None` 是显式关闭，空 Provider 会按已保存的 URL 自动回退，不能代替它。
- 内存充足时，OCR 默认限制 **1024 MiB RAM / 1536 MiB RAM+Swap / 0.75 CPU**，翻译限制 **768 MiB RAM / 1280 MiB RAM+Swap / 0.75 CPU**，并各自保持单模型线程。实际内存低于 7680 MiB 时，新建 MySQL 的 InnoDB buffer pool 至多 **384 MiB**；已有外置数据库保持原配置。
- 低内存且完全没有 Swap 时，仅在 ext4/XFS 根分区剩余至少 4 GiB、目标文件不存在且 `fstab` 备份成功后，尝试创建权限 `600` 的 **2 GiB `/swapfile.microi`** 并登记开机启用；不会覆盖已有文件或扩大核心共享池的 Swap 上限。Swap 创建失败不取消模型停用，不能用 Swap 替代物理内存门槛。
- 复用已有 MySQL 时，外部数据库不在安装器管理的本机父 cgroup 内，因此本机共享池实际只约束吾码 API；外部数据库必须在它自己的宿主机或服务平台单独保护。
- 安装器在启动容器前回读父级 CPU、内存和 Swap 控制文件，启动每个编排前执行 `docker compose config`，启动后再用 `docker inspect` 确认 API 与本脚本创建的主数据库已进入同一 `CgroupParent`。

例如按 4 核、16384 MiB 计算，API + 主数据库共享池硬上限为 **3.8 CPU / 15564 MiB**，给宿主机留下 **0.2 CPU / 820 MiB**（整数 MiB 向下取整后的结果）：

- API 单独繁忙、数据库空闲时，可使用最多约 **3.8 CPU / 15564 MiB**，不再被固定到 2 GiB 左右。
- 数据库单独繁忙时同样可以使用共享池的全部空闲额度。
- API 与主数据库同时繁忙时，它们的**合计**最多为 3.8 CPU / 15564 MiB；其它容器不计入这个合计。

:::: warning 资源限制的真实边界
共享限制能把吾码 API 与主数据库的合计失控影响收敛在 `microi.slice` 内，但不能证明历史故障一定由吾码引起，也不能保证宝塔绝不会受影响：Redis、MongoDB、Web、MinIO、OCR 等其它容器、宿主机 nginx、宝塔和非 Docker 进程都不受这个父级约束，仍可能竞争剩余资源。共享池达到内存硬上限时，API 或数据库进程可能被 OOM Kill；达到 CPU 上限时两者会被整体节流。生产环境仍需结合 `docker stats`、容器日志和宿主机监控定位真实原因。
::::

#### 已有安装或手工 Compose 如何补上限制

此次修改不会自动重写已经生成的旧 Compose。已有环境应先备份数据库和编排文件，再创建共享 Slice，并且只把**吾码 API 与主数据库容器**加入同一个父级；其它服务如曾配置该父级，应从 Compose 中移除。下面以 4 核、16 GiB、cgroup v2 为例：

```ini
# /etc/systemd/system/microi.slice
[Unit]
Description=Microi API and primary database shared resource pool

[Slice]
CPUAccounting=yes
MemoryAccounting=yes
CPUQuota=380%
MemoryMax=15564M
MemorySwapMax=0

[Install]
WantedBy=multi-user.target
```

cgroup v1 主机把 `MemoryMax`、`MemorySwapMax` 替换为 `MemoryLimit=15564M`；旧内核还需按实际是否启用 swap accounting 设置父级 `memory.memsw.limit_in_bytes`。不要为了补这个配置直接重跑已有安装；应先备份，再按本节手工升级并重建原编排。然后确认 Docker 驱动，并只在 API 与主数据库的 Compose 中持久化对应的父级名称：

```bash
docker info --format 'CgroupDriver={{.CgroupDriver}} CgroupVersion={{.CgroupVersion}}'

# Docker CgroupDriver=systemd：API 与主数据库写 cgroup_parent: microi.slice
# Docker CgroupDriver=cgroupfs：API 与主数据库写 cgroup_parent: /microi.slice
```

```yaml
services:
  microi-api:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest
    cgroup_parent: microi.slice # cgroupfs 驱动必须改为 /microi.slice

  microi-database:
    image: mysql:8.0
    cgroup_parent: microi.slice # 与 API 完全相同
```

API 和主数据库必须使用完全相同的 `cgroup_parent`，也不要再分别写固定 `cpus` / `mem_limit`。Redis、MongoDB、MinIO、OCR、LibreTranslate、Web、Microi.Panel 以及可选 Ollama/Qdrant 不写这个属性。修改后按顺序验收：

```bash
# 1. 装载并启动共享父级
sudo systemctl daemon-reload
sudo systemctl enable --now microi.slice

# 2. 只解析、规范化并校验 Compose，不启动容器
docker compose config

# 3. 确认数据库已备份后重建当前编排；不要附加 -v
docker compose up -d --force-recreate

# 4. 回读 API、主数据库父级和 Slice 的合计硬限制，并观察一次资源占用
docker inspect microi-api --format 'CgroupParent={{.HostConfig.CgroupParent}} OOMKilled={{.State.OOMKilled}}'
docker inspect microi-database --format 'CgroupParent={{.HostConfig.CgroupParent}} OOMKilled={{.State.OOMKilled}}'
systemctl show microi.slice -p ControlGroup -p CPUQuotaPerSecUSec -p MemoryMax -p MemoryLimit -p MemorySwapMax
docker stats --no-stream
```

Docker Compose 官方文档说明 `cgroup_parent` 用于指定容器父 cgroup；Docker 对 `systemd` 与 `cgroupfs` 驱动的父级命名规则不同。Linux cgroup 的资源限制按层级向所有后代生效，子组不能逃逸父级约束。参见 [Compose 服务属性](https://docs.docker.com/reference/compose-file/services/#cgroup_parent)、[Docker 默认 cgroup 父级](https://docs.docker.com/reference/cli/dockerd/#default-cgroup-parent) 和 [Linux cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)。

:::: warning 不再推荐安装 Ollama、nomic-embed-text 和 Qdrant
对于 Microi吾码默认的 **NL2SQL、NL2V8、在线 AI 数据分析与 AI 编程** 场景，平台内置的“**大模型关键词扩展 + 当前用户权限范围内的 Schema/Skill 搜索 + 精确表/字段回读**”已经完整替代原来的 **Ollama + `nomic-embed-text` + Qdrant** 方案。一键安装脚本已固定跳过这三项：安装更快、资源占用更低，也不会连接或同步向量数据库。

Ollama 与 Qdrant 不是核心平台的新装依赖。下方视觉引擎的 Ollama 专门承担本地图片行为复核，与上述 Schema 搜索链路不同；视觉编排不需要 Qdrant。
::::

</details>

<details class="mci-docker-detail">
<summary>数据库已就绪，API 仍报 DatabaseHostInvalid</summary>

#### MySQL 已还原，API 仍报 `DatabaseHostInvalid`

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

## 视觉引擎服务器编排 {#vision-engine-compose}

已有吾码 API / Web 后，通过**一个 Compose 项目、三个常驻服务**部署视觉引擎。视频与模型留在本地，手机只负责采集和显示，通过原平台 HTTPS 中继连接；无需向公网开放推理端口。

| 服务 | 开源组件与职责 |
| --- | --- |
| `vision` | RF-DETR Large 检测人员及手机目标，YuNet / SFace 提供人脸检测与比对，处理录像和签名观测 |
| `behavior` | Ollama + Qwen3-VL-4B-Instruct，复核安全帽、手机使用与可见拍摄动作；默认关闭业务调用 |
| `media` | MediaMTX 接入已登记的 RTSP 监控，为节点提供内部视频流 |

工位、离岗次数与时长、在岗统计和人员授权继续由吾码接口引擎处理，复用现有数据库和 Redis。当前视频推理节点是独立 Python 服务，由吾码接入；`Microi.Vision` 保留 .NET 视觉原子能力。

### 部署前准备

目标为 Linux x86_64、rootful Docker / Compose V2。群晖先安装适用版本的 Container Manager，并确认 SSH 中能运行 `docker compose version`；以下 NAS 流程使用固定镜像内的 Python，宿主无需安装 Python。准备阶段联网下载，运行推理不调用云模型。五个模型合计约 3.86 GB，镜像、录像、转码缓存和备份另留空间。

先在当前租户安装或更新商城“视觉引擎”，准备真实 API HTTPS 来源、页面 HTTPS 来源和租户标识。由管理员通过 MCP `microi_create_my_access_key` 创建有到期日的**节点受限访问密钥**：只授予 `page:open`、`api-engine:run`，接口限定 `platform-vision-edge-relay`，表限定 `mci_vision_edge_job`，页面与回跳路径限定 `/micro-app/实际租户/microi-vision/workbench`。

节点签名值须与当前租户的 `Vision.Edge.SigningKey` 一致，由管理员通过受保护配置入口或 `microi_manage_server_private_secret` 核对。首次租户先完成签名配置；已有节点必须复用同一个值，不能安装第二台节点时覆盖。后面的脚本隐藏输入访问密钥与签名值，不将它们写入命令参数、Compose 或环境变量。Linux 输入需真实密钥，不能复制 Windows DPAPI 密文。

**群晖 DS1821+：**官方处理器为 Ryzen V1500B，4 核 8 线程、2.2 GHz，该 SKU 没有集成 GPU；厂商公布的最大内存为 32 GB。现场安装的 48 GB 应以 DSM 识别与稳定性测试为准，不能由容量推导模型吞吐量或多路容量。[群晖规格](https://global.download.synology.com/download/Document/Hardware/ProductSpec/DiskStation/21-year/DS1821%2B/cht/Product_Spec_DS1821%2B_cht.pdf)、[AMD 型号表](https://www.amd.com/content/dam/amd/en/documents/products/embedded/ryzen/v1000-family-product-brief.pdf)

Ollama 支持 CPU 部署，但本方案尚无该 NAS 的速度实测。建议先单路、录后分析，测量延迟、内存与事件覆盖率，再决定是否扩大使用；若行为复核超时，可把推理节点放到同一局域网的 GPU 主机，NAS 保留存储和业务服务。两种方式均可全本地运行。[Ollama CPU 部署说明](https://docs.ollama.com/docker)

### 完整 CPU 编排

以下 YAML 直接展示全部三个服务。**先完成下方准备步骤**，生成模型、私有配置与 `.env` 后再启动。准备器也会生成等价的 `compose.yaml`，无需再手工粘贴一次；Container Manager 项目目录使用 `/volume1/docker/microi-vision`，项目名与 `.env` 保持一致。两个安装标识不是 API 密钥。

```yaml
name: ${MICROI_VISION_PROJECT:?Run preparation first}
services:
  vision:
    image: registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2@sha256:3482e10805ddc515b9eb46e68b149e11da4fc23cc1b9a453fc1575b882219d10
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
    depends_on: [behavior, media]
  behavior:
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

节点只映射主机环回 `61507`；Ollama 和媒体服务仅编排内可访问。运行时模型只读，媒体目录按镜像 UID/GID `10001` 授予写权限，私有文件仅授予必要组读权限。群晖共享目录的继承 ACL 仍需现场核对，不能用公开整个共享目录解决权限问题。

### 五步完成 NAS 首次部署

#### 1. 下载准备脚本并核验

在 NAS 的交互式 SSH 终端执行。下载到新目录，只有两项 SHA-256 均显示 `OK` 后才继续；不要将下载内容直接管道交给 Shell。

```sh
set -eu
mkdir microi-vision-tools-1.9.2
cd microi-vision-tools-1.9.2
curl -fL https://microi.net/downloads/vision/prepare-nas.sh -o prepare-nas.sh
curl -fL https://microi.net/downloads/vision/import-nas.sh -o import-nas.sh
printf '%s\n' \
  '59f1f7d145e26796b16272a0887fdfd97db79911f8c5d319df5e545bebea6371  prepare-nas.sh' \
  'b1157e12a00a7320492d122357e302d35bb5280fa731720deee6a9163c66e947  import-nas.sh' | sha256sum -c -
```

脚本下载并逐文件核验已发布的[服务器部署包 v1.9.2](https://file.microi.net/itdos/official/vision/deployment/1.9.2/202611/microi-vision-server-1_9_2.zip)（42,170 字节），包内含 `deploy.py`、固定模型清单、README、第三方通知和节点构建源码。部署包 SHA-256：

```text
01c5ac1e3cb99a2665fd6a8dc8cbcdf1b95e6de7b9b9b6b2f9357c42d21558aa
```

#### 2. 准备配置和模型

`/volume1/docker` 须已存在；`/volume1/docker/microi-vision` 与 `/volume1/docker/microi-vision-installer-1.9.2` 须尚未存在。脚本会依次询问 API、租户、页面来源，再隐藏输入两项凭据，下载并核对固定模型。已有安装会停止，不覆盖配置。

```sh
sudo sh ./prepare-nas.sh prepare
```

准备完成后尚未启动常驻服务。仅模型下载中断、且安装配置已经通过校验时，用 `sudo sh ./prepare-nas.sh fetch-models` 继续；其它失败先保留现场排查，不删除目录后盲目重装。

#### 3. 注册本地行为模型

```sh
sudo sh ./import-nas.sh
```

该步骤只启动本项目行为服务，临时允许模型目录写入，正常完成或捕获失败后检查并恢复只读；断电或强杀后，须用主编排重建 `behavior` 并核对 `/models` 只读。固定注册官方 Instruct GGUF、视觉投影器和 `qwen3-vl-instruct` renderer，别名为 `microi-qwen3-vl:4b-instruct-hf`。`behavior-import.json` 记录真实模型摘要；**导入成功不会启用行为判断，也不是准确率回执**。

#### 4. 启动三个服务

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

### 接入监控、普通 Linux 与 GPU 部署

没有监控时保留初始空清单，录像上传和手机入口仍可用。接海康等设备时，由运维在 `runtime/private/mediamtx.yml` 的 `paths` 写入实际 RTSP 来源与凭据，在 `runtime/private/streams.json` 登记同名路径、名称及授权角色/用户；保留自动生成的媒体内部读账号，内部来源为 `http://media:8888`。凭据不传给浏览器。优先配置 H.264；MediaMTX 不会自动将 H.265 转码，需要时另行配置并验收受控转码。

普通 Linux 若已有 Python 3.11+，可下载并核验同一部署包，按包内 README 使用 `deploy.py init` → `fetch-models` → `import-behavior`，然后 `docker compose up -d`。CUDA 入口为 `init --provider cuda --image 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2-cuda@sha256:6d7544b532484e513485f84010b7204939714506a8e4580a2a43716550868d4d'`，需 NVIDIA 驱动、Container Toolkit 和 Compose 2.30+；CPU 使用上方固定摘要。不要仅替换镜像而遗漏 GPU 设备配置。接入与验收细节见[视觉引擎文档](../system-engine/vision-engine.md)及包内 README。

### 准确率、许可与备份

预训练模型部署后即可推理，是否需要客户素材微调由场景评测决定。**行为复核默认关闭，目前没有“全部能力在客户场景超过 90%”的交付结论。** 看不清、超时、身份不确定须保留未知；检测到手机不等于正在玩手机，普通监控无法证明是否实际按下快门，拍摄只按可见动作定义。员工人脸须授权录入，未匹配人脸不能直接断言是未获邀请的外部人员。

按独立视频/日期留出人工真值，分别验收人员、安全帽、手机使用、可见拍摄、人员授权与工位状态；每项包含正例、反例和未知，报告准确率、精确率、召回率、特异度、覆盖率及置信区间，未知保留分母。每项超过 90% 后再宣布相应能力达标；离岗次数/时长另对照时间线，人脸另报误接受与误拒绝率。行为启用使用包内 `enable-behavior`，真实回执须绑定导入模型摘要；工具结构检查不能替代人工真值审核，NAS CPU 参数使用 `--gpu-layers 0`。

锁定的 RF-DETR Large、SFace、官方 Qwen3-VL Instruct 为 Apache-2.0，YuNet、Ollama、MediaMTX 为 MIT，无需另购这些权重的商业授权。保留包内 `licenses/THIRD-PARTY-NOTICES.md` 及实际分发义务；镜像 FFmpeg 构建含 GPL 组件，CUDA/cuDNN 另遵守 NVIDIA 条款，不将其它受限权重替换进来。

升级前记录固定镜像摘要，停止本项目写入后备份 Compose、`.env`、`deployment.json`、整个 `runtime/` 和导入/验收回执；安装目录内 `input-secrets/` 同样按秘密管理。Ollama 必须备份整个 `runtime/ollama-models`，包括 `blobs` 与 `manifests-v2`。新版本验收后再替换摘要，失败恢复原编排与配套配置，保留媒体数据；不执行 `down -v` 或全局清理。

目前已验证 Linux 初始化权限、现有目录保护及编排配置语法；这些检查不代表 DS1821+ 真机、手机温控、多路容量或 90% 准确率已通过。

## 🔧 Docker 手动编排部署 {#docker-手动编排部署}

下面恢复各个环境的独立编排，保留原来的栏目、参数和中文注释。每个服务都可以单独保存为 `compose.yaml`，在宝塔、1Panel 的编排界面或 Linux SSH 中使用；无需先运行一键安装器。

**选择一种安装路径即可。** 已由一键安装器创建的 `microi-install-*` 服务应维护其原编排，不要再按本节创建第二套数据库。手动示例沿用原来的 `1000/1001/1306/1307` 等端口，与一键安装的 `61600` 起始端口不同。

### 手动编排的共同准备

使用 Compose V2。独立编排之间通过同一个 Docker bridge 网络互访；先创建共享网络：

```bash
docker network inspect microi-manual >/dev/null 2>&1 || docker network create microi-manual
```

所有编排中的密码只从服务器上的私有环境文件读取，不使用文档中的固定密码。新建 `/microi/manual/private.env`，设为仅管理员可读；已有文件直接编辑，不能覆盖。下列空值必须填写，留空时 Compose 会报错停止：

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

私有文件与目录权限分别为 `600`、`700`。在每个编排的目录中执行以下命令，先校验再启动；`config --quiet` 避免把展开的密码输出到终端：

```bash
docker compose --env-file /microi/manual/private.env config --quiet
docker compose --env-file /microi/manual/private.env up -d
docker compose --env-file /microi/manual/private.env ps
```

管理端口默认只绑定服务器 `127.0.0.1`，远程管理可用 SSH 隧道。API、Web、MinIO 文件端点经服务器 HTTPS 反向代理提供浏览器访问；容器互访使用服务名和内部端口。外部数据库部署应填写 API 容器实际可达的 IP/DNS，并单独配置来源限制。

API 与主数据库保留原来的 `cgroup_parent` 行，默认注释。**只有已创建并验证 `microi.slice` 的 systemd 宿主才取消注释**，并核验 Docker cgroup 驱动；`cgroupfs` 使用 `/microi.slice`。群晖 NAS 或未配置共享资源池的宿主保持注释，默认让容器独立运行，不要求创建 `microi.slice`。本页前面的共享资源池说明仍适用于满足前提的服务器；手动部署不会自动创建或计算资源池，不要把示例内存参数当成任意服务器的通用参数。其它服务不加入 API + 主数据库共享池。

公开镜像无需 Docker 登录；使用私有镜像时，通过 `docker login --password-stdin` 输入凭据。生产变更应先记录实际镜像 digest、备份数据和原编排，不用 `latest` 变化替代升级验收。

### 1️⃣ 安装 MySQL

::: tip 推荐
推荐使用服务器面板进行**原生安装 MySQL**。
:::

::: danger Ubuntu 24 + MySQL 8.0 注意
使用宝塔面板在 Ubuntu 24 上原生安装的 MySQL 8.0，可能遇到修改 3306 端口为其它端口后无法启动的问题，此时直接使用 3306 端口即可。
:::

**安装后操作：**

1. 按服务器内存、现有业务与并发预算调整数据库配置
2. 新数据目录初始化前，在 `[mysqld]` 中设置 `lower_case_table_names = 1`；不要对已有 MySQL 8.0 数据目录直接更改大小写规则
3. 尝试使用服务器面板的数据库管理进行还原数据库

::: warning 还原数据库失败？
若面板还原失败（如视图之间存在关联 SQL），可使用 Navicat 的**数据传输**功能，并核对表、视图及导入错误。若遇到视图关联问题，请依次单个还原视图。
:::

还原数据库仅用于经过确认的新空库或独立恢复副本。已运行客户库不要重新导入；系统名称、主租户连接、Redis、文件存储与任务启用状态应按当前租户逐项核验。此处不再给出无 WHERE 条件的整表 UPDATE，以免把客户的全部租户或定时任务一起改掉。

下方 MySQL 配置保留原来的 **16 GiB、4 核、SSD 示例**。`innodb_buffer_pool_size=5120M` 等值不能原样用于低内存 NAS；先按资源预算调整，再创建空数据目录。MySQL 5.7 与 8.0 二选一，存量数据库版本升级另做备份与兼容验证，不能共用数据目录。

#### MySQL 5.7 编排

先把下方 `microi_mysql.cnf` 保存为宿主机普通文件 `/microi/mysql5.7/config/microi_mysql.cnf`，再启动；路径不存在时不能让 Docker 自动把它创建成目录。

::: tip 配置建议
请按现有数据库兼容要求选择 5.7 或 8.0；下面的内存参数专指 16 GiB 示例。
:::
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
MySQL 5.7 数据库配置文件 `microi_mysql.cnf`：
```shell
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

---

#### MySQL 8.0 编排

先把下方 `microi_mysql8.0.cnf` 保存为宿主机普通文件 `/microi/mysql8.0/config/microi_mysql8.0.cnf`，再启动；路径不存在时不能让 Docker 自动把它创建成目录。

::: tip 配置建议
请按数据库兼容要求选择版本；新建环境和存量升级分别验收。
:::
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
MySQL 8.0 数据库配置文件 `microi_mysql8.0.cnf`：
```shell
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

---

### 3️⃣ Redis 编排

::: warning 注意
编排中两处密码引用同一个 `REDIS_PASSWORD`，与 API 的 Redis 密码保持一致。
:::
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
      - "900 1"
      - "--save"
      - "300 10"
      - "--save"
      - "60 10000"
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


---

### 4️⃣ MongoDB 编排

::: warning 注意
在私有环境文件填写随机强密码；首次初始化后，修改环境变量不会自动修改已有数据库帐号密码。
:::
```yaml
version: '3.8'
services:
  microi-mongodb:
    image: registry.cn-hangzhou.aliyuncs.com/microios/mongo:latest
    container_name: microi-mongodb
    restart: always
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

---

### 5️⃣ MinIO 编排

::: warning 使用私有环境文件中的随机强密码
:::

| 端口 | 说明 |
| :--: | ---- |
| 1011 (9001) | MinIO 后台管理面板，安装后需添加公有桶 `mci-public`（按业务需要仅开放匿名下载）和私有桶 `mci-private` |
| 1010 (9000) | Endpoint 端口，用于 SaaS 引擎配置 EndPoint，如 `192.168.31.199:1010` |

::: danger MinIO 反向代理注意
必须设置 `proxy_set_header Host $http_host`，否则导致私有桶只能上传无法下载。阿里云 OSS、CDN、负载均衡默认配置不会有此问题。
:::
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

---

### 6️⃣ 低代码平台程序编排（Api + Web）

::: tip 说明
- 请将所有参数修改为实际参数，以下镜像均为公开开源版镜像
- `microi-client` 编排的 `OsClient` 可不指定，默认为空（SaaS 模式）
- API 容器只允许下面十个启动引导配置：`OsClient`、`OsClientType`、`OsClientNetwork`、`OsClientDbType`、`OsClientDbConn`、`OsClientRedisHost`、`OsClientRedisPort`、`OsClientRedisPwd`、`OsClientRedisDataBase`、`OsClientDbMongoConn`。其它后端运行参数统一在主租户 SaaS 引擎中动态维护，不要再增加 `MICROI_*` 或自定义 `AppSettings` 环境变量。`ASPNETCORE_*` / `DOTNET_*` 仅属于 .NET 宿主配置。
- 本节同机部署使用共享 bridge 网络 `microi-manual`，API 通过对应容器 DNS 与内部端口连接。外部数据库部署需填写真实可达的外部 IP/DNS 与端口。无论哪种方式，都不要把 API 容器中的 `127.0.0.1` / `localhost` 当成其它容器。
:::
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

```nginx
location / {
    proxy_pass http://127.0.0.1:61880;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
}
```

在「SaaS 引擎 → 后端运行配置」填写 `MicroiOpsUrl`，更新「SaaS引擎」「系统日志/监控」「应用商城」后，从「系统引擎 → 服务器运维面板」进入；配置项显示为「服务器运维面板地址」，兼容字段仍为 `MicroiOpsUrl`。入口和平台连接信息都不包含运维密码。允许嵌入的 Web Origin 填入 `OPS_ALLOWED_FRAME_ORIGINS`，以分号分隔；推荐平台与 Ops 使用同站点的不同 HTTPS 子域名。浏览器阻止跨站 iframe Cookie 时使用新窗口入口。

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

每次更新先生成固定镜像摘要的计划，拉取全部镜像后才停止旧服务；任务显示当前阶段、下载字节和可计算的预计时间。API 启动后还要通过 `platform-ops-readiness` 验证租户数据库、Redis 与 V8。单副本切换会短暂中断，未知阶段不显示假倒计时。Ops 重启会恢复同一任务，成功的相同镜像不会再升级。原来停止的容器仍保持停止，匿名卷和挂载数据保留。

成功切换会在真实 API/Web Compose 目录写入 `docker-compose.ops.yml`。新版一键安装/修复自动加载它；宝塔或手工 Compose 也必须同时加载原文件和覆盖文件，避免后续重建退回旧镜像：

```bash
docker compose -f docker-compose.yml -f docker-compose.ops.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.ops.yml up -d
```

旧容器以 `*-ops-old-<任务>` 保留，关闭自动重启。声明兼容时健康检查失败会恢复旧容器；存在数据库不兼容或外部并发改动时保留现场等待人工处理。**镜像恢复不等于数据库恢复**，Ops 不自动清库、降级数据库、更新数据库容器或清理全机旧镜像。

存量 Watchtower 只有在管理范围明确且只覆盖本次 API/Web 时，才允许通过 Ops 暂停或恢复；管理其它应用的实例须先在原编排拆分范围。恢复 Watchtower 前将 Ops 改为仅手动，暂停后同步原编排防止其它工具重建。Ops 提供吾码所需的更新能力，v1 不承诺完整兼容 Watchtower 任意 cron、钩子或通知插件，也不支持 Swarm/Kubernetes/多主机。

Ops 自身更新使用宿主机上独立 Compose，不能在正在运行的控制器内自行替换自己。若 Ops 也无法使用，先确认无活动任务并停止该控制器，再执行命令行一键修复；主机或 Docker 守护进程故障仍须通过 SSH/服务器面板处理。Ops 拥有 Docker socket 管理权限，仅向主机运维管理员开放，不向普通平台用户和可编辑 V8 暴露通用 Docker 命令。

#### 大文件上传的 nginx 反向代理配置

SaaS 引擎中的“单文件上限 MB”和“单次总量上限 MB”只在请求进入吾码 API 后生效，不能放大 nginx 的请求体上限。普通上传默认允许 500 MB，可在 SaaS 引擎系统设置中调整为 1024 MB 或 2048 MB；若 nginx 先返回 `413 Content Too Large`，请在 **API 域名对应的 `server` 块**中配置相匹配的请求体上限。下面示例覆盖平台 2 GB 硬顶并为 multipart 封装留出余量。`proxy_*` 指令可以放在 `server` 层由真实代理 `location` 继承；如果 `location` 或宝塔 `include` 中重复配置，以更近层级的值为准，必须确认没有重新开启请求缓冲或缩短超时：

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

吾码 API 已内置统一的 2048 MB HTTP/Multipart 接收硬顶，不需要再为上传大小增加额外环境变量；真正的单文件、单次文件数、单次总量及帐号/租户日额度统一在 SaaS 引擎中配置。`proxy_request_buffering off` 只关闭 nginx 的请求体预缓冲，不代表绕过吾码 API 的 Multipart、权限、配额和 HDFS 校验，也不能用响应方向的 `proxy_buffering off` 代替。

“创建 SaaS 租户”的数据库 ZIP 使用专用断点续传协议，不再把整个文件提交给 `/api/HDFS/UniappUpload`：

- 浏览器默认按 16 MB 分片上传；服务端单片最多 32 MB，请求接收上限 64 MB。每片都会校验 SHA-256 并持久记录，刷新页面或网络中断后，重新选择同一文件只补传服务器缺失分片。
- 合并完成后再次校验整包 SHA-256，并流式解压、读取和执行 SQL，不把 2 GB ZIP 或解压后的 SQL 整体载入内存。连续 `INSERT` / `REPLACE` 按最多 500 条或 1 MB 合并为一个事务批次，避免几十万次独立往返和提交。
- 后台任务显示 ZIP/SQL 已读取量、批次数、已执行语句数、平均吞吐和动态预计剩余时间。当前状态最多每 2 秒或每增加 16 MB 更新一次；执行记录只在阶段变化或 SQL 进度跨越 5% 时追加，并受日志总长上限约束，不会按每行数据推送到浏览器。

因此，即使代理仍保留 100 MB 请求体限制，数据库 ZIP 也能上传至当前租户配置额度；CDN/WAF 仍需允许 64 MB 请求并提供足够的单片空闲超时。

修改后先执行 `nginx -t`，确认成功再 reload nginx。若仍返回原生 413 HTML，请继续检查宝塔生成的全局配置和 `include` 文件中是否存在更小的 `client_max_body_size`；若大文件上传到固定时长后中断，则继续检查 CDN、WAF、负载均衡、Ingress 及宝塔上游是否还有独立的请求体或空闲超时限制。

#### HTTPS 必须配置完整证书链

API 域名的 nginx `ssl_certificate` 必须指向包含“站点证书 + 中间证书”的 `fullchain.pem`，不能只配置单张叶子证书。浏览器可能通过系统缓存或 AIA 自动补齐中间证书，看起来访问正常，但 Node.js、MCP、容器任务和部分移动端会严格按服务器实际发送的证书链校验，并报 `unable to verify the first certificate`。这类错误与吾码 Token、OsClient 或接口权限无关。

```nginx
server {
  listen 443 ssl http2;
  server_name api.example.com;

  # 必须是站点证书在前、中间证书在后的完整链文件
  ssl_certificate     /www/server/panel/vhost/cert/api.example.com/fullchain.pem;
  ssl_certificate_key /www/server/panel/vhost/cert/api.example.com/privkey.pem;
}
```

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

启动并检查健康状态：

```bash
docker compose up -d
docker compose ps
docker inspect microi-ocr --format '{{.State.Health.Status}}'
```

如果 Microi API 也在 Docker 中，将下面片段保存为原 API 编排目录的 `compose.ocr.yaml`，合并到原编排，不作为另一套 API 启动。保留 `default` 共享网络，避免加入 OCR 后断开数据库和 Redis：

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

一键安装脚本默认尝试安装 LibreTranslate：安装选择直接按 Enter 等同于 `1`，语言套餐直接按 Enter 等同于基础套餐 `1`（简体中文、繁体中文、英语）。因此用户一路按 Enter 就会使用吾码官方推荐组合；明确不安装时在第一处提示输入 `0`。选择安装后仍可改选套餐 2/3 或输入额外语言 Key。核心平台通过 liveness、完整升级链与 readiness 后，脚本再分配只绑定 `127.0.0.1` 的诊断端口、生成并回读随机 API Key 数据库、启动翻译容器，并回读 Upgrade31 的 4 个翻译物理字段，每秒一次、最多 15 秒。字段齐全后脚本才通过内部 Docker 地址写入唯一主租户并回读验证，兼容没有 `TranslateProvider` 等新列的旧恢复库，且不会绕过 Upgrade31 直接伪造元数据。

字段前置迁移完成不等于整条平台升级链成功，因此一键安装会在部署 LibreTranslate 前先回读 `sys_config.ServerVersion` 至少达到脚本要求的版本。核心升级链或 API readiness 失败时仍会明确停止并返回非零；LibreTranslate 镜像、Key 初始化、容器运行、Upgrade31 字段或配置回读失败时，只会保留现场并把翻译能力标记为未启用，不会删除数据、回滚或中断已经可用的核心平台。只有至少一项附加能力配置成功回读时才重启 API；没有成功配置时保持现有 API 运行状态。

手动部署时，将下面的完整编排保存到 ASCII 目录 `/microi/compose/libretranslate/compose.yaml`；不用从不存在的旁路 YAML 文件复制。首次启动前创建模型和密钥数据库目录，并按后面的命令初始化 API Key。使用 `-p microi-libretranslate` 显式指定项目名，避免中文目录名导致项目名为空。

下面是适用于 `/microi` 目录的等价编排：

```yaml
services:
  microi-translate:
    image: registry.cn-hangzhou.aliyuncs.com/microios/libretranslate:1.9.6-microi1
    container_name: microi-translate
    user: "0:0"  # 沿用此固定镜像的数据目录写入身份；宿主目录仅授权管理员管理
    volumes:
      - /microi/libretranslate/models:/home/libretranslate/.local
      - /microi/libretranslate/api-keys:/app/db
    environment:
      - LT_UPDATE_MODELS=true
      # 基础套餐；按上表追加语言 Key。加载全部语言会显著增加首次下载时间。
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

启动前独立创建密钥数据库，避免原脚本把密钥初始化失败吞掉。下列命令从标准输入接收私有环境文件中的密钥，命令本身不包含密钥值；初始化失败即停止。随后正式容器仍使用原镜像入口，语言模型在后台下载。

```bash
mkdir -p /microi/libretranslate/models /microi/libretranslate/api-keys
set -o pipefail
python3 -c 'import sys; from pathlib import Path; rows=Path("/microi/manual/private.env").read_text().splitlines(); key=next((r.split("=",1)[1].strip() for r in rows if r.startswith("LIBRETRANSLATE_API_KEY=")), ""); assert len(key)>=32 and key.isascii() and key.isalnum(), "请在私有环境文件填写至少32位随机字母数字密钥"; sys.stdout.write(key)' | docker run --rm -i --user '0:0' -v /microi/libretranslate/api-keys:/app/db --entrypoint ./venv/bin/python registry.cn-hangzhou.aliyuncs.com/microios/libretranslate:1.9.6-microi1 -c 'import sys; from libretranslate.api_keys import Database; key=sys.stdin.read(); assert key; db=Database("/app/db/api_keys.db"); db.add(1000000,key); assert db.lookup(key) is not None' >/dev/null && docker compose -p microi-libretranslate --env-file /microi/manual/private.env up -d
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

---

### 其它数据库与旧自动更新器说明

一键安装器可按实际版本支持 SQL Server、达梦、PostgreSQL，具体镜像、恢复流程和内部端口由安装器生成；本页历史手工编排没有这三类数据库的完整 YAML。RabbitMQ、Elasticsearch、OnlyOffice 也不是本页原有独立编排，不把不存在的历史内容冒充恢复。

更早版本的 API + Web 中曾包含 Watchtower。删除前最后完整版本已由[吾码服务器运维面板](/doc/server-panel/overview.html)替代，因此不重新引入每 10 秒自动更新、更新已停止容器及清理旧镜像的默认配置。已有 Watchtower 的迁移按上面的面板说明处理，升级前仍需保留回滚镜像和数据备份。

Ollama/Qdrant 仅供旧场景兼容，不属于核心必装环境；其独立网络保留原格式。需要 API 内网访问时，在现有 API Compose 中合并对应 external 网络，不能把容器内 localhost 当作另一容器。视觉引擎使用本页独立三服务编排，不依赖旧 Qdrant，也不要求重复安装本节 Ollama。


### 服务器安装 Docker 环境 {#服务器安装-docker-环境}

一键安装会自动准备 Docker 与 Compose V2，无需复制旧版安装命令。已有环境复用现有 Docker；离线安装使用上面的已校验离线包。

### Docker 常用命令 {#docker-常用命令}

在实际 Compose 目录执行，服务名以现场编排为准：

```bash
docker compose ps
docker compose logs --tail=100 microi-api
docker stats --no-stream
```

先看日志，再判断故障。不要为腾空间删除数据库目录、持久卷或整体清空 Docker 缓存。

### MySQL 注意事项 {#mysql-注意事项}

使用与安装选项一致的数据库版本。遇到连接数、1615 或性能问题，先看慢查询和实际配置，不按旧“优化套餐”覆盖；修改后回读配置并验证业务。

### Redis 注意事项 {#redis-注意事项}

使用容器 DNS / 内部端口连接；密码与 API 启动配置保持一致，不将 Redis 暴露到公网。

### MinIO 注意事项 {#minio-注意事项}

私有桶禁止匿名访问，公有桶仅按需要开放下载；ApiBase、FileServer 使用浏览器可访问地址，容器互访使用服务 DNS。容器中的 localhost 只指向该容器。



<details class="mci-docker-detail">
<summary>发行维护者：自行制作离线包</summary>

### 自行制作离线包 {#自行制作离线包}

普通部署直接使用[本页上方的离线安装包](#离线一键安装吾码)。需要重新冻结在线安装器和镜像时，在有互联网、Python 3.11+ 和至少 25 GiB 可用空间的管理机取得完整官方源码，在源码根目录执行：

```sh
python3 '数据库、案例、文档、资料/offline/prepare.py' --output-dir /data/microi-offline-build --refresh-inputs
```

制包机器不要求 Docker。构建器下载并校验镜像层、Docker/Compose、宿主工具和标准空库，生成 `microi-offline-linux-x86_64.zip`、同名 `.sha256`、`release.json` 与包内清单。网络中断后可沿用同一目录续做；不传 `--refresh-inputs` 时继续使用上次冻结的脚本输入。不要把校验文件、制包结束或镜像成功导入视为实装通过，重新制包后仍须在目标操作系统执行真实断网安装验收。

离线入口复用包内冻结的 `install-microi.sh`，沿用其端口、主租户初始化、空库导入和健康检查；所有镜像只允许本地加载，缺失或身份不符立即停止。首次安装服务器面板采用「仅手动」更新策略。缺少 Docker/Compose 时使用包内环境，已有健康 Docker 时只复用，不覆盖原配置或其它容器。

---

</details>

</div>
