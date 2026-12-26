// Import a cut from takes recorded elsewhere (a crew demo run's segments, so the run's demo can be edited):
// stage each chapter's bytes, name the chapters, one render; refused once the document has a cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { initWorkspace } from "../src/service/workspace.js";
import { createServer } from "../src/service/server.js";
import { importCut, importStagePath, loadCut, probeDuration, recutCut, restoreCut, stageImport } from "../src/service/demo-cut.js";
import { findFfmpeg } from "../src/service/demo.js";

const NEUTRAL = { palette: { canvas: "#16181d", surface: "#22252c", ink: "#f5f6f8", ink2: "#d4d7dd", muted: "#a2a7b1", line: "#33373f", accent: "#b8bec9", font: "system-ui", scheme: "dark" }, source: "fallback", theme: null };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "wi-import-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initWorkspace(dir, "<main><h1>Demo</h1></main>");
  mkdirSync(join(dir, "recordings"), { recursive: true });
  return dir;
}
// A fake ffmpeg: `-i <file>` reports a 3.5 s duration; an encode writes its output.
function encoder() {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    if (args.includes("-filters")) return { status: 0, stderr: " ... ass V->V Render ASS subtitles\n" };
    if (args.length === 3 && args[1] === "-i") return { status: 1, stderr: "Input #0, mov,mp4:\n  Duration: 00:00:03.50, start: 0.000000, bitrate: 5 kb/s\n  Stream #0:0(und): Video: h264, yuv420p\n" };
    writeFileSync(args.at(-1), "encoded");
    return { status: 0, stderr: "" };
  };
  return { runner, calls };
}

test("a chapter id is a plain slug; staging is atomic and refused once a cut exists", (t) => {
  const dir = fixture(t);
  for (const bad of ["../x", "A", "", "x/y", "-x", "x".repeat(49)]) assert.throws(() => importStagePath(dir, bad), (e) => e.payload.field === "chapter");
  assert.throws(() => stageImport(dir, "one", Buffer.alloc(0)), (e) => e.payload.field === "body");
  assert.deepEqual(stageImport(dir, "one", Buffer.from("video")), { chapter: "one", bytes: 5 });
  assert.equal(readFileSync(importStagePath(dir, "one"), "utf8"), "video");
  assert.ok(!existsSync(`${importStagePath(dir, "one")}.part`));
});

test("the import names staged chapters, makes one take each, renders once, and is refused twice", async (t) => {
  const dir = fixture(t), fake = encoder();
  stageImport(dir, "open", Buffer.from("a"));
  stageImport(dir, "close", Buffer.from("b"));
  const r = await importCut(dir, { title: "Tour", url: "http://127.0.0.1:5173/", chapters: [{ id: "open", title: "Open it", say: "First\nline" }, { id: "close", title: "Close it" }] }, { runner: fake.runner, skin: NEUTRAL });
  assert.equal(r.version, 1);
  const cut = JSON.parse(readFileSync(join(dir, "demo-cut.json"), "utf8"));
  assert.deepEqual(cut.chapters.map((c) => [c.id, c.title, c.take, c.inSec, c.outSec, c.say]), [
    ["open", "Open it", "_take-open-1.mp4", 0, 3.5, "First line"], ["close", "Close it", "_take-close-1.mp4", 0, 3.5, ""]]);
  assert.equal(cut.url, "http://127.0.0.1:5173/");
  assert.equal(cut.style.theme.palette, "skin");
  assert.equal(Object.hasOwn(cut, "sourceStyle"), false);
  assert.equal(cut.style.theme.titleCard.on, true);
  assert.equal(cut.style.theme.endCard.on, true);
  assert.equal(cut.style.captions.on, true);
  assert.ok(!existsSync(importStagePath(dir, "open")));
  await assert.rejects(importCut(dir, { chapters: [{ id: "open", title: "x" }] }, { runner: fake.runner }), (e) => e.status === 409 && e.payload.error === "cut_exists");
  assert.throws(() => stageImport(dir, "more", Buffer.from("c")), (e) => e.status === 409);
});

