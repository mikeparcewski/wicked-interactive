// An opt-in presentation layer for an Interactive cut. Only the fixed local design goes into
// Chromium. The recording never leaves ffmpeg, and authored text enters the canvas as data.
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RECORDER_ERROR_CODES, RecorderError, doctorRemedy, ensureRecorderBrowser, recorderAutoInstallEnabled, recorderBrowserOverride } from "./recorder-preflight.js";
import { LABS_SKIN } from "./video-skin.js";

/** Only our own local diagnostics are suitable for the API response. */
export class LabsError extends Error {}

function bundledAssets() {
  const uri = (name, type) => "data:" + type + ";base64," + readFileSync(new URL("./wicked-labs/" + name, import.meta.url)).toString("base64");
  return {
    regular: uri("WickedSansA-Regular.woff2", "font/woff2"),
    semibold: uri("WickedSansA-SemiBold.woff2", "font/woff2"),
    backdrop: uri("labs-bg.svg", "image/svg+xml"),
    mark: uri("favicon.svg", "image/svg+xml"),
  };
}

/** Align cards, active chapters and caption changes to the cut, including quiet chapters. */
export function labsFrames(style, chapters, captions) {
  const frames = [];
  const { titleCard, endCard } = style.theme;
  const count = chapters.length;
  if (titleCard.on) frames.push({ card: "title", title: titleCard.title, subtitle: titleCard.subtitle, count, seconds: titleCard.seconds });
  let line = 0;
  for (const [i, c] of chapters.entries()) {
    const label = { title: c.title, index: i + 1, count,
      soft: Boolean(c.say?.trim() && style.captions.on && !style.captions.burnIn) };
    const first = line;
    while (line < captions.length && captions[line].start < c.end) {
      const cue = captions[line++];
      frames.push({ ...label, lines: cue.lines, seconds: cue.end - cue.start });
    }
    if (line === first) frames.push({ ...label, lines: [], seconds: c.end - c.at });
  }
  if (endCard.on) frames.push({ card: "end", title: endCard.title, subtitle: endCard.subtitle, count, seconds: endCard.seconds });
  return frames;
}

