import { expect, test } from "@playwright/test";
import { compileStyle, parse } from "@vue/compiler-sfc";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileString } from "sass";

test("short rich text fields keep image menus and editor dialogs clickable outside the text area", async ({ page }) => {
    const component = new URL("../src/views/form-engine/diy-field-component/diy-richtext.vue", import.meta.url);
    const { descriptor } = parse(readFileSync(component, "utf8"));
    const scope = "data-v-richtext-fixture";
    const styles = compileStyle({ source: descriptor.styles[0].content, id: scope, scoped: true });
    expect(styles.errors).toEqual([]);
    const formCss = compileString('@use "diy-form"; @use "diy-form-table";', {
        loadPaths: [fileURLToPath(new URL("../src/views/form-engine/styles/", import.meta.url))],
        importers: [{ findFileUrl(url) { return url.startsWith("@/") ? new URL("../src/" + url.slice(2), import.meta.url) : null; } }],
        logger: { warn() {}, debug() {} }
    });
    const form = compileStyle({ source: formCss.css, id: "data-v-form", scoped: true });
    expect(form.errors).toEqual([]);
    const editorPath = fileURLToPath(new URL("../node_modules/@wangeditor/editor/dist/", import.meta.url));
    await page.setContent(`
        <style>.el-tabs__content { overflow-x: hidden; overflow-y: auto; }</style>
        <div class="itdos-diy-form diy-form--table-style" data-v-form>
          <div class="field-form-tabs"><div class="el-tabs__content">
            <div class="diy-form-table-group">
              <div class="richtext-editor-wrap" ${scope}>
                <div class="richtext-policy-bar" ${scope}>附件策略</div>
                <div class="richtext-toolbar" ${scope}></div>
                <div class="richtext-wysiwyg" style="height:60px" ${scope}></div>
              </div>
            </div>
          </div></div>
        </div>
        <div style="position:relative;height:320px;background:white">下一字段</div>`);
    await page.addStyleTag({ path: editorPath + "css/style.css" });
    await page.addStyleTag({ content: form.code + styles.code });
    await page.addScriptTag({ path: editorPath + "index.js" });
    // 使用实际工具栏和弹层；只检查命中区域，避免触发文件选择或上传。
    await page.evaluate(() => {
        const editor = window.wangEditor.createEditor({ selector: ".richtext-wysiwyg" });
        window.wangEditor.createToolbar({ editor, selector: ".richtext-toolbar" });
    });
    await page.locator("[data-slate-editor]").fill("正文");
    await page.locator('[data-menu-key="group-image"]').hover();
    const upload = page.locator('[data-menu-key="uploadImage"]');
    await expect(upload).toBeVisible();
    // Playwright 点击会自动滚动 overflow:hidden 的祖先，先在原位置验证菜单末项。
    const canClick = button => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 3));
    };
    expect(await upload.evaluate(canClick)).toBe(true);
    const insert = page.locator('[data-menu-key="insertImage"]');
    await expect(insert).not.toHaveClass(/disabled/);
    await insert.click();
    const modal = page.locator(".w-e-modal:visible");
    await expect(modal).toBeVisible();
    const confirm = modal.locator("button").last();
    expect(await confirm.evaluate(canClick)).toBe(true);
    await modal.locator("input").first().fill("https://example.org/image.png");
    await confirm.click({ trial: true, timeout: 3000 });
    await expect(page.locator(".richtext-wysiwyg")).toHaveCSS("height", "60px");
});
