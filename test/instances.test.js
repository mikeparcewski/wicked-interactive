// instances.test.js — the cross-instance registry behind the UI project switcher (ADR-0025).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerInstance, deregisterInstance, listInstances } from "../src/service/instances.mjs";

test("registry: register → list → re-register (no dupe) → deregister", () => {
  const base = mkdtempSync(join(tmpdir(), "wi-inst-"));
  const dir = join(base, "instances");
  try {
    assert.deepEqual(listInstances({ dir }), [], "empty to start");
    registerInstance("/work/proj-a/docs", { port: 4400, pid: 111, version: "x" }, dir);
    registerInstance("/work/proj-b/docs", { port: 4401, pid: 222, version: "x" }, dir);
    const all = listInstances({ dir });
    assert.equal(all.length, 2);
    const a = all.find((i) => i.root === "/work/proj-a/docs");
    assert.equal(a.port, 4400);
    assert.equal(a.name, "docs", "name is the root basename");

    // re-register the same root updates in place (no duplicate row)
    registerInstance("/work/proj-a/docs", { port: 4400, pid: 999, version: "y" }, dir);
    assert.equal(listInstances({ dir }).length, 2, "still 2 — re-register replaces");
    assert.equal(listInstances({ dir }).find((i) => i.root === "/work/proj-a/docs").pid, 999);

    // isAlive filter drops dead pids (the switcher only shows live instances)
    const alive = listInstances({ dir, isAlive: (pid) => pid === 999 });
    assert.deepEqual(alive.map((i) => i.root), ["/work/proj-a/docs"]);

    deregisterInstance("/work/proj-a/docs", dir);
    assert.deepEqual(listInstances({ dir }).map((i) => i.root), ["/work/proj-b/docs"]);
    deregisterInstance("/work/proj-a/docs", dir); // idempotent — already gone
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("registry tolerates a missing folder (returns [])", () => {
  assert.deepEqual(listInstances({ dir: join(tmpdir(), "wi-nope", "instances") }), []);
});

test("a folder that cannot be made is a false, never a throw (the server still starts)", () => {
  const base = mkdtempSync(join(tmpdir(), "wi-inst-"));
  try {
    writeFileSync(join(base, "instances"), "a file where the folder should be");
    assert.equal(registerInstance("/work/proj-a/docs", { pid: 111 }, join(base, "instances")), false);
    assert.equal(deregisterInstance("/work/proj-a/docs", join(base, "instances")), false);
    assert.deepEqual(listInstances({ dir: join(base, "instances") }), []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a bridge from before the folder is listed while it runs, and its file is never written", () => {
  const base = mkdtempSync(join(tmpdir(), "wi-inst-"));
  const dir = join(base, "instances");
  const old = JSON.stringify({
    "/work/old/docs": { root: "/work/old/docs", name: "docs", port: 4400, pid: 111 },
    "/work/gone/docs": { root: "/work/gone/docs", name: "docs", port: 4401, pid: 222 },
    "/work/both/docs": { root: "/work/both/docs", name: "docs", port: 4402, pid: 111 },
  });
  const isAlive = (pid) => pid !== 222;
  try {
    writeFileSync(join(base, "instances.json"), old);
    assert.equal(listInstances({ dir, isAlive }).length, 2, "listed before any new bridge has registered");
    registerInstance("/work/both/docs", { port: 4500, pid: 333 }, dir); // this one restarted on the new version
    const live = Object.fromEntries(listInstances({ dir, isAlive }).map((i) => [i.root, i.port]));
    assert.deepEqual(live, { "/work/both/docs": 4500, "/work/old/docs": 4400 });
    deregisterInstance("/work/both/docs", dir);
    assert.equal(readFileSync(join(base, "instances.json"), "utf8"), old);
    writeFileSync(join(base, "instances.json"), '{"/work/old');
    assert.deepEqual(listInstances({ dir }), [], "a half-written old file is no error");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("one unreadable entry and a half-written one hide no other instance", () => {
  const dir = mkdtempSync(join(tmpdir(), "wi-inst-"));
  try {
    registerInstance("/work/proj-a/docs", { port: 4400, pid: 111 }, dir);
    writeFileSync(join(dir, "torn.json"), '{"root": "/work/pro');
    writeFileSync(join(dir, "other.json.42.tmp"), '{"root": "/work/proj-c/docs"}');
    assert.deepEqual(listInstances({ dir }).map((i) => i.root), ["/work/proj-a/docs"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// #345: every bridge on the host shares the registry, and two daemons start and stop bridges at once.
test("processes that register and deregister at the same time lose no entry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wi-inst-"));
  const module = new URL("../src/service/instances.mjs", import.meta.url).href;
  const script = `const { registerInstance, deregisterInstance } = await import(${JSON.stringify(module)});
    const [dir, id] = process.argv.slice(1);
    for (let i = 0; i < 40; i++) {
      registerInstance("/work/keep-" + id + "-" + i, { pid: 1 }, dir);
      registerInstance("/work/drop-" + id, { pid: 1 }, dir);
      deregisterInstance("/work/drop-" + id, dir);
    }`;
  try {
    const codes = await Promise.all(["a", "b", "c"].map((id) => new Promise((done, fail) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script, dir, id], { stdio: "inherit" });
      child.on("error", fail).on("exit", done);
    })));
    assert.deepEqual(codes, [0, 0, 0]);
    const want = ["a", "b", "c"].flatMap((id) => Array.from({ length: 40 }, (_, i) => `/work/keep-${id}-${i}`));
    assert.deepEqual(listInstances({ dir }).map((i) => i.root).sort(), want.sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