test("a supplied Labs intro and its composed scenes import once, survive trims and restore, and accept explicit styling", async (t) => {
  const dir = fixture(t), fake = encoder();
  const opts = { runner: fake.runner, skin: NEUTRAL };
  const chapters = [{ id: "intro", title: "Review one ticket" }, { id: "01-board", title: "Open details", say: "Read the details." }];
  for (const c of chapters) stageImport(dir, c.id, Buffer.from("source " + c.id));
  const first = await importCut(dir, { title: "Board demo", sourceStyle: "wicked-labs", chapters }, opts);
  const initial = loadCut(dir);
  assert.equal(initial.sourceStyle, "wicked-labs");
  assert.equal(initial.style.theme.palette, "skin");
  assert.deepEqual(initial.chapters.map((c) => c.id), ["intro", "01-board"]);
  assert.equal(initial.chapters[1].say, chapters[1].say);
  const unadorned = () => {
    const cut = loadCut(dir);
    assert.equal(cut.sourceStyle, "wicked-labs");
    assert.equal(cut.style.theme.titleCard.on, false);
    assert.equal(cut.style.theme.endCard.on, false);
    assert.equal(cut.style.captions.on, false);
    assert.equal(cut.style.captions.burnIn, false);
    const file = (ext) => readFileSync(join(dir, "recordings", "_v" + cut.version + "." + ext), "utf8");
    assert.equal(file("vtt").trim(), "WEBVTT");
    assert.doesNotMatch(file("ass"), /Dialogue:/);
    const args = fake.calls.filter((a) => a.includes("-filter_complex")).at(-1);
    assert.ok(!args.includes("lavfi"));
    assert.doesNotMatch(args[args.indexOf("-filter_complex") + 1], /scale=|pad=|ass=|overlay=/);
  };
  unadorned();
  const trimmed = await recutCut(dir, { expect_head: first.version, ops: [{ op: "chapter-trim", chapter: "01-board", inSec: 0.25, outSec: 3 }] }, opts);
  assert.equal(loadCut(dir).chapters[1].inSec, 0.25);
  unadorned();
  const style = { theme: { titleCard: { on: true, title: "An additional introduction" } }, captions: { on: true } };
  const styled = await recutCut(dir, { rev: trimmed.rev, chapters: chapters.map(({ id }) => ({ id })), style }, opts);
  const cues = readFileSync(join(dir, "recordings", "_v" + styled.version + ".vtt"), "utf8");
  assert.match(cues, /An additional introduction/);
  assert.match(cues, /Read the details\./);
  await restoreCut(dir, { from: first.version, rev: styled.rev }, opts);
  assert.deepEqual(loadCut(dir).chapters, initial.chapters);
  unadorned();
});

test("the import refuses unknown fields, duplicates, unstaged chapters and a bad title", async (t) => {
  const dir = fixture(t), fake = encoder();
  stageImport(dir, "one", Buffer.from("a"));
  for (const [body, field] of [
    ...["custom", "skin", "Wicked Labs", "", null, 7, { theme: "wicked-labs" }].map((sourceStyle) => [
      { chapters: [{ id: "one", title: "x" }], sourceStyle }, "sourceStyle",
    ]),
    [{ chapters: [{ id: "one", title: "x", sourceStyle: "wicked-labs" }] }, "chapters.0.sourceStyle"],
    [{ chapters: [{ id: "one", title: "x" }], style: { theme: { palette: "wicked-labs" } } }, "body.style"],
    [{ chapters: [{ id: "one", title: "x" }], extra: 1 }, "body.extra"],
    [{ chapters: [] }, "chapters"],
    [{ chapters: [{ id: "one", title: "x" }, { id: "one", title: "y" }] }, "chapters.1.id"],
    [{ chapters: [{ id: "one", title: "line\nbreak" }] }, "chapters.0.title"],
    [{ chapters: [{ id: "one", title: "x", color: "red" }] }, "chapters.0.color"],
  ]) await assert.rejects(importCut(dir, body, { runner: fake.runner }), (e) => e.payload.field === field, JSON.stringify(body));
  await assert.rejects(importCut(dir, { chapters: [{ id: "two", title: "x" }] }, { runner: fake.runner }), (e) => e.status === 409 && e.payload.error === "not_staged");
  assert.ok(existsSync(importStagePath(dir, "one")), "a refused import leaves the staged files");
});

