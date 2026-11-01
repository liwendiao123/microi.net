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

已有吾码 API / Web 的服务器，通过**一个 Compose 项目、三个常驻容器**增加视觉能力。
浏览器负责采集和显示，模型推理在服务器执行；手机通过吾码 HTTPS 中继连接，无需访问节点公网端口。

| 服务 | 组件与职责 | 对外访问 |
| --- | --- | --- |
| `vision` | RF-DETR Large 人员/手机目标、YuNet/SFace 人脸、录像处理与签名观测 | 仅服务器环回 `61507` |
| `behavior` | Ollama + Qwen3-VL-4B-Instruct，异步复核安全帽、手机使用与疑似拍摄 | 仅编排内网 |
| `media` | MediaMTX，接入已登记 RTSP，提供节点内部 HLS | 仅编排内网 |

工位、离岗次数/时长、人员授权及统计仍由吾码接口引擎处理，复用现有数据库和 Redis。
员工模板需要授权录入；全画面检测可以直接开启，指定工位区域是可选项。

::: warning 部署就绪与识别达标分别验收
当前发布提供可运行的模型与接入链路，尚未证明所有行为在客户场景超过 90%。
人员检测可直接推理；行为复核默认关闭，完成独立标注集验收后再启用。
看不清、模型超时和未知状态不能算作正常，也不能仅凭手机目标判断“玩手机”或已按下快门。
:::

<details class="mci-docker-detail">
<summary>展开视觉引擎的配置、启动与验收步骤</summary>

### 1. 下载部署包并准备服务器

