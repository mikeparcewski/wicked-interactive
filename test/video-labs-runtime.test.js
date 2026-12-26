// W16 v3: Wicked Labs browser-runtime preflight. Fully offline: every browser, install, clock and filesystem
// seam is an injected fake. Nothing here installs, downloads, launches a browser or touches the network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as labs from "../src/service/video-labs.js";
import { RecorderError, RECORDER_ERROR_CODES } from "../src/service/recorder-preflight.js";

const { labsOverlay, LabsError } = labs;
const DIR = "/state home/interactive/recorder-browsers", DIR2 = "/other home/interactive/recorder-browsers";
const FIX = (d) => `PLAYWRIGHT_BROWSERS_PATH="${d}" wicked-interactive doctor --install`;
const style = () => ({ theme: { titleCard: { on: false }, endCard: { on: false } }, captions: { on: false, burnIn: false, position: "bottom" } });

beforeEach(() => labs.resetLabsPreflight?.());

/** A fake Playwright: records launch options, then stops (the overlay drawing is not under test). */
function pw() {
  const s = { launches: [] };
  s.importPlaywright = async () => ({ chromium: { launch: async (o) => { s.launches.push(o); throw new Error("stop after launch"); } } });
  return s;
}
/** A fake preflight; `gate` (a promise) makes it slow, `fail` makes it throw. */
function pre({ gate, fail } = /** @type {{gate?: Promise<void>, fail?: Error}} */ ({})) {
  /** @type {{calls: any[], installed: boolean, installs: number, ensureBrowser?: any}} */
  const s = { calls: [], installed: false, installs: 0 };
  s.ensureBrowser = async (o) => {
    s.calls.push(o);
    if (s.installed) return { ok: true };
    if (gate) await gate;
    if (fail) throw fail;
    s.installed = true; s.installs++;
    return { ok: true };
  };
  return s;
}
const missing = (dir) => new RecorderError(RECORDER_ERROR_CODES.BROWSER_MISSING,
  `the recorder's browser is not installed — Playwright 1.60.0 needs chromium-headless-shell under ${dir}. Run \`wicked-interactive doctor --install\` (or \`x\`), then Re-record.`,
  { remedy: FIX(dir), browsers_path: dir, missing: ["chromium-headless-shell"] });
const manual = () => new Promise((resolve) => { const g = {}; g.p = new Promise((r) => { g.release = r; }); resolve(g); });
const timers = () => { const t = { fns: [], cleared: 0 }; t.setTimer = (fn) => { t.fns.push(fn); return t.fns.length; }; t.clearTimer = () => { t.cleared++; }; return t; };

async function run(extra = {}, env = {}) {
  const rec = mkdtempSync(join(tmpdir(), "labs-v3-"));
  try { return await labsOverlay(rec, style(), [], [], { env: { PLAYWRIGHT_BROWSERS_PATH: DIR, ...env }, ...extra }); }
  finally { rmSync(rec, { recursive: true, force: true }); }
}
const fails = (p) => p.then(() => assert.fail("expected a LabsError"), (e) => { assert.ok(e instanceof LabsError, String(e)); return e; });

function exes() {
  const d = mkdtempSync(join(tmpdir(), "labs-exe-"));
  const ok = join(d, "chrome"), plain = join(d, "plain"), dir = join(d, "dir");
  writeFileSync(ok, "#!/bin/sh\n"); chmodSync(ok, 0o755);
  writeFileSync(plain, "x"); chmodSync(plain, 0o644);
  mkdirSync(dir);
  return { d, ok, plain, dir, missing: join(d, "nope") };
}