test("a refused or failed import leaves the staged files, so the same POST can be retried", async (t) => {
  const dir = fixture(t);
  stageImport(dir, "open", Buffer.from("a"));
  stageImport(dir, "close", Buffer.from("b"));
  const body = { chapters: [{ id: "open", title: "Open" }, { id: "close", title: "Close" }] };
  // The second chapter is too short: nothing moves.
  const short = (args) => (args[1] === "-i" && args[2].endsWith("_import-close.mp4")
    ? { status: 1, stderr: "  Duration: 00:00:00.20, start: 0.000000, bitrate: 1 kb/s\n  Stream #0:0: Video: h264\n" } : encoder().runner(args));
  await assert.rejects(importCut(dir, body, { runner: short, skin: NEUTRAL }), (e) => e.payload.error === "too_short");
  assert.ok(existsSync(importStagePath(dir, "open")) && existsSync(importStagePath(dir, "close")));
  // The encoder fails mid-render: the takes go back to staging, no cut is written.
  const failing = (args) => (args.includes("-filter_complex") ? { status: 1, stderr: "boom" } : encoder().runner(args));
  await assert.rejects(importCut(dir, body, { runner: failing, skin: NEUTRAL }), (e) => e.payload.error === "ffmpeg_failed");
  assert.ok(existsSync(importStagePath(dir, "open")) && existsSync(importStagePath(dir, "close")) && !existsSync(join(dir, "demo-cut.json")));
  // The retry succeeds as it is.
  assert.equal((await importCut(dir, body, { runner: encoder().runner, skin: NEUTRAL })).version, 1);
});

test("only ffmpeg's own duration line counts, never metadata that contains the word; a file with no video stream is not a video", async () => {
  const stderr = "Input #0, mov:\n  Metadata:\n    title           : Duration: 00:00:00.50, start: 0\n  Duration: 00:01:05.25, start: 0.000000, bitrate: 9 kb/s\n  Stream #0:0(und): Video: h264\n";
  assert.equal(await probeDuration(() => ({ status: 1, stderr }), "/x"), 65.25);
  await assert.rejects(probeDuration(() => ({ status: 1, stderr: "  Duration: 00:00:05.00, start: 0.000000, bitrate: 1 kb/s\n  Stream #0:0: Audio: aac\n" }), "/x"), (e) => e.payload.error === "not_a_video");
});

