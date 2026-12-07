# syntax=docker/dockerfile:1
ARG SDK=mcr.microsoft.com/dotnet/sdk:10.0-alpine@sha256:0294f285d062afacc8b5f6d7febb0cd4ee879320e5585fa15f2f4ebf1feb9ba7
FROM --platform=$TARGETPLATFORM ${SDK} AS target
RUN apk add --no-cache clang build-base zlib-static sqlite-static
RUN mkdir -p /sysroot/usr && cp -a /usr/include /usr/lib /sysroot/usr/ && cp -a /lib /sysroot/lib

FROM --platform=$BUILDPLATFORM ${SDK} AS build
ARG TARGETARCH
ARG BUILDARCH
RUN apk add --no-cache clang lld build-base zlib-static sqlite-static
WORKDIR /src
COPY --from=target /sysroot /native/target
COPY . .
RUN --mount=type=cache,id=microi-disk-guard-nuget,target=/root/.nuget/packages set -eu; \
    case "$TARGETARCH" in amd64) arch=x64; triple=x86_64-linux-musl;; arm64) arch=arm64; triple=aarch64-linux-musl;; *) exit 2;; esac; \
    sqlite=/usr/lib/libsqlite3.a; \
    set --; \
    if [ "$TARGETARCH" = "$BUILDARCH" ]; then \
      cc -O2 -fPIC -c linux-abi.c -o /native/linux-abi.o; \
    else \
      clang --target="$triple" --sysroot=/native/target -O2 -fPIC -c linux-abi.c -o /native/linux-abi.o; \
      sqlite=/native/target/usr/lib/libsqlite3.a; \
      set -- -p:SysRoot=/native/target -p:LinkerFlavor=lld -p:StripSymbols=false; \
    fi; \
    ar rcs /native/libmicroi_host_disk.a /native/linux-abi.o; \
    dotnet publish HostDiskGuard.csproj -c Release -r "linux-musl-$arch" --self-contained -o /out \
      -m:1 -p:UseSharedCompilation=false -p:PublishAot=true -p:StaticExecutable=true \
      -p:HostDiskNativeDirectory=/native -p:HostDiskSqliteLibrary="$sqlite" "$@"; \
    readelf -l /out/microi-disk-guard > /native/program-headers; \
    if grep -q INTERP /native/program-headers; then echo 'Host executable must link statically'; exit 1; fi
FROM target AS smoke
COPY --from=build /out/microi-disk-guard /microi-disk-guard
RUN strip --strip-debug --strip-unneeded /microi-disk-guard \
    && /microi-disk-guard version && /microi-disk-guard check-idle
FROM scratch AS artifact
COPY --from=smoke /microi-disk-guard /microi-disk-guard