test("override usable: no preflight, launches with the executable", async () => {
  const x = exes(), p = pw(), f = pre();
  try {
    const e = await fails(run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { WI_RECORDER_CHROME: x.ok }));
    assert.equal(f.calls.length, 0, "no Playwright probe or install under an explicit override");
    assert.equal(p.launches.length, 1);
    assert.equal(p.launches[0].executablePath, x.ok);
    assert.ok(e.message.length > 0);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

for (const [name, key, phrase] of [["missing", "missing", /not found/], ["a directory", "dir", /not a file/], ["not executable", "plain", /not executable/]]) {
  test(`override ${name}: precise bounded error naming WI_RECORDER_CHROME and the path, no preflight, no launch`, async () => {
    if (key === "plain" && process.platform === "win32") return;
    const x = exes(), p = pw(), f = pre();
    try {
      const e = await fails(run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { WI_RECORDER_CHROME: x[key] }));
      assert.ok(e.message.includes("WI_RECORDER_CHROME"), e.message);
      assert.ok(e.message.includes(x[key]), e.message);
      assert.match(e.message, phrase);
      assert.match(e.message, /unset it/);
      assert.ok(e.message.length <= 700);
      assert.equal(f.calls.length, 0, "never falls through to an install");
      assert.equal(p.launches.length, 0);
    } finally { rmSync(x.d, { recursive: true, force: true }); }
  });
}

test("browser present: the preflight runs once, with the same env, then Labs launches", async () => {
  const p = pw(), f = pre();
  f.installed = true;
  await fails(run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].env.PLAYWRIGHT_BROWSERS_PATH, DIR);
  assert.equal(p.launches.length, 1);
});

test("auto-install off and browser absent: bounded error with the directory, the prefixed command and the split note", async () => {
  const p = pw(), f = pre({ fail: missing(DIR) });
  const e = await fails(run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { WI_RECORDER_AUTO_INSTALL: "0" }));
  assert.ok(e.message.includes(DIR));
  assert.ok(e.message.includes(FIX(DIR)), e.message);
  assert.match(e.message, /WI_RECORDER_AUTO_INSTALL=0/);
  assert.match(e.message, /host demo recorder installs into the default Playwright cache/);
  assert.ok(e.message.length <= 700);
  assert.equal(p.launches.length, 0, "no launch into a directory known to be empty");
});

test("PLAYWRIGHT_BROWSERS_PATH unset: says the default Playwright cache, bare command, no split note", async () => {
  const p = pw(), err = new RecorderError(RECORDER_ERROR_CODES.BROWSER_MISSING, "the recorder's browser is not installed — needs chromium-headless-shell in Playwright's default browser cache.", { remedy: "wicked-interactive doctor --install", missing: ["x"] });
  const f = pre({ fail: err });
  const rec = mkdtempSync(join(tmpdir(), "labs-v3-"));
  try {
    const e = await fails(labsOverlay(rec, style(), [], [], { env: {}, importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }));
    assert.match(e.message, /the default Playwright cache/);
    assert.ok(!/host demo recorder/.test(e.message), e.message);
    assert.ok(!e.message.includes("PLAYWRIGHT_BROWSERS_PATH="), e.message);
  } finally { rmSync(rec, { recursive: true, force: true }); }
});

test("probe error: reported with the directory, without the split note", async () => {
  const err = new RecorderError(RECORDER_ERROR_CODES.BROWSER_MISSING, "the recorder's browser could not be verified: the bundled Playwright CLI could not be resolved", { remedy: FIX(DIR), browsers_path: DIR });
  const e = await fails(run({ importPlaywright: pw().importPlaywright, ensureBrowser: pre({ fail: err }).ensureBrowser }));
  assert.match(e.message, /could not be verified/);
  assert.ok(e.message.includes(DIR));
  assert.ok(!/host demo recorder/.test(e.message), e.message);
});

test("install failure: bounded error naming the directory and the prefixed command", async () => {
  const err = new RecorderError(RECORDER_ERROR_CODES.BROWSER_INSTALL_FAILED, "installing the recorder's browser failed: " + "getaddrinfo ENOTFOUND ".repeat(200), { remedy: FIX(DIR), browsers_path: DIR, cause: "getaddrinfo ENOTFOUND ".repeat(200) });
  const e = await fails(run({ importPlaywright: pw().importPlaywright, ensureBrowser: pre({ fail: err }).ensureBrowser }));
  assert.ok(e.message.includes(DIR));
  assert.ok(e.message.includes(FIX(DIR)));
  assert.match(e.message, /failed/);
  assert.ok(e.message.length <= 700, `length ${e.message.length}`);
});

