import { startPortalFrame } from "./utils/saas-portal-frame.js";

// 先落实子系统浏览器存储与网关坐标，再加载任何读取租户会话的框架模块。
startPortalFrame()
    .then(() => import("./main.js"))
    .catch(error => {
        const root = document.getElementById("app");
        if (root) {
            root.replaceChildren();
            const message = document.createElement("p");
            message.setAttribute("role", "alert");
            message.textContent = error.message || "应用启动失败。";
            root.appendChild(message);
        }
        // 动态导入被拒绝时浏览器不会再发入口脚本 error 事件，明确告知启动层失败阶段。
        const scriptFailed = error.name === "SyntaxError" || /dynamically imported module|module script|importing a module/i.test(error.message);
        window.dispatchEvent(new CustomEvent("microi:app-boot-failed", {
            detail: { message: error.message, kind: scriptFailed ? "script" : "service" }
        }));
    });
