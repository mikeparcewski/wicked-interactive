// The video follows the studio skin by default (operator 2026-10-14): crew's palette is read per render, two skins
// give two different cards, no skin gives the neutral fallback, custom colours win, and a real render's title card
// carries the skin's canvas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { initWorkspace } from "../src/service/workspace.js";
import { createServer } from "../src/service/server.js";
import { labsFrames } from "../src/service/video-labs.js";
import { recorderBrowserStatus } from "../src/service/recorder-preflight.js";
import { defaultStyle, renderCut, validateStyle, loadCut, captionEvents, timeline, ffmpegRunner } from "../src/service/demo-cut.js";
import { findFfmpeg } from "../src/service/demo.js";
import { checkedPalette, effectiveTheme, fetchSkin, NEUTRAL_PALETTE } from "../src/service/video-skin.js";

// wicked-light and wicked-dark as crew resolves them (crew src/appearance/video-palette.ts).
const LIGHT = { canvas: "#e8edf1", surface: "#ffffff", ink: "#0b0f14", ink2: "#1e262e", muted: "#38434e", line: "#dbe3e9", accent: "#224a5e", font: "Archivo", scheme: "light" };
const DARK = { canvas: "#0d1117", surface: "#1b222e", ink: "#e6edf3", ink2: "#cdd6df", muted: "#aeb9c4", line: "#2a3442", accent: "#8fc7e6", font: "Archivo", scheme: "dark" };
const skinOf = (palette) => ({ palette, source: "studio-skin", theme: palette.scheme === "light" ? "wicked-light" : "wicked-dark" });

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "wi-skin-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initWorkspace(dir, "<main><h1>Demo</h1></main>");
  mkdirSync(join(dir, "recordings"), { recursive: true });
  return dir;
}
function cut(style = defaultStyle("Tour")) {
  return { rev: 1, version: 0, chapters: [{ id: "one", title: "One", say: "Words", take: "_take-one-1.webm", inSec: 0, outSec: 2 }],
    takes: { one: [{ file: "_take-one-1.webm", durationSec: 2, at: "2026-10-14T00:00:00Z" }] }, style };
}
function encoder() {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    if (args.includes("-filters")) return { status: 0, stderr: " ... ass V->V Render ASS subtitles\n" };
    writeFileSync(args.at(-1), "encoded");
    return { status: 0, stderr: "" };
  };
  return { runner, calls };
}
const cardColour = (calls) => calls.find((a) => a.includes("-filter_complex")).find((x) => x.startsWith("color=c="));

test("a palette from crew is checked: #rrggbb colours, a plain font name, else none", () => {
  assert.deepEqual(checkedPalette(LIGHT), LIGHT);
  assert.equal(checkedPalette({ ...LIGHT, accent: "red" }), null);
  assert.equal(checkedPalette({ ...LIGHT, canvas: "url(x)" }), null);
  assert.equal(checkedPalette({ ...LIGHT, font: "x'); }" }).font, "system-ui");
});

