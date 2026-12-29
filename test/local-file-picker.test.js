import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMultiServer } from "../src/service/server.js";
import { initWorkspace } from "../src/service/workspace.js";
import { SPAWN_TOKEN_ENV } from "../src/service/serve-bridge.mjs";

const permit = "WICKED_BRIDGE_LOCAL_PICKER";
for (const [mode, managed, flag, enabled] of [
  ["managed without permission", true, undefined, false],
  ["managed shared", true, "0", false],
  ["managed with invalid permission", true, "true", false],
  ["managed single-user", true, "1", true],
  ["standalone", false, undefined, true],
]) {
  test("document picker in " + mode, async (t) => {
    const scratch = mkdtempSync(join(tmpdir(), "wi-picker-"));
    const old = new Map(["WICKED_BUS_DATA_DIR", SPAWN_TOKEN_ENV, permit].map(k => [k, process.env[k]]));
    t.after(() => {
      for (const [k, v] of old) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(scratch, { recursive: true, force: true });
    });
    process.env.WICKED_BUS_DATA_DIR = join(scratch, "bus");
    if (managed) process.env[SPAWN_TOKEN_ENV] = "unit-test-parent";
    else delete process.env[SPAWN_TOKEN_ENV];
    if (flag === undefined) delete process.env[permit];
    else process.env[permit] = flag;
    const root = join(scratch, "docs");
    const dir = join(root, "sample");
    initWorkspace(dir, "<h1>Test document</h1>");
    writeFileSync(join(dir, "test-source.txt"), "test");
    const service = createMultiServer({ root });
    try {
      const port = await service.start(0);
      const base = "http://127.0.0.1:" + port + "/d/sample/api";
      const target = base + "/fs?path=" + encodeURIComponent(dir);
      assert.equal((await fetch(base + "/versions")).status, 200);
      const response = await fetch(target);
      assert.equal(response.status, enabled ? 200 : 403);
      if (enabled) {
        assert.ok((await response.json()).entries.some(item => item.name === "test-source.txt"));
      } else {
        assert.deepEqual(await response.json(), { code: "local_only", error: "local only" });
      }
      assert.equal((await fetch(target, { method: "HEAD" })).status, response.status);
    } finally {
      await service.stop();
    }
  });
}