// This function executes in a new offline page. There is no page-supplied code or HTML.
async function prepare({ assets, palette: p, captions: settings }) {
  const face = async (url, weight) => {
    const font = new FontFace(p.font, 'url("' + url + '")', { weight });
    document.fonts.add(await font.load());
  };
  const image = async (src, color) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const out = document.createElement("canvas");
    out.width = img.width; out.height = img.height;
    const layer = out.getContext("2d");
    layer.drawImage(img, 0, 0, out.width, out.height);
    layer.globalCompositeOperation = "source-in";
    layer.fillStyle = color;
    layer.fillRect(0, 0, out.width, out.height);
    return out;
  };
  const [mark, backdrop] = await Promise.all([
    image(assets.mark, p.accent), image(assets.backdrop, p.ink), face(assets.regular, "400"), face(assets.semibold, "600"),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 1920; canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  const font = (size, weight) => { ctx.font = weight + " " + size + 'px "' + p.font + '", sans-serif'; };
  const box = (color, x, y, w, h) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const text = (value, x, baseline, size, color, weight = 600) => {
    font(size, weight); ctx.fillStyle = color; ctx.fillText(value, x, baseline);
  };
  const logo = (x, center, size) => {
    ctx.drawImage(mark, x, center - size / 2, size, size);
    text("Wicked Labs", x + size + 14, center + size * 0.25, size * 0.68, p.ink);
  };
  const rule = (x, y, length) => {
    box(p.line, x, y, length, 2);
    box(p.accent, x, y, 96, 3);
  };
  const words = (value, width) => {
    const rows = [];
    let row = "";
    for (const word of value.trim().split(/\s+/)) {
      if (row && ctx.measureText(row + " " + word).width > width && ctx.measureText(word).width <= width) {
        rows.push(row); row = "";
      }
      if (row) row += " ";
      for (const char of word) {
        if (ctx.measureText(row + char).width > width) { rows.push(row); row = ""; }
        row += char;
      }
    }
    if (row) rows.push(row);
    return rows;
  };
  // Fit the entire field. Never cut user text off at the boundary of a card or the video.
  const paragraph = (value, width, maxHeight, maxSize, weight) => {
    for (let size = maxSize; size >= 16; size -= 1) {
      font(size, weight);
      const rows = typeof value === "string" ? words(value, width) : value;
      const spacing = Math.ceil(size * 1.15);
      if (rows.length * spacing <= maxHeight && rows.every((s) => ctx.measureText(s).width <= width)) {
        return { height: rows.length * spacing, draw: (x, y, ink) => {
          for (const [i, row] of rows.entries()) text(row, x, y + i * spacing + size * 0.9, size, ink, weight);
        } };
      }
    }
    throw new Error("Text does not fit");
  };
  const card = (item) => {
    ctx.globalAlpha = 0.2;
    ctx.drawImage(backdrop, 0, 0, 1920, 1080); ctx.globalAlpha = 1;
    const veil = ctx.createLinearGradient(0, 0, 1920, 0);
    veil.addColorStop(0, p.canvas + "c0");
    veil.addColorStop(0.38, p.canvas + "e6");
    veil.addColorStop(1, p.canvas + "18");
    box(veil, 0, 0, 1920, 1080);
    logo(160, 118, 46);
    rule(160, 171, 1600);
    const title = paragraph(item.title, 1310, 355, 84, 600);
    const detail = paragraph(item.subtitle, 1120, 155, 31, 400);
    const y = 579 - (title.height + detail.height + (detail.height ? 34 : 0)) / 2;
    title.draw(160, y, p.ink);
    detail.draw(160, y + title.height + 34, p.ink2);
    const foot = item.card === "end" ? "End of tour" : item.count + (item.count === 1 ? " chapter" : " chapters");
    text(foot, 160, 959, 27, p.accent);
  };
  const number = (n) => String(n).padStart(2, "0");
  const chapter = (item) => {
    const top = settings.position === "top";
    const y = top ? 0 : 920;
    if (settings.style === "bar") box(p.surface, 0, y, 1920, 160);
    rule(160, top ? 157 : 920, 1600);
    box(p.line, 1460, y + 28, 2, 104);
    logo(1510, y + 54, 38);
    const track = 124;
    box(p.line, 1510, y + 108, track, 4);
    box(p.accent, 1510, y + 108, track * item.index / item.count, 4);
    text(number(item.index) + " / " + number(item.count), 1650, y + 117, 21, p.ink2);
    const label = "Chapter " + number(item.index);
    const hasCaption = item.lines.length > 0;
    const heading = (hasCaption || item.soft) && item.title ? label + "   /   " + item.title : label;
    const header = paragraph(heading, 1250, 42, 20, 600);
    header.draw(160, y + (header.height > 32 ? 9 : 19), p.accent);
    const main = paragraph(hasCaption ? item.lines : item.soft ? [] : item.title, 1250, 92, hasCaption ? settings.size : 36, hasCaption ? 400 : 600);
    if (hasCaption && settings.style === "outline") { ctx.shadowColor = "#000"; ctx.shadowBlur = 4; }
    main.draw(160, y + 53 + (92 - main.height) / 2, p.ink);
    ctx.shadowBlur = 0;
    ctx.clearRect(160, top ? 160 : 20, 1600, 900);
  };
  globalThis.paintLabs = (item) => {
    box(p.canvas, 0, 0, 1920, 1080);
    if (item.card) card(item); else chapter(item);
    return canvas.toDataURL("image/png").split(",")[1];
  };
}

// --- Browser runtime preflight (W16 v3) ---
// Labs launches the recorder's Chromium inside the bridge. The bridge's PLAYWRIGHT_BROWSERS_PATH is a private
// directory that only Interactive's own recorder and theme grab fill; the host demo recorder installs into the
// daemon's (default) Playwright cache. So before launching, Labs runs the recorder's own preflight, once per
// directory at a time, within a short deadline, and any failure names the directory and the one-command fix.

/** Default wait for the preflight inside one request; WI_LABS_PREFLIGHT_DEADLINE_MS or opts.preflightDeadlineMs override it. */
export const LABS_PREFLIGHT_DEADLINE_MS = 20_000;
const MAX_HINT = 700;
const DEFAULT_CACHE = "the default Playwright cache";

/** Directory -> pending preflight promise (this Node process only). Removed on settle, success or failure. */
const inflight = new Map();
/** Tests: forget every in-flight preflight. */
export function resetLabsPreflight() { inflight.clear(); }

const clip = (text, max) => { const t = String(text ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1) + "…" : t; };

/** An error whose message is already the person-facing hint. */
class BrowserNotReady extends Error {}

/** Why an explicit WI_RECORDER_CHROME cannot launch, or null when it is a usable executable (existence checks only). */
function overrideProblem(exe, { stat = statSync, access = accessSync } = {}) {
  const shown = clip(exe, 200);
  const fix = "Point it at an installed Chromium-family browser's executable, or unset it to use the bundled browser.";
  let st;
  try { st = stat(exe); } catch { return `WI_RECORDER_CHROME names ${shown}, which was not found. ${fix}`; }
  if (!st.isFile()) return `WI_RECORDER_CHROME names ${shown}, which is not a file. ${fix}`;
  try { access(exe, constants.X_OK); } catch { return `WI_RECORDER_CHROME names ${shown}, which is not executable. ${fix}`; }
  return null;
}

/** The bounded, actionable hint for a failed preflight (never a raw stack). */
function preflightHint(e, env) {
  const set = String(env.PLAYWRIGHT_BROWSERS_PATH ?? "").trim();
  const where = clip(e?.browsers_path || set || DEFAULT_CACHE, 200);
  const fix = e?.remedy || doctorRemedy(env);
  const head = "Wicked Labs needs the recorder's Chromium. ";
  let text;
  if (e instanceof RecorderError && e.code === RECORDER_ERROR_CODES.BROWSER_INSTALL_FAILED) {
    text = `${head}Installing it under ${where} failed (${clip(e.cause || e.message, 250)}). Check the network, then run: ${fix}`;
  } else if (e instanceof RecorderError && e.code === RECORDER_ERROR_CODES.BROWSER_MISSING && /could not be verified/.test(e.message)) {
    text = `${head}${clip(e.message, 300)} (searched ${where}).`;
  } else if (e instanceof RecorderError && e.code === RECORDER_ERROR_CODES.BROWSER_MISSING) {
    const off = recorderAutoInstallEnabled(env) ? "" : " Automatic install is off (WI_RECORDER_AUTO_INSTALL=0).";
    // The split exists only when the bridge has its own directory; the host demo recorder never fills it.
    const split = set ? " The host demo recorder installs into the default Playwright cache, not this directory; a bare `wicked-interactive doctor --install` from a shell does too." : "";
    text = `${head}It is not installed under ${where}.${off} Run: ${fix}${split}`;
  } else {
    text = `${head}${clip(e?.message, 300)} (searched ${where}). Run: ${fix}`;
  }
  return clip(text, MAX_HINT);
}

/**
 * Make sure the recorder's browser is present before Labs launches it. An explicit WI_RECORDER_CHROME is validated and
 * never preflighted (no Playwright download of any kind). Otherwise callers for the same browsers directory share one
 * pending preflight; a slow install past the deadline answers "still installing" and keeps running for the next call.
 */
async function ensureLabsBrowser(opts, env) {
  const exe = String(env.WI_RECORDER_CHROME ?? "").trim();
  if (exe) {
    const problem = overrideProblem(exe, opts.fsCheck);
    if (problem) throw new BrowserNotReady(clip(problem, MAX_HINT));
    return;
  }
  const key = String(env.PLAYWRIGHT_BROWSERS_PATH ?? "").trim() || "\0default";
  let pending = inflight.get(key);
  if (!pending) {
    pending = Promise.resolve().then(() => (opts.ensureBrowser ?? ensureRecorderBrowser)({ headless: true, env }));
    inflight.set(key, pending);
    const done = () => { if (inflight.get(key) === pending) inflight.delete(key); };
    pending.then(done, done);
  }
  const ms = Number(opts.preflightDeadlineMs ?? env.WI_LABS_PREFLIGHT_DEADLINE_MS);
  const deadline = Number.isFinite(ms) && ms > 0 ? ms : LABS_PREFLIGHT_DEADLINE_MS;
  const setTimer = opts.setTimer ?? setTimeout, clearTimer = opts.clearTimer ?? clearTimeout;
  let timer;
  const late = new Promise((resolve) => { timer = setTimer(() => resolve(LATE), deadline); });
  try {
    const won = await Promise.race([pending, late]);
    if (won === LATE) {
      const set = String(env.PLAYWRIGHT_BROWSERS_PATH ?? "").trim();
      throw new BrowserNotReady(clip(`Wicked Labs needs the recorder's Chromium, which is still installing under ${set || DEFAULT_CACHE}. Try again shortly; the install keeps running.`, MAX_HINT));
    }
  } catch (e) {
    throw e instanceof BrowserNotReady ? e : new BrowserNotReady(preflightHint(e, env), { cause: e });
  } finally { clearTimer(timer); }
}
const LATE = Symbol("late");

/** One PNG per changed overlay. ffmpeg holds each over the moving source until the next cue. */
export async function labsOverlay(rec, style, chapters, captions, opts = {}) {
  const frames = labsFrames(style, chapters, captions);
  const folder = mkdtempSync(join(rec, ".labs-"));
  const dispose = () => rmSync(folder, { recursive: true, force: true });
  let browser;
  let reason = "Wicked Labs needs the recorder’s Chromium. Check the browser installation or WI_RECORDER_CHROME and try again.";
  try {
    const { chromium } = await (opts.importPlaywright ?? (() => import("playwright")))();
    const env = opts.env ?? process.env;
    try {
      await ensureLabsBrowser(opts, env);
    } catch (e) {
      if (e instanceof BrowserNotReady) reason = e.message;
      throw e;
    }
    browser = await chromium.launch({ headless: true, ...recorderBrowserOverride(env), timeout: 30_000 });
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:">`);
    reason = "Wicked Labs could not load its bundled artwork and fonts. Check the Interactive installation.";
    await page.evaluate(prepare, { assets: bundledAssets(), palette: LABS_SKIN.palette, captions: style.captions });
    const manifest = ["ffconcat version 1.0"];
    const deadline = Date.now() + 120_000;
    let clock = 0;
    for (const [i, frame] of frames.entries()) {
      reason = "Wicked Labs could not fit the complete text. Shorten the card or chapter text, or reduce the caption wrap length.";
      if (Date.now() > deadline) { reason = "Wicked Labs took too long to prepare. Try fewer captions per chapter."; throw new Error(); }
      // PNG's concat input clock ticks at 25 Hz. Use one input tick per output frame, then
      // retime to 30 Hz in renderArgs. Rounding cumulative boundaries prevents drift.
      const first = Math.round(clock * 30);
      clock += frame.seconds;
      const length = Math.round(clock * 30) - first;
      if (length < 1) {
        reason = "A caption is shorter than one frame. Shorten the text or extend the chapter.";
        throw new Error();
      }
      const encoded = await page.evaluate((item) => globalThis.paintLabs(item), frame);
      reason = "Wicked Labs could not save the local overlays. Check available disk space and write access.";
      writeFileSync(join(folder, i + ".png"), Buffer.from(encoded, "base64"));
      manifest.push("file " + i + ".png", "duration " + (length / 25).toFixed(6));
    }
    const file = join(folder, "layer.ffconcat");
    writeFileSync(file, manifest.join("\n") + "\n");
    reason = "Wicked Labs could not finish the overlay. Check the recorder browser and try again.";
    await browser.close();
    return { file, top: style.captions.position === "top" ? 160 : 20, dispose };
  } catch (cause) {
    try { await browser?.close(); } finally { dispose(); }
    throw new LabsError(reason, { cause });
  }
}