目标环境为 **Linux x86_64、rootful Docker、Compose 2.30+、Python 3.11+**。
CUDA 模式还需要可用的 NVIDIA 驱动和 Container Toolkit；按照
[Docker GPU 配置说明](https://docs.docker.com/compose/how-tos/gpu-support/)核验设备。
CPU 模式可运行同一检测模型；并发、内存、显存与延迟以目标服务器实测为准。
模型与镜像首次准备需要联网，运行推理不调用云模型；媒体目录另预留录像容量。

部署工具包：[下载视觉引擎服务器部署包 v1.9.2](https://file.microi.net/itdos/official/vision/deployment/1.9.2/202611/microi-vision-server-1_9_2.zip)（42,170 字节）。包内提供 `deploy.py`、固定模型清单、许可证说明与节点构建源码。

```bash
curl -fL 'https://file.microi.net/itdos/official/vision/deployment/1.9.2/202611/microi-vision-server-1_9_2.zip' -o microi-vision-server.zip
echo '01c5ac1e3cb99a2665fd6a8dc8cbcdf1b95e6de7b9b9b6b2f9357c42d21558aa  microi-vision-server.zip' | sha256sum -c -
python3 -m zipfile -e microi-vision-server.zip ./microi-vision-installer
cd microi-vision-installer/microi-vision-deployment
```

### 2. 绑定当前租户并生成编排

先在当前租户安装/更新商城的“视觉引擎”。通过该租户管理员创建有到期日的节点访问密钥，
权限限定 `page:open`、`api-engine:run`；接口只允许 `platform-vision-edge-relay`，
页面与回跳路径为 `/micro-app/iTdos/microi-vision/workbench`（将 `iTdos` 换成实际租户），
表范围仅为 `mci_vision_edge_job`。可由吾码 MCP 的 `microi_create_my_access_key` 完成创建与回读。

以 root 在服务器执行；替换 API、前端域名和租户标识。命令会隐藏输入节点访问密钥，
为每次新安装生成独立签名密钥与媒体内网密码，并创建单个 `compose.yaml`。
已有目录会被拒绝，防止覆盖在用配置。已有租户增加节点时，使用
`--signing-key-file /private/existing-signing.key` 复用该租户的现有签名密钥。

```bash
python3 deploy.py init --root /opt/microi-vision \
  --api https://api.example.com --tenant tenant1 --origin https://pc.example.com \
  --provider cuda --image 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2-cuda@sha256:6d7544b532484e513485f84010b7204939714506a8e4580a2a43716550868d4d'
python3 deploy.py fetch-models --root /opt/microi-vision
```

无 NVIDIA GPU 时将 `--provider` 改为 `cpu`，镜像改为
`registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2@sha256:3482e10805ddc515b9eb46e68b149e11da4fc23cc1b9a453fc1575b882219d10`。
下载器逐文件校验固定大小与 SHA-256，正确的已有模型直接复用。

将 `/opt/microi-vision/runtime/private/signing.key` 的值通过管理员安全入口写入
**系统设置 → 安全与服务接入 → `Vision.Edge.SigningKey`**，或使用同租户
`microi_manage_server_private_secret`。保留密钥文件私有权限，不发送到聊天或普通日志。
已有节点共用该租户签名配置时，须先安排密钥迁移，不能直接覆盖使其它节点失效。

### 3. 启动与检查

```bash
python3 deploy.py import-behavior --root /opt/microi-vision
cd /opt/microi-vision
docker compose config --quiet
docker compose up -d
docker compose ps
curl --fail http://127.0.0.1:61507/health
```

导入工具只在注册模型期间把模型目录设为可写，完成或失败后恢复只读挂载。
固定使用官方 Instruct GGUF 与 `qwen3-vl-instruct` renderer；不依赖可能指向 Thinking 的泛用标签。
`OLLAMA_NOPRUNE=true` 防止首次启动清理尚未注册的模型。
模型导入回执写入 `behavior-import.json`，导入成功不自动启用行为判断。

健康结果应有 `ready=true`、`identityModelReady=true`、`relayOnline=true`；
CUDA 部署另确认 `providers` 含 `CUDAExecutionProvider`。随后从实际手机 HTTPS 页面打开摄像头、
切换前后镜头，再上传私有录像检查播放、跟随框和工位统计。
`behaviorModelConfigured=false` 是尚未验收行为模型的明确状态。

### 4. 接监控与启用通过验收的行为模型

摄像头 RTSP 地址与口令仅写入 `runtime/private/mediamtx.yml` 的命名 `paths`。
在 `runtime/private/streams.json` 登记同名路径、显示名称和授权角色/用户；
媒体内部来源为 `http://media:8888`，初始化生成的读账号在两份配置中一致。
H.265 监控须先确认浏览器解码能力，必要时经受控 FFmpeg 转为 H.264；
MediaMTX 转发成功不代表任意海康型号已实测。

按[视觉引擎验收方法](../system-engine/vision-engine.md)建立独立留出集。
安全帽、手机使用、疑似拍摄各自保留正例、反例、未知与原视频时间，分别计算准确率、
精确率、召回率、特异度和覆盖率，未知保留在验收分母中。
工具的 `enable-behavior` 要求回执绑定已导入模型摘要、独立留出集及各项超过 90% 的指标；
回执格式见包内 README，其真实性仍须由交付责任人核验。

```bash
python3 /path/to/microi-vision-installer/microi-vision-deployment/deploy.py enable-behavior \
  --root /opt/microi-vision --acceptance /private/behavior-acceptance.json
cd /opt/microi-vision
docker compose up -d --force-recreate vision
```

### 升级、备份与许可

模型、媒体、私有配置和整个 `runtime/ollama-models` 目录分别持久化；
Ollama 的模型注册清单也在该目录中，不能只备份 `blobs`。
升级前记录当前镜像摘要与编排，停止本项目写入后备份媒体和私有配置。
新版本通过验收后再替换固定镜像摘要；失败恢复原编排与对应配置，不删除媒体卷。

RF-DETR 只使用锁定的 Apache-2.0 Large 权重，YuNet 为 MIT，SFace 与官方
[Qwen3-VL Instruct](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF)为 Apache-2.0；
Ollama、MediaMTX 为 MIT。保留包内第三方通知，FFmpeg 的实际构建包含 GPL 组件，
CUDA/cuDNN 遵守 NVIDIA 分发条款。预训练权重可直接推理，是否需要客户素材微调由场景评测决定。

</details>

<details class="mci-docker-detail">
<summary>手工 Compose、镜像选择与常用维护命令</summary>

### Docker 手动编排部署 {#docker-手动编排部署}

手动部署需要主数据库、Redis、MongoDB、MinIO、API 和 Web。推荐先用一键安装生成编排，再维护现场 Compose；不要把不同机器的密码、端口或租户配置直接拼在一起。

| 组件 | 官方镜像 |
| --- | --- |
| API | `registry.cn-hangzhou.aliyuncs.com/microios/microi-api:latest` |
| Web | `registry.cn-hangzhou.aliyuncs.com/microios/microi-web:latest` |

API 的 AppSettings / 同名环境变量仅使用 OsClient、OsClientType、OsClientNetwork、OsClientDbType、OsClientDbConn、OsClientRedisHost、OsClientRedisPort、OsClientRedisPwd、OsClientRedisDataBase、OsClientDbMongoConn；其它业务配置在 SaaS 引擎管理。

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

</details>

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
