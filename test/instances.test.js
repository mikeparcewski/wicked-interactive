// instances.test.js — the cross-instance registry behind the UI project switcher (ADR-0025).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { registerInstance, deregisterInstance, listInstances } from "../src/service/instances.mjs";
import { removeLock, writeLock } from "../src/service/serve-bridge.mjs";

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

// Bridges up to 0.17.0 share instances.json beside the folder. `world` lays out real roots, with the
// lockfile a running bridge keeps in each.
function world() {
  const base = mkdtempSync(join(tmpdir(), "wi-inst-"));
  const shared = join(base, "instances.json");
  const root = (name) => { const r = join(base, name); mkdirSync(r, { recursive: true }); return r; };
  const old = (root, port, pid) => ({ root, name: basename(root), port, pid, updatedAt: "2026-01-01T00:00:00.000Z" });
  return { base, dir: join(base, "instances"), shared, root, old,
    share: (...entries) => writeFileSync(shared, JSON.stringify(Object.fromEntries(entries.map((e) => [e.root, e])))),
    clean: () => rmSync(base, { recursive: true, force: true }) };
}
const ports = (list) => list.map((i) => i.port).sort();

test("an older bridge is listed while it runs, and its file is never written", () => {
  const w = world();
  try {
    const [a, gone, both] = ["a", "gone", "both"].map(w.root);
    w.share(w.old(a, 4400, 111), w.old(gone, 4401, 222), w.old(both, 4402, 111));
    for (const r of [a, both]) writeLock(r, { pid: 111 });
    writeLock(gone, { pid: 222 });
    const before = readFileSync(w.shared, "utf8");
    const isAlive = (pid) => pid !== 222;
    assert.deepEqual(ports(listInstances({ dir: w.dir, isAlive })), [4400, 4402], "before any new bridge has registered");
    registerInstance(both, { port: 4500, pid: 333 }, w.dir); // this one restarted on the new version
    writeLock(both, { pid: 333 });
    assert.deepEqual(ports(listInstances({ dir: w.dir, isAlive })), [4400, 4500]);
    deregisterInstance(both, w.dir); removeLock(both);
    assert.deepEqual(ports(listInstances({ dir: w.dir, isAlive })), [4400], "stopped: the old entry does not come back");
    assert.equal(readFileSync(w.shared, "utf8"), before);
    writeFileSync(w.shared, '{"/work/old');
    assert.deepEqual(listInstances({ dir: w.dir }), [], "a half-written old file is no error");
  } finally { w.clean(); }
});

test("a new bridge that was killed does not hide the older one now running on its root", () => {
  const w = world();
  try {
    const a = w.root("a");
    registerInstance(a, { port: 4500, pid: 222 }, w.dir); // killed hard: its file stays
    w.share(w.old(a, 4400, 111)); writeLock(a, { pid: 111 });
    assert.deepEqual(ports(listInstances({ dir: w.dir, isAlive: (pid) => pid === 111 })), [4400]);
  } finally { w.clean(); }
});

test("a stopped project in the old file stays gone when another process gets its pid", () => {
  const w = world();
  try {
    const [stopped, restarted] = ["stopped", "restarted"].map(w.root);
    w.share(w.old(stopped, 4400, 111), w.old(restarted, 4401, 112)); // both pids are in use again
    registerInstance(restarted, { port: 4500, pid: 333 }, w.dir); writeLock(restarted, { pid: 333 });
    assert.deepEqual(ports(listInstances({ dir: w.dir, isAlive: () => true })), [4500]);
  } finally { w.clean(); }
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
