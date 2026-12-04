ARG MICROI_NODE_IMAGE=docker.io/library/node:22-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
ARG MICROI_ASPNET_IMAGE=registry.cn-hangzhou.aliyuncs.com/microios/dotnet-aspnet:11.0.0
ARG MICROI_TRACER_VERSION=3.59.0
ARG MICROI_TRACER_SHA512=5fd81cb12811ebda1ae6317460afef9ccd6b46e4fdfa77d2379af3aadc26ece4706dd5cbcf330ed449878cbd4180528eaeba7324902f7ef9045ce671859adb55
FROM ${MICROI_NODE_IMAGE} AS node-runtime
FROM ${MICROI_ASPNET_IMAGE} AS base
# 原生CPU时间线导出固定调用/usr/bin/ffmpeg与ffprobe；不借用GPU/Comfy容器或宿主socket。
# 基础镜像来自阿里云，apt 源同样走阿里云镜像，避免官方源在发行网络下 503/404。
RUN sed -i 's|http://archive.ubuntu.com/ubuntu/|https://mirrors.aliyun.com/ubuntu/|g; s|http://security.ubuntu.com/ubuntu/|https://mirrors.aliyun.com/ubuntu/|g' /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get update -o Acquire::Retries=5 \
    && apt-get install -y --no-install-recommends ffmpeg poppler-utils util-linux ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
# 观测云（DataDog 链路协议）.NET Tracer：随镜像固化到 /opt/datadog，CLR 启动时自动注入，
# 不需要改动业务代码或重新发布 NuGet。版本与校验值固定在上面的 ARG，发行机可离线复现。
# 下载走镜像自带 node：发行网络会截断大文件，按校验和重试直到完整，绝不装进半个包。
ARG MICROI_TRACER_VERSION
ARG MICROI_TRACER_SHA512
RUN set -eux; \
    node -e 'const c=require("crypto"),fs=require("fs");const u=process.argv[1],h=process.argv[2];(async()=>{for(let i=0;i<10;i++){try{const r=await fetch(u,{signal:AbortSignal.timeout(180000)});if(!r.ok)throw new Error("http "+r.status);const b=Buffer.from(await r.arrayBuffer());const s=c.createHash("sha512").update(b).digest("hex");if(s===h){fs.writeFileSync("/tmp/microi-dotnet-apm.tar.gz",b);console.log("tracer ok",b.length);return;}console.log("checksum mismatch, retry",i,s);}catch(e){console.log("download failed, retry",i,e.message);}await new Promise(r=>setTimeout(r,3000));}process.exit(1);})();' \
        "https://github.com/DataDog/dd-trace-dotnet/releases/download/v${MICROI_TRACER_VERSION}/datadog-dotnet-apm-${MICROI_TRACER_VERSION}.tar.gz" \
        "${MICROI_TRACER_SHA512}"; \
    mkdir -p /opt/datadog; \
    tar -xzf /tmp/microi-dotnet-apm.tar.gz -C /opt/datadog; \
    rm -f /tmp/microi-dotnet-apm.tar.gz; \
    test -f /opt/datadog/Datadog.Trace.ClrProfiler.Native.so; \
    test -f /opt/datadog/linux-x64/Datadog.Tracer.Native.so
# Tracer 注入开关与观测云接入参数。这里是默认值，运行时可用 -e 覆盖：
# DD_AGENT_HOST 指向观测云 Agent（默认同机 9529），DD_SERVICE/DD_ENV 作为链路与服务标签。
#
# 这组参数是在 .NET 11 运行时上实测出来的，缺一不可：
# 1) CORECLR_PROFILER 必须是 Tracer 3.x 新加载器对应的 CLSID {846F5F1C-...}；
#    用旧版 {8465F1C-...} 时运行时不会报错，但 Tracer 静默不加载。
# 2) CORECLR_PROFILER_PATH_64 必须给到 linux-x64 下的加载器，且 PATH_32 要显式置空，
#    否则 64 位运行时仍会去读 32 位路径而失败。
# 3) DOTNET_EnableDiagnostics / DOTNET_EnableDiagnostics_Profiler 必须显式为 1，
#    .NET 9+ 默认关闭 Profiler 加载开关。
ENV CORECLR_ENABLE_PROFILING=1 \
    CORECLR_PROFILER={846F5F1C-F9AE-4B07-969E-05C26BC060D8} \
    CORECLR_PROFILER_PATH_64=/opt/datadog/linux-x64/Datadog.Trace.ClrProfiler.Native.so \
    CORECLR_PROFILER_PATH_32= \
    DD_DOTNET_TRACER_HOME=/opt/datadog \
    DOTNET_EnableDiagnostics=1 \
    DOTNET_EnableDiagnostics_Profiler=1 \
    DD_TRACE_AGENT_PORT=9529 \
    DD_AGENT_HOST=localhost \
    DD_SERVICE=microi-api \
    DD_ENV=prod \
    DD_LOGS_INJECTION=false
COPY publish/ /app
WORKDIR /app
EXPOSE 80
RUN ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && echo 'Asia/Shanghai' >/etc/timezone
CMD ["dotnet", "Microi.net.Api.dll", "--urls", "http://0.0.0.0:80"]
