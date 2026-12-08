# Microi 观测云镜像发布

在 Gitee 当前 `master` 的干净工作树中运行。`master` 提供 API、Web 及公共构建工具，观测云的镜像配方、发布入口和链路冒烟集中在本目录。

```bash
node guanceyun/release.mjs --plan
node guanceyun/release.mjs --output <发布记录目录>
```

省略 `--output` 时，发布记录保存在工作树的 `.tmp/guanceyun-release/`。失败后在同一工作树使用原目录重跑，已验收的产物和标签按原候选核对后复用。构建日志、镜像摘要和冒烟结果保存在该目录。

- 前端源码保持一致时，可用 `--reuse-web <原一键发布会话 JSON>` 复用工作树中已构建的 Web。入口核对统一版本、前端及 WebOS 源码和产物树摘要，并重跑 HTTP 冒烟。
- 用同一平台版本的已发布提交准备独立闭源源码和 WebOS。构建前执行 `Microi.Client` 的 `npm ci`。独立工作树使用与该版本依赖声明一致的可信 `package-lock.json`。
- 镜像凭据和冒烟环境默认读主工作区的 `Microi一键编译发布配置.json` 及 `.microi-e2e/platform-release/profile.json`。也可用 `MICROI_RELEASE_CONFIG_FILE`、`MICROI_PLATFORM_RELEASE_PROFILE` 指定已有私有配置。Windows 使用 Git Bash 和 PowerShell。
- 发布 `microi-api-guance`、`microi-web-guance` 的 `v<吾码统一版本>` 和 `latest`。统一版本读取当前提交的 `MicroiNetVersion` 和前端包版本，不递增。仅当同一平台版本需要新的观测云补丁时，更新 `image-revision.json`，生成 `v<版本>-guance.<修订号>`，原版本标签可用于回退。下一平台版本自动使用统一版本标签。
- 本通道运行 API/Web 编译、闭源 DLL 加密、API 启动及会话冒烟、Web 首页和入口脚本冒烟、实际 Docker 镜像校验和 .NET 11 链路上报冒烟。平台全量自动化属于普通 `Microi一键编译发布.sh` 的发布范围。
- 在线 AI 的 MCP 运行包编译时显式安装开发依赖，确保 TypeScript 可用。编译结束后裁剪开发依赖再装入 API 镜像。
- API 冒烟保留任务内运行日志，通过 `api.dockerignore` 从 Docker 上下文排除。

## DataKit 接入

API 镜像默认向同一 Docker 网络的 `datakit:9529` 上报。DataKit 需启用 `ddtrace` 并监听 API 可达的地址。部署在宿主机或其它节点时，在 API 容器中设置 `DD_TRACE_AGENT_URL=http://<容器可达地址>:9529`，也可使用 `DD_AGENT_HOST` 和 `DD_TRACE_AGENT_PORT`。`DD_SERVICE`、`DD_ENV` 和 `DD_VERSION` 可按部署覆盖。发布冒烟通过隔离接收端验证跨容器上报，现场入库可在实际 DataKit 和观测云控制台回读。

需要在已验证的 API 基础镜像上离线加装探针时，按固定 Tracer 版本和 SHA-512 校验官方归档，解压到构建上下文的 `tracer/`。`--dockerfile` 生成离线配方，基础镜像按摘要指定。

```bash
node guanceyun/release.mjs --dockerfile '<API镜像仓库>@sha256:<摘要>' > Dockerfile
docker build -t <离线镜像名> .
```
