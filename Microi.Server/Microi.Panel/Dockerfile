# 从仓库根目录：docker build -f Microi.Server/Microi.Panel/Dockerfile -t microi-panel:v2.0.3 .
FROM node:24-bookworm-slim AS ui
WORKDIR /src
COPY Microi.UI/ Microi.UI/
COPY Microi.Server/Microi.Panel/Client/ Microi.Server/Microi.Panel/Client/
WORKDIR /src/Microi.Server/Microi.Panel/Client
RUN npm ci --no-fund --no-audit && npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Microi.Server/Microi.Panel/ .
COPY --from=ui /src/Microi.Server/Microi.Panel/wwwroot/ wwwroot/
RUN dotnet publish Microi.Panel.csproj -c Release -o /out -m:1 -p:UseSharedCompilation=false --disable-build-servers

FROM mcr.microsoft.com/dotnet/aspnet:10.0
ARG PANEL_IMAGE_TITLE=Microi.Panel
ARG PANEL_IMAGE_VERSION=2.0.3
LABEL io.microi.ops.controller="true" io.microi.panel.controller="true" org.opencontainers.image.title="${PANEL_IMAGE_TITLE}" org.opencontainers.image.version="${PANEL_IMAGE_VERSION}"
LABEL io.microi.panel.authguard.protocol="1" io.microi.panel.diskguard.protocol="1"
LABEL io.microi.panel.workload-https.protocol="1"
LABEL io.cswork.panel.bootstrap.protocol="1"
WORKDIR /app
COPY --from=build /out/ .
ENV ASPNETCORE_URLS=http://+:8080 OPS_DATA_DIR=/microi/ops/data OPS_LOG_DIR=/microi/logs/ops
EXPOSE 8080 8443 8444
HEALTHCHECK --interval=15s --timeout=8s --start-period=30s --retries=3 CMD ["dotnet", "Microi.Panel.dll", "--health-check"]
ENTRYPOINT ["dotnet", "Microi.Panel.dll"]