test("the upload streams to disk under a cap, one at a time", async (t) => {
  const dir = fixture(t);
  const svc = createServer({ dir, demoCut: { runner: encoder().runner, fetchSkin: async () => NEUTRAL, uploadLimit: 16 } });
  const port = await svc.start(0);
  t.after(() => svc.stop());
  const put = (id, body) => fetch(`http://localhost:${port}/api/demo/import/${id}`, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body });
  assert.equal((await put("one", Buffer.alloc(10))).status, 200);
  const big = await put("two", Buffer.alloc(64));
  assert.equal(big.status, 413);
  assert.ok(!existsSync(importStagePath(dir, "two")) && !existsSync(`${importStagePath(dir, "two")}.part`));
  assert.equal((await put("three", Buffer.alloc(0))).status, 400);
  // A body that crosses the cap mid-stream (many chunks) still gets its 413, not a reset connection.
  const { request } = await import("node:http");
  const status = await new Promise((resolve, reject) => {
    const req = request({ host: "localhost", port, method: "PUT", path: "/api/demo/import/four", headers: { "Content-Type": "video/mp4" } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    let i = 0;
    const tick = () => { if (i++ < 20) { req.write(Buffer.alloc(8)); setTimeout(tick, 5); } else req.end(); };
    tick();
  });
  assert.equal(status, 413);
  assert.ok(!existsSync(importStagePath(dir, "four")) && !existsSync(`${importStagePath(dir, "four")}.part`));
  // And the document takes the next upload.
  assert.equal((await put("five", Buffer.alloc(4))).status, 200);
});

test("a duration ffmpeg cannot read is not a video", async () => {
  await assert.rejects(probeDuration(() => ({ status: 1, stderr: "Invalid data found" }), "/x"), (e) => e.payload.error === "not_a_video");
});

const ffmpeg = findFfmpeg();
test("the import-only source marker survives the HTTP round trip without resizing the original", {
  skip: !ffmpeg && "ffmpeg unavailable", timeout: 90_000,
}, async (t) => {
  const dir = fixture(t);
  const source = join(dir, "native.mp4");
  const run = (args) => {
    const result = spawnSync(ffmpeg, ["-v", "error", "-threads", "1", ...args], { timeout: 60_000 });
    assert.equal(result.status, 0, String(result.stderr));
    return result.stdout;
  };
  run(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=1", "-an", "-c:v", "libx264", "-threads", "1", source]);
  stageImport(dir, "scene", readFileSync(source));
  const svc = createServer({ dir, demoCut: { ffmpegPath: ffmpeg, skin: NEUTRAL } });
  const port = await svc.start(0);
  t.after(() => svc.stop());
  const request = async (path, method = "GET", body, status = 200) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/demo/${path}`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  };
  const sourceStyle = "wicked-labs";
  await request("import", "POST", { sourceStyle, chapters: [{ id: "scene", title: "One #5 = x; [CHAPTER]", say: "Show the list." }] });
  const cut = await request("cut");
  assert.equal(cut.sourceStyle, sourceStyle);
  assert.equal(cut.chapters[0].startSec, 0);
  assert.equal(cut.render.cardText, false);
  assert.equal(cut.render.burnIn, false);
  const frame = run(["-i", join(dir, "recordings", cut.render.mp4), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  assert.equal(frame.length, 320 * 180 * 3);
  const metadata = run(["-i", join(dir, "recordings", cut.render.mp4), "-f", "ffmetadata", "-"]).toString();
  assert.equal(metadata.split("\n").filter((line) => line === "[CHAPTER]").length, 1);
  assert.ok(metadata.includes("title=One \\#5 \\= x\\; [CHAPTER]"));
  for (const [path, body] of [
    ["style", { sourceStyle, style: {} }], ["style", { style: { sourceStyle } }],
    ["style", { style: { theme: { sourceStyle } } }], ["recut", { sourceStyle, chapters: [{ id: "scene" }] }],
    ["restore", { sourceStyle, from: cut.version }], ["takes", { sourceStyle }],
  ]) {
    const requestBody = path === "takes" ? body : { rev: cut.rev, ...body };
    const refusal = await request(path, path === "style" ? "PUT" : "POST", requestBody, 400);
    assert.match(refusal.field, /\.sourceStyle$/);
  }
  assert.equal((await request("cut")).version, cut.version);
});

test("real ffmpeg, through the routes: PUT two segments, POST the import, GET the cut", { skip: !ffmpeg && "ffmpeg unavailable", timeout: 180_000 }, async (t) => {
  const dir = fixture(t);
  const src = mkdtempSync(join(tmpdir(), "wi-import-src-"));
  t.after(() => rmSync(src, { recursive: true, force: true }));
  const make = (name, colour, seconds) => {
    const out = join(src, name);
    const r = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", `color=c=${colour}:s=320x180:r=30:d=${seconds}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", out], { encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(out);
  };
  const svc = createServer({ dir, demoCut: { ffmpegPath: ffmpeg, fetchSkin: async () => NEUTRAL } });
  const port = await svc.start(0);
  t.after(() => svc.stop());
  const base = `http://localhost:${port}/api/demo`;
  for (const [id, colour, s] of [["start", "red", 2], ["finish", "blue", 3]]) {
    const r = await fetch(`${base}/import/${id}`, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: make(`${id}.mp4`, colour, s) });
    assert.equal(r.status, 200, await r.clone().text());
  }
  assert.equal((await fetch(`${base}/import/..%2Fescape`, { method: "PUT", body: "x" })).status, 400);
  const imp = await fetch(`${base}/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Tour", chapters: [{ id: "start", title: "Start" }, { id: "finish", title: "Finish", say: "Done." }] }) });
  assert.equal(imp.status, 200, await imp.clone().text());
  const cut = await (await fetch(`${base}/cut`)).json();
  assert.deepEqual(cut.chapters.map((c) => [c.id, Math.round(c.outSec)]), [["start", 2], ["finish", 3]]);
  assert.equal(cut.skin.source, "fallback");
  assert.ok(existsSync(join(dir, "recordings", `_v${cut.version}.mp4`)));
});
