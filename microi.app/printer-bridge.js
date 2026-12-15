// 5+ 的本地预加载脚本。只在壳配置的站点生效，网页无需取得任何包路径或加载参数。
(function () {
    "use strict";
    if (location.origin !== "__MICROI_APP_ORIGIN__" || window.top !== window || window.MicroiSpp) return;

    function addHomeStyle() {
        const style = document.createElement("style");
        style.textContent = /* HOME_CSS */ "";
        document.head.appendChild(style);
    }
    if (document.head) addHomeStyle();
    else document.addEventListener("DOMContentLoaded", addHomeStyle, {once: true});

    // 旧站点按 microi_ble_info 自动握手。先核对新键已保存，再迁移旧 SPP 记忆。
    for (const name of ["localStorage", "sessionStorage"]) {
        try {
            const storage = window[name];
            const value = storage.getItem("microi_ble_info");
            const info = value && JSON.parse(value);
            if (info && info.deviceId && String(info.transport).toLowerCase() === "spp") {
                storage.setItem("microi_spp_info_v2", value);
                if (storage.getItem("microi_spp_info_v2") === value) storage.removeItem("microi_ble_info");
            }
        } catch (error) {
            console.warn("无法迁移蓝牙打印机记忆");
        }
    }

    function install() {
        const android = window.plus && window.plus.android;
        if (!android || window.MicroiSpp) return;
        const invoke = (object, method, ...args) => android.invoke(object, method, ...args);
        let channelClass;
        let active;

        // 5+ 云打包没有 Java 工程入口。Android 8 以上按需从本 APK 的签名资源中读取唯一固定的工作线程。
        // 不接受网页提供的代码、文件或下载地址。旧设备保留 plus.bluetooth 的 BLE 路径。
        function createChannel() {
            if (!channelClass) {
                const activity = android.runtimeMainActivity();
                const assets = invoke(activity, "getAssets");
                const stream = invoke(assets, "open", "apps/__MICROI_APP_ID__/www/printer.dex");
                if (!stream) throw new Error("缺少蓝牙打印组件");
                try {
                    const length = invoke(stream, "available");
                    if (!(length > 0 && length < 262144)) throw new Error("蓝牙打印组件大小异常");
                    const buffer = invoke("java.nio.ByteBuffer", "allocateDirect", length);
                    const input = invoke("java.nio.channels.Channels", "newChannel", stream);
                    let read = 0;
                    while (read < length) {
                        const count = invoke(input, "read", buffer);
                        if (!(count > 0)) throw new Error("读取蓝牙打印组件失败");
                        read += count;
                    }
                    invoke(buffer, "flip");
                    const loader = android.newObject("dalvik.system.InMemoryDexClassLoader", buffer, invoke(activity, "getClassLoader"));
                    channelClass = invoke(loader, "loadClass", "net.microi.print.PrinterChannel");
                } finally {
                    invoke(stream, "close");
                }
            }
            const channel = channelClass && invoke(channelClass, "newInstance");
            if (!channel || invoke(channel, "status") !== "idle") throw new Error("蓝牙打印组件初始化失败，请选择 BLE");
            return channel;
        }

        function open(address) {
            if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(address)) throw new Error("无效的蓝牙地址");
            if (active) active.close();
            const channel = createChannel();
            let connected = false;
            let closed = false;
            function close() {
                if (closed) return;
                closed = true;
                connected = false;
                if (active === socket) active = null;
                invoke(channel, "cancel");
            }
            async function waitForReady(timeout, interval) {
                const end = Date.now() + timeout;
                while (!closed) {
                    const status = invoke(channel, "status");
                    if (status === "ready") {
                        connected = true;
                        return;
                    }
                    if (!status || status.startsWith("error:") || Date.now() > end) {
                        close();
                        throw new Error(status && status.startsWith("error:") ? status.slice(6) : "打印机响应超时");
                    }
                    await new Promise(resolve => setTimeout(resolve, interval));
                }
                throw new Error("打印连接已取消");
            }
            const socket = {
                isConnected: () => connected,
                close,
                async write(bytes) {
                    const encoded = btoa(String.fromCharCode(...bytes));
                    if (!connected || !invoke(channel, "send", encoded)) throw new Error("打印机忙或连接已断开");
                    return waitForReady(9000, 5);
                }
            };
            active = socket;
            invoke(channel, "start", address);
            socket.ready = waitForReady(13000, 60);
            return socket;
        }
        const version = android.importClass("android.os.Build$VERSION");
        if (Number(version && version.SDK_INT) >= 26) {
            window.MicroiSpp = Object.freeze({open});
            window.addEventListener("pagehide", () => { if (active) active.close(); });
        }
    }
    if (window.plus) install();
    else document.addEventListener("plusready", install, {once: true});
})();
