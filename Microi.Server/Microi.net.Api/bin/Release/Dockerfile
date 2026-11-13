ARG MICROI_NODE_IMAGE=docker.io/library/node:22-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9
ARG MICROI_ASPNET_IMAGE=registry.cn-hangzhou.aliyuncs.com/microios/dotnet-aspnet:10.0.13
FROM ${MICROI_NODE_IMAGE} AS node-runtime
FROM ${MICROI_ASPNET_IMAGE} AS base
# 原生CPU时间线导出固定调用/usr/bin/ffmpeg与ffprobe；不借用GPU/Comfy容器或宿主socket。
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg poppler-utils util-linux && rm -rf /var/lib/apt/lists/*
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY publish/ /app
WORKDIR /app
EXPOSE 80
RUN ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && echo 'Asia/Shanghai' >/etc/timezone
CMD ["dotnet", "Microi.net.Api.dll", "--urls", "http://0.0.0.0:80"]
