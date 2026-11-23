import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const run = new Function("V8", readFileSync(new URL("../engines/platform-ops-entry.js", import.meta.url), "utf8"));
const legacyUrl = "https://panel.example.com:61890";

function context(param, invoke, level = 9999) {
  return {
    OsClient: "platform",
    CurrentUser: { Level: level },
    OsClientModel: { MicroiOpsUrl: legacyUrl },
    Param: param,
    Method: { RunPlatformApiRuntime: invoke }
  };
}

test("旧宿主保留独立面板入口，已有更新执行器返回真实运行状态", () => {
  const previous = run(context(undefined, () => ({ Code: 0 })));
  assert.equal(previous.Data.Url, legacyUrl);
  assert.equal(previous.Data.Update, null);
  const snapshot = { Configured: true, Mode: "Notify", AutomaticAvailable: false };
  const current = run(context({}, request => {
    assert.deepEqual(request, { RuntimeKey: "ServerOperations", Action: "Inspect", Param: {} });
    return { Code: 1, Data: snapshot };
  }));
  assert.deepEqual(current.Data.Update, snapshot);
});

test("未知操作及非管理员不调用宿主", () => {
  const fail = () => assert.fail("不得调用更新执行器");
  assert.equal(run(context({ Action: "CheckNow" }, fail, 1)).Code, 0);
  assert.equal(run(context({ Action: "Shell" }, fail)).Code, 0);
});

test("只向宿主转发策略及预期修订，保持执行器的失败回执", () => {
  const revision = "a".repeat(64);
  const refused = { Code: 0, Msg: "执行器未就绪" };
  const result = run(context({ Action: "SetPolicy", Mode: "Automatic", ExpectedRevision: revision, Host: "other" }, request => {
    assert.deepEqual(request, {
      RuntimeKey: "ServerOperations", Action: "SetPolicy",
      Param: { Mode: "Automatic", ExpectedRevision: revision }
    });
    return refused;
  }));
  assert.deepEqual(result, refused);
});