test("the skin comes from crew's video-palette route; no crew, an error or a slow answer is the neutral fallback", async () => {
  const seen = [];
  const ok = await fetchSkin({ env: { WICKED_CREW_API: "http://127.0.0.1:9" }, fetchImpl: async (url) => { seen.push(url); return { ok: true, json: async () => ({ source: "studio-skin", theme: "wicked-dark", palette: DARK }) }; } });
  assert.deepEqual(seen, ["http://127.0.0.1:9/api/v1/appearance/video-palette"]);
  assert.deepEqual(ok, { palette: DARK, source: "studio-skin", theme: "wicked-dark" });
  assert.equal((await fetchSkin({ env: {} })).source, "fallback");
  assert.equal((await fetchSkin({ env: { WICKED_CREW_API: "http://x" }, fetchImpl: async () => { throw new Error("down"); } })).palette, NEUTRAL_PALETTE);
  const slow = await fetchSkin({ env: { WICKED_CREW_API: "http://x" }, timeoutMs: 20, fetchImpl: (_u, { signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted")))) });
  assert.equal(slow.source, "fallback");
});

test("two skins give two different cards; no skin gives the neutral fallback; custom colours win over any skin", async (t) => {
  const renders = [];
  for (const skin of [skinOf(LIGHT), skinOf(DARK), { palette: NEUTRAL_PALETTE, source: "fallback", theme: null }]) {
    const dir = fixture(t), fake = encoder();
    await renderCut(dir, cut(), { runner: fake.runner, skin });
    renders.push({ card: cardColour(fake.calls), ass: readFileSync(join(dir, "recordings", "_v1.ass"), "utf8"), record: JSON.parse(readFileSync(join(dir, "versions.json"))).versions.at(-1).render.palette });
  }
  assert.deepEqual(renders.map((r) => r.card.slice(0, 16)), ["color=c=0xE8EDF1", "color=c=0x0D1117", "color=c=0x16181D"]);
  assert.notEqual(renders[0].ass.match(/^Style: Caption.*$/m)[0], renders[1].ass.match(/^Style: Caption.*$/m)[0]);
  assert.match(renders[0].ass, /^Style: Caption,Archivo,/m);
  assert.deepEqual(renders.map((r) => r.record.source), ["studio-skin", "studio-skin", "fallback"]);
  // A custom style keeps its own colours whatever the skin, and is never fetched for.
  const dir = fixture(t), fake = encoder();
  const custom = validateStyle({ theme: { background: "#336699" } }, "Tour");
  assert.equal(custom.theme.palette, "custom");
  await renderCut(dir, cut(custom), { runner: fake.runner, fetchSkin: async () => { throw new Error("must not fetch"); } });
  assert.ok(cardColour(fake.calls).startsWith("color=c=0x336699"));
  // The stored cut keeps the choice, not the resolved colours.
  assert.equal(loadCut(dir).style.theme.palette, "custom");
});

test("a style stored before `palette` existed reads as following the skin, and can be switched", () => {
  const legacy = defaultStyle("Tour");
  delete legacy.theme.palette;
  assert.equal(validateStyle({}, "Tour", legacy).theme.palette, "skin");
  assert.equal(validateStyle({ theme: { palette: "custom" } }, "Tour", legacy).theme.palette, "custom");
  assert.throws(() => validateStyle({ theme: { palette: "neon" } }), (e) => e.payload.field === "style.theme.palette");
  assert.equal(effectiveTheme(defaultStyle("Tour").theme, skinOf(DARK)).background, DARK.canvas);
});

test("GET /api/demo/cut reports the skin and the colours the next render uses", async (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, "demo-cut.json"), JSON.stringify(cut()));
  const svc = createServer({ dir, demoCut: { runner: encoder().runner, fetchSkin: async () => skinOf(DARK) } });
  const port = await svc.start(0);
  t.after(() => svc.stop());
  const body = await (await fetch(`http://localhost:${port}/api/demo/cut`)).json();
  assert.deepEqual(body.skin, { source: "studio-skin", theme: "wicked-dark", palette: DARK });
  assert.equal(body.resolvedTheme.background, DARK.canvas);
  assert.equal(body.style.theme.palette, "skin");
});

const ffmpeg = findFfmpeg();
test("real ffmpeg: a light and a dark skin give title cards in their own canvas colours", { skip: !ffmpeg && "ffmpeg unavailable", timeout: 180_000 }, async (t) => {
  const pixel = (file, at) => {
    const r = spawnSync(ffmpeg, ["-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "crop=8:8:0:0,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { timeout: 60_000 });
    assert.equal(r.status, 0, String(r.stderr));
    return [...r.stdout.subarray(0, 3)];
  };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (const palette of [LIGHT, DARK]) {
    const dir = fixture(t);
    const r = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=gray:s=320x180:r=30:d=2", "-c:v", "libvpx-vp9", "-threads", "2", "-pix_fmt", "yuv420p", join(dir, "recordings", "_take-one-1.webm")], { encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    const { version } = await renderCut(dir, cut(), { ffmpegPath: ffmpeg, skin: skinOf(palette) });
    const got = pixel(join(dir, "recordings", `_v${version}.mp4`), 0.5);
    const want = hex(palette.canvas);
    assert.ok(got.every((c, i) => Math.abs(c - want[i]) <= 12), `title card ${got} vs skin canvas ${want}`);
    // Frames to look at: the title card of each skin.
    const out = process.env.WI_SKIN_FRAMES;
    if (out) spawnSync(ffmpeg, ["-y", "-v", "error", "-ss", "1.2", "-i", join(dir, "recordings", `_v${version}.mp4`), "-frames:v", "1", join(out, `skin-${palette.scheme}-title.png`)]);
  }
});

test("Wicked Labs is an explicit preset and saved colors remain editable", () => {
  const base = validateStyle({ theme: { palette: "wicked-labs" } });
  assert.equal(base.theme.palette, "wicked-labs");
  assert.equal(validateStyle({ theme: { titleCard: { title: "Cedar" } } }, "Tour", base).theme.palette, "wicked-labs");
  const colors = effectiveTheme(base.theme, skinOf(LIGHT));
  assert.deepEqual([colors.background, colors.foreground, colors.accent, colors.font], ["#141414", "#ededea", "#ffda19", "Wicked Sans"]);
  const edited = validateStyle({ theme: { background: "#aabbcc" } }, "Tour", base);
  assert.equal(edited.theme.palette, "custom");
  assert.equal(effectiveTheme(edited.theme, skinOf(DARK)).background, "#aabbcc");
  assert.equal(validateStyle({ theme: { palette: "skin" } }, "Tour", base).theme.palette, "skin");
  for (const palette of ["Wicked Labs", "wicked-labs.css", null, 42]) {
    assert.throws(() => validateStyle({ theme: { palette } }), (e) => e.payload.field === "style.theme.palette");
  }
});

test("Wicked Labs requires its local overlay renderer and leaves a prior cut intact on failure", async (t) => {
  const dir = fixture(t), fake = encoder();
  const original = cut();
  await renderCut(dir, original, { runner: fake.runner, skin: skinOf(LIGHT) });
  const saved = loadCut(dir);
  const before = readFileSync(join(dir, "versions.json"));
  const files = readdirSync(join(dir, "recordings")).sort();
  const themed = { ...saved, style: validateStyle({ theme: { palette: "wicked-labs" } }, "Tour", saved.style) };
  let launches = 0;
  await assert.rejects(renderCut(dir, themed, {
    runner: fake.runner,
    fetchSkin: () => assert.fail("an explicit preset never needs crew"),
    ensureBrowser: async () => ({ ok: true }), // Reach the simulated launch failure without installing Chromium.
    importPlaywright: async () => ({ chromium: { launch: async () => { launches += 1; throw new Error("no browser"); } } }),
  }), (e) => e.payload?.error === "video_skin_unavailable" && /Chromium/.test(e.payload.hint));
  assert.equal(launches, 1);
  assert.deepEqual(loadCut(dir), saved);
  assert.deepEqual(readFileSync(join(dir, "versions.json")), before);
  assert.deepEqual(readdirSync(join(dir, "recordings")).sort(), files);
  assert.equal(fake.calls.filter((c) => c.includes("-filter_complex")).length, 1);
});

test("Wicked Labs follows the stitched caption windows and leaves a quiet chapter quiet", () => {
  const value = cut(validateStyle({
    theme: { palette: "wicked-labs", titleCard: { on: false }, endCard: { on: false } },
    captions: { wrapChars: 20, maxLines: 1 },
  }));
  value.chapters[0].say = "A sentence with enough words for more than a single line.";
  value.chapters.push({ ...value.chapters[0], id: "two", title: "Two", say: "" });
  const chapters = timeline(value);
  const captions = captionEvents(value);
  const frames = labsFrames(value.style, chapters, captions);
  assert.equal(frames.length, captions.length + 1);
  assert.ok(captions.length > 1);
  assert.deepEqual(frames.slice(0, -1).map((f) => f.lines), captions.map((c) => c.lines));
  assert.equal(frames.reduce((s, f) => s + f.seconds, 0), 4);
  assert.deepEqual(frames.at(-1).lines, []);
  value.style.captions.burnIn = false;
  assert.deepEqual(labsFrames(value.style, chapters, []).map((f) => f.soft), [true, false]);
  value.style.captions.on = false;
  assert.deepEqual(labsFrames(value.style, chapters, []).map((f) => f.soft), [false, false]);
});

// Like the other real-layout tests, acceptance requires the browser. The regular unit job
// explicitly omits the Playwright download, and declares missing local dependencies.
const recorder = await recorderBrowserStatus();
const missing = !ffmpeg ? "ffmpeg unavailable" : !recorder.ok ? "recorder browser unavailable" : false;
test("real FFmpeg and Chromium render the selected Labs treatment without libass or external input", {
  skip: process.env.WI_REQUIRE_BROWSER !== "1" && missing, timeout: 180_000,
}, async (t) => {
  assert.ok(!missing, "WI_REQUIRE_BROWSER is set but " + missing);
  const dir = fixture(t);
  const file = (name) => join(dir, "recordings", name);
  const run = (args) => {
    const r = spawnSync(ffmpeg, ["-loglevel", "error", "-threads", "1", ...args], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(r.status, 0, String(r.stderr));
    return r.stdout;
  };
  run(["-f", "lavfi", "-i", "color=c=lime:s=320x180:r=25:d=2", "-c:v", "libvpx-vp9", "-threads", "1", file("_take-one-1.webm")]);
  const source = cut(validateStyle({
    theme: { palette: "wicked-labs", titleCard: { title: "<em>Plan a trip</em>", seconds: 0.64 }, endCard: { seconds: 0.59 } },
    captions: { wrapChars: 35, maxLines: 1 },
  }));
  source.chapters[0].say = "Open <the guide> & check {Q} \\N. Choose a time.";
  source.chapters[0].title = "W".repeat(80);
  source.chapters[0].outSec = 0.83;
  const second = "_take-two-1.webm";
  writeFileSync(file(second), readFileSync(file("_take-one-1.webm")));
  source.takes.two = [{ ...source.takes.one[0], file: second }];
  source.chapters.push({ id: "two", title: "Two", say: "Next", take: second, inSec: 0.83, outSec: 2 });
  const runner = async (args, opts) => {
    if (args.includes("-filters")) return { status: 0, stderr: " ... overlay VV->V Overlay\n" };
    if (args.includes("-filter_complex")) {
      assert.ok(!args.join(" ").includes("<the guide>"));
      assert.ok(!args.join(" ").includes("<em>"));
      assert.equal(args[args.indexOf("-safe") + 1], "1");
      const list = args.find((arg) => arg.endsWith(".ffconcat"));
      assert.match(readFileSync(list, "utf8"), /^ffconcat version 1\.0\n(file \d+\.png\nduration [\d.]+\n){5}$/);
    }
    return ffmpegRunner(ffmpeg)(args, opts);
  };
  const { version } = await renderCut(dir, source, { runner, fetchSkin: () => assert.fail("must be offline") });
  const render = JSON.parse(readFileSync(join(dir, "versions.json"))).versions.at(-1).render;
  assert.equal(render.palette.theme, "wicked-labs");
  assert.equal(render.palette.font, "Wicked Sans");
  assert.equal(render.burnIn, true);
  assert.equal(render.cardText, true);
  assert.match(readFileSync(file(render.vtt), "utf8"), /Open &lt;the guide&gt; &amp; check/);
  assert.deepEqual(loadCut(dir).chapters, source.chapters);
  assert.equal(readdirSync(file(".")).some((name) => name.startsWith(".labs-")), false);
  const video = file("_v" + version + ".mp4");
  const px = (filter, at) => {
    const input = at === undefined ? ["-i", video] : ["-ss", String(at), "-i", video, "-frames:v", "1"];
    return run([...input, "-vf", filter, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  };
  // Decode every frame. At 30 fps the 0.64 s card ends at frame 19, followed by exactly 60 source frames.
  const colors = px("crop=8:8:360:280,scale=1:1");
  const moving = Array.from({ length: colors.length / 3 }, (_, i) => colors[i * 3 + 1] > 220 && colors[i * 3] < 20);
  assert.equal(moving.length, 97);
  assert.equal(moving.indexOf(true), 19);
  assert.equal(moving.lastIndexOf(true), 78);
  assert.equal(moving.filter(Boolean).length, 60);
  // The right half of the progress line first lights at the second chapter's first frame.
  const bar = px("crop=8:4:1600:1028,scale=1:1");
  const gold = moving.map((on, i) => on && bar[i * 3] > 180);
  assert.equal(gold.indexOf(true), Math.round((0.64 + 0.83) * 30));
  assert.equal(gold.lastIndexOf(true), 78);
  const count = (data, match) => {
    let n = 0;
    for (let i = 0; i < data.length; i += 3) if (match(data[i], data[i + 1], data[i + 2])) n++;
    return n;
  };
  const white = (r, g, b) => Math.min(r, g, b) > 175;
  const yellow = (r, g, b) => r > 190 && g > 170 && b < 90;
  assert.ok(count(px("crop=60:60:160:86", 0.3), yellow) > 35, "Labs mark on the title card");
  assert.ok(count(px("crop=1250:94:160:970", 1.0), white) > 100, "legible lower third");
  assert.ok(count(px("crop=1250:120:160:514", 3.0), white) > 100, "end title");
});