test("concurrency: N overlapping calls on one directory share ONE preflight and all get its result", async () => {
  const g = await manual(), p = pw(), f = pre({ gate: g.p });
  const calls = Array.from({ length: 5 }, () => run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }));
  await new Promise((r) => setImmediate(r));
  assert.equal(f.calls.length, 1, "exactly one preflight/install");
  g.release();
  for (const c of calls) await fails(c);
  assert.equal(f.installs, 1);
  assert.equal(p.launches.length, 5, "every caller launched after the shared result");
});

test("concurrency: a shared failure reaches every caller; the map is cleaned so a later call retries", async () => {
  const g = await manual(), p = pw();
  const f = pre({ gate: g.p, fail: missing(DIR) });
  const calls = Array.from({ length: 3 }, () => run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { WI_RECORDER_AUTO_INSTALL: "0" }));
  await new Promise((r) => setImmediate(r));
  g.release();
  for (const c of calls) assert.ok((await fails(c)).message.includes(DIR));
  assert.equal(f.calls.length, 1);
  await fails(run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { WI_RECORDER_AUTO_INSTALL: "0" }));
  assert.equal(f.calls.length, 2, "settled promises are not cached");
});

test("isolation: different browsers directories never share a preflight", async () => {
  const g = await manual(), p = pw(), f = pre({ gate: g.p });
  const a = run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { PLAYWRIGHT_BROWSERS_PATH: DIR });
  const b = run({ importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser }, { PLAYWRIGHT_BROWSERS_PATH: DIR2 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(f.calls.map((c) => c.env.PLAYWRIGHT_BROWSERS_PATH).sort(), [DIR, DIR2].sort());
  g.release();
  await fails(a); await fails(b);
});

test("deadline: a slow install answers 'still installing' without waiting; the shared install finishes and the next call benefits", async () => {
  const g = await manual(), p = pw(), f = pre({ gate: g.p }), t = timers();
  const seams = { importPlaywright: p.importPlaywright, ensureBrowser: f.ensureBrowser, setTimer: t.setTimer, clearTimer: t.clearTimer };
  const first = run(seams);
  await new Promise((r) => setImmediate(r));
  assert.equal(t.fns.length, 1, "a deadline timer is armed");
  t.fns[0]();
  const e = await fails(first);
  assert.match(e.message, /still installing/);
  assert.match(e.message, /Try again shortly/);
  assert.ok(e.message.includes(DIR));
  assert.ok(t.cleared >= 1, "the timer is cleared");
  assert.equal(p.launches.length, 0);
  g.release();
  await new Promise((r) => setImmediate(r));
  assert.equal(f.installs, 1, "the install continued after the request gave up");
  await fails(run(seams));
  assert.equal(f.installs, 1, "no second install");
  assert.equal(p.launches.length, 1, "the next call launches");
});

test("deadline: option and env set the wait; invalid values fall back to the 20 s default", async () => {
  for (const [opt, env, want] of [[1500, undefined, 1500], [undefined, "2500", 2500], [undefined, "abc", 20000], [0, undefined, 20000]]) {
    labs.resetLabsPreflight?.();
    const t = [], f = pre();
    f.installed = true;
    const e = { setTimer: (fn, ms) => { t.push(ms); return 1; }, clearTimer() {}, ensureBrowser: f.ensureBrowser, importPlaywright: pw().importPlaywright, preflightDeadlineMs: opt };
    await fails(run(e, env === undefined ? {} : { WI_LABS_PREFLIGHT_DEADLINE_MS: env }));
    assert.deepEqual(t, [want]);
  }
});
