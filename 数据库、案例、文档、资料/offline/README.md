# Microi吾码离线安装包

联网机器运行 `python3 offline/prepare.py --output-dir /足够空间的目录` 制包。
Linux 可使用 `bash microi-offline-prepare.sh --output-dir /目录` 调用同一构建器。
制包不要求安装 Docker，不导入镜像，不启动服务；只使用 Python 3.11+ 标准库。
同一输出目录保留 `image-lock.json`，重做脚本时继续使用已锁定的镜像摘要；
只有明确升级镜像时传 `--refresh-images` 重新解析浮动标签。

将 ZIP 与同名 `.sha256` 上传到断网服务器。root 执行：

```sh
sha256sum -c microi-offline-linux-x86_64.zip.sha256 && sh microi-offline-linux-x86_64.zip
```

ZIP 含自解压入口，无需目标机预装 unzip、Docker、Compose、Python、curl 或 OpenSSL。
它仍是标准 ZIP，也可以在管理机查看/解压。Linux x86_64、systemd、内核 4.18+、
启用 cgroup CPU/内存控制器和容器所需内核模块是宿主要求，软件包不能替换内核。
MongoDB 当前官方镜像需要 AVX，安装前检查。建议 4 核、8 GiB 内存、40 GiB 可用盘。
CentOS 7 的旧内核不属于本包支持范围；不能以脚本能运行冒充其服务兼容。

核心包包含在线脚本同源的 MySQL 5.7、Redis、MongoDB、MinIO、MinIO mc、MySQL 工具、
吾码 API/Web 和独立服务器面板，以及 Docker Engine、Compose、独立宿主工具运行时、
标准空业务数据库和每个文件/镜像的 SHA-256 身份。OCR、翻译语言模型和已在在线脚本
停用的 Ollama/Qdrant 不属于核心安装；不会在断网环境启动下载模型的后台任务。
外部 AI、短信、邮箱、在线商城资源等联网能力仍需各自的网络/资源，不能声称离线可用。

安装前 `sh microi-offline-linux-x86_64.zip --check` 仅校验包和宿主条件。
新 Docker 使用独立 systemd 服务；已有 Docker 只复用，不覆盖二进制、配置或重启其它服务。
包内镜像由清单锁定 config ImageID，Compose 的 pull policy 固定为 never。
本地镜像缺失、损坏、架构不符、启动或核心 readiness 失败均非零退出，不输出安装成功。
重复安装发现已有吾码编排/数据库时停止，保留数据；不要把新装入口当作升级或卸载工具。

运行时保存在 `/opt/microi-offline/runtime`，为面板宿主防护的长期依赖；不要删除。
解压临时目录在成功、失败、INT/TERM 后清理；硬断电后可按归属记录人工核对清理。
用户上传的原 ZIP、业务数据、卷、日志和恢复凭据均保留。
Docker 静态二进制按官方文档需要人工维护安全更新；独立工具不替换系统 libc/Python。
包内 `PROVENANCE.json` 记录 Alpine 工具版本、上游地址、许可和下载摘要。
