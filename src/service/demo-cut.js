// Chapter takes and write-once renders of the current edit decision list.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { isColor } from "../core/theme-grammar.js";
import { instrument } from "../core/instrument.js";
import { themeCss } from "../core/theme.js";
import { nextVersionNumber, recordVersion, versionCreated } from "../core/versions.js";
import { atomicWrite, contentHash, loadManifest, saveManifest, readVersionHtml } from "./fsstore.js";
import { highestVersionOnDisk } from "./workspace.js";
import { effectiveTheme, skinFor, NEUTRAL_PALETTE } from "./video-skin.js";
import { findFfmpeg, storyboard, RECORDINGS_DIR } from "./demo.js";
import { LabsError, labsOverlay } from "./video-labs.js";
import { themed, resolveThemeTokens } from "./theme-source.js";

export const CUT_FILE = "demo-cut.json";
// The cut read advertises accepted style values. A particular render can still need local tools.
export const SUPPORTED_PALETTES = Object.freeze(["skin", "custom", "wicked-labs"]);
export class CutError extends Error {
  constructor(error, field, status = 400, extra = {}) {
    super(error);
    this.status = status;
    this.payload = { error, ...(field ? { field } : {}), ...extra };
  }
}
const bad = (field) => { throw new CutError("invalid_body", field); };
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export function closed(value, keys, field) {
  if (!object(value)) bad(field);
  for (const key of Object.keys(value)) if (!keys.includes(key)) bad(`${field}.${key}`);
}
function text(value, field) {
  if (typeof value !== "string" || value.length > 80 || /[\r\n]/.test(value)) bad(field);
}

export function defaultStyle(rawTitle = "Demo") {
  // The style's own text rule (≤ 80 chars, one line), so a GET's style always PUTs back.
  const title = String(rawTitle ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "Demo";
  return {
    theme: {
      titleCard: { on: true, title, subtitle: "", seconds: 2.5 },
      endCard: { on: true, title: "Thanks for watching", subtitle: "", seconds: 2.5 },
      // "skin" follows the Studio skin. "wicked-labs" uses bundled artwork and fonts.
      // "custom" uses the colours below, which begin with the neutral fallback.
      palette: "skin",
      background: NEUTRAL_PALETTE.canvas, foreground: NEUTRAL_PALETTE.ink, accent: NEUTRAL_PALETTE.accent, font: "system-ui",
    },
    captions: { on: true, burnIn: true, position: "bottom", size: 36, maxLines: 2, wrapChars: 42, style: "bar" },
  };
}

/** Optional fields merge into the existing style; unknown keys fail at every depth. */
export function validateStyle(value, title = "Demo", base = defaultStyle(title)) {
  closed(value, ["theme", "captions"], "style");
  // A style stored before a key existed (palette) reads with that key's default.
  const fresh = defaultStyle(title);
  const result = structuredClone({ ...fresh, ...base, theme: { ...fresh.theme, ...base.theme }, captions: { ...fresh.captions, ...base.captions } });
  // Choosing a colour or face is choosing custom colours, unless the body says which palette it means.
  if (value.theme && value.theme.palette === undefined && ["background", "foreground", "accent", "font"].some((k) => value.theme[k] !== undefined)) {
    result.theme.palette = "custom";
  }
  if (value.theme !== undefined) {
    closed(value.theme, Object.keys(result.theme), "style.theme");
    for (const [key, v] of Object.entries(value.theme)) {
      const field = `style.theme.${key}`;
      if (key === "titleCard" || key === "endCard") {
        closed(v, ["on", "title", "subtitle", "seconds"], field);
        for (const [k, x] of Object.entries(v)) {
          if (k === "on" && typeof x !== "boolean") bad(`${field}.${k}`);
          if ((k === "title" || k === "subtitle")) text(x, `${field}.${k}`);
          // A card is a title beat, 0.5 to 10 s: an unbounded one would encode an arbitrarily long video.
          if (k === "seconds" && (!Number.isFinite(x) || x < 0.5 || x > 10)) bad(`${field}.${k}`);
        }
        Object.assign(result.theme[key], v);
      } else {
        if (key === "palette") {
          if (!SUPPORTED_PALETTES.includes(v)) bad(field);
        } else if (key === "font") {
          if (!["Archivo", "Inter", "Roboto", "Source Sans 3", "IBM Plex Sans", "system-ui"].includes(v)) bad(field);
        } else { text(v, field); if (!isColor(v)) bad(field); }
        result.theme[key] = v;
      }
    }
  }
  if (value.captions !== undefined) {
    closed(value.captions, Object.keys(result.captions), "style.captions");
    for (const [key, v] of Object.entries(value.captions)) {
      const field = `style.captions.${key}`;
      if (["on", "burnIn"].includes(key) && typeof v !== "boolean") bad(field);
      if (key === "position" && !["bottom", "top"].includes(v)) bad(field);
      if (key === "style" && !["bar", "outline", "plain"].includes(v)) bad(field);
      const bounds = { size: [18, 72], maxLines: [1, 3], wrapChars: [20, 80] }[key];
      if (bounds && (!Number.isFinite(v) || v < bounds[0] || v > bounds[1]
        || (key !== "size" && !Number.isInteger(v)))) bad(field);
      result.captions[key] = v;
    }
  }
  return result;
}

export function chapterIds(labels) {
  const used = new Set();
  return labels.map((label) => {
    const slug = String(label).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "chapter";
    let id = slug, n = 2;
    while (used.has(id)) id = `${slug}-${n++}`;
    used.add(id);
    return id;
  });
}

/** A document is a cut when its marker exists; the marker is written first on creation and kept for older readers. */
export function isCut(dir) { return existsSync(join(dir, CUT_FILE)); }

/** A cut version is a manifest version with a `render` entry (only renderCut writes it); a legacy recorder storyboard
 *  has kind demo but no render. The newest one is the commit point of the cut's state. */
export function newestCutVersion(manifest) {
  let newest = null;
  for (const v of manifest.versions) if (v.render && (newest === null || v.version > newest.version)) newest = v;
  return newest;
}

/**
 * The current cut: the snapshot of the newest cut version in the manifest, never `demo-cut.json` (an orphan snapshot or
 * marker from a write that died before the manifest is ignored). A legacy head with no snapshot is verified once: when the
 * marker's own `version` is that head it is written as the snapshot, otherwise the history cannot be trusted
 * (409 `cut_unverified`). With no cut version yet the marker answers only when it names a version the manifest holds
 * (a cut written by an older service); a first creation killed before its manifest write is no cut at all (null).
 */
export function currentCut(dir, { write = true } = {}) {
  const path = join(dir, CUT_FILE);
  if (!existsSync(path)) return null;
  const marker = JSON.parse(readFileSync(path, "utf8"));
  const manifest = loadManifest(dir);
  const newest = newestCutVersion(manifest);
  if (!newest) return manifest.versions.some((v) => v.version === marker.version) ? marker : null;
  const snapshot = join(dir, cutSnapshotFile(newest.version));
  if (existsSync(snapshot)) return JSON.parse(readFileSync(snapshot, "utf8"));
  if (marker.version !== newest.version) {
    throw new CutError("cut_unverified", null, 409, { message: "This video's history predates kept cuts; Record it again to edit it." });
  }
  // Only a caller inside the document's queue writes; a read (a GET, an existence check) answers the same cut without it.
  if (write) atomicWrite(snapshot, JSON.stringify(marker, null, 2));
  return marker;
}

/** True when a cut exists or cannot be told apart from one (an unverified legacy history still counts). */
export function cutExists(dir) {
  try { return currentCut(dir, { write: false }) !== null; } catch { return true; }
}

export function loadCut(dir, opts) {
  const cut = currentCut(dir, opts);
  if (!cut) throw new CutError("no_cut", null, 404);
  return cut;
}

/** Where a rendered version's cut is kept (beside its `_v<N>.html`): the decision list that version was made from. */
export function cutSnapshotFile(version) { return `_v${version}.cut.json`; }

/** The cut a rendered version was made from: its snapshot, the head's included. A version that is not a cut render
 *  has none: 404 `no_snapshot`. */
export function loadCutVersion(dir, version, opts) {
  // An unverified head (409 cut_unverified) does not hide an intact earlier snapshot: only the head's fallback needs it.
  let current = null, unverified = null;
  try { current = loadCut(dir, opts); } catch (e) { if (e.payload?.error !== "cut_unverified") throw e; unverified = e; }
  if (!Number.isInteger(version) || version < 0) bad("version");
  const entry = loadManifest(dir).versions.find((v) => v.version === version);
  const path = join(dir, cutSnapshotFile(version));
  // A legacy head not yet backfilled (a read does not write) is its marker, which `currentCut` verified.
  if (entry?.render && !existsSync(path) && current?.version === version) return current;
  // Only the newest cut version falls back to its marker; an older one without a snapshot has none (no_snapshot below).
  if (entry?.render && !existsSync(path) && unverified && newestCutVersion(loadManifest(dir))?.version === version) throw unverified;
  if (!entry?.render || !existsSync(path)) throw new CutError("no_snapshot", "version", 404);
  return JSON.parse(readFileSync(path, "utf8"));
}

/** `expect_head`: the DOCUMENT's head the caller saw, the staleness token of every cut mutation. A page version can
 *  land on the manifest without moving the cut's rev, so a mutation must not land over it unseen. */
export function checkHead(dir, expectHead) {
  if (!Number.isInteger(expectHead)) bad("expect_head");
  const { head } = loadManifest(dir);
  if (head !== expectHead) throw new CutError("head_moved", null, 409, { head });
}

/** The version a `request_id` already produced (the recut's replay key), or null. */
export function findRequest(dir, requestId) {
  return loadManifest(dir).versions.find((v) => v.render && v.request_id === requestId) ?? null;
}
export function readRequestId(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 128) bad("request_id");
  return value;
}

/**
 * Restore: render the cut as it was at version `from` (its chapters, trims, takes and style) as a NEW version whose
 * parent is the head. A restore is a re-cut to an earlier decision list, so it renders like any re-cut (the studio
 * skin is re-read). `rev` is the head cut's, as for a re-cut: a moved cut is 409 `rev_moved`; with `expect_head`, a
 * moved document head is 409 `head_moved {head}`.
 */
export async function restoreCut(dir, body, opts = {}) {
  closed(body, ["rev", "from", "expect_head"], "body");
  const cut = loadCut(dir);
  // The document head first (it says the most), then, for a body in the old form, the rev as ever; one that sends
  // expect_head may leave rev out.
  if (body.expect_head !== undefined) checkHead(dir, body.expect_head);
  if (body.rev !== undefined || body.expect_head === undefined) checkRev(cut, body.rev);
  if (!Number.isInteger(body.from) || body.from < 0 || body.from === cut.version) bad("from");
  const was = loadCutVersion(dir, body.from);
  // A full take of a re-authored spec starts a new takes list (extractTakes); the files stay on disk. Keep both lists.
  const takes = structuredClone(cut.takes ?? {});
  for (const [id, list] of Object.entries(was.takes ?? {})) {
    const into = Object.hasOwn(takes, id) ? takes[id] : (takes[id] = []);
    for (const t of list) if (!into.some((x) => x.file === t.file)) into.push(t);
  }
  was.chapters.forEach((c, i) => {
    if (typeof c.take !== "string" || !/^[A-Za-z0-9._-]+$/.test(c.take) || !existsSync(join(dir, RECORDINGS_DIR, c.take))) {
      throw new CutError("take_missing", `chapters.${i}.take`, 409);
    }
  });
  return renderCut(dir, { ...cut, chapters: was.chapters, style: was.style, sourceStyle: was.sourceStyle,
    url: was.url ?? cut.url, takes }, { ...opts, restoredFrom: body.from });
}
export function checkRev(cut, rev) {
  if (rev !== cut.rev) throw new CutError("rev_moved", null, 409, { rev: cut.rev });
}

const MAX_SAY = 2000;

/** The old recut body `{rev, chapters, style}`: every chapter, in the new order (it never carried narration). */
export function validateRecut(cut, body) {
  closed(body, ["rev", "chapters", "style"], "body");
  checkRev(cut, body.rev);
  if (!Array.isArray(body.chapters) || body.chapters.length !== cut.chapters.length) bad("chapters");
  const seen = new Set();
  const chapters = body.chapters.map((entry, index) => {
    const field = `chapters.${index}`;
    closed(entry, ["id", "title", "take", "inSec", "outSec"], field);
    const current = cut.chapters.find((c) => c.id === entry.id);
    if (!current || seen.has(entry.id)) bad(`${field}.id`);
    seen.add(entry.id);
    // Only words that change are checked: a recorder's long label or multi-line narration elsewhere stays as it is.
    if (entry.title !== undefined && entry.title !== current.title) text(entry.title, `${field}.title`);
    const chapter = { ...current, ...entry };
    const take = Object.hasOwn(cut.takes, chapter.id) ? cut.takes[chapter.id].find((t) => t.file === chapter.take) : undefined;
    if (!take) bad(`${field}.take`);
    if (!Number.isFinite(chapter.inSec) || chapter.inSec < 0) bad(`${field}.inSec`);
    if (!Number.isFinite(chapter.outSec) || chapter.outSec > take.durationSec
      || chapter.outSec - chapter.inSec < 0.5 - Number.EPSILON * 8) bad(`${field}.outSec`);
    return chapter;
  });
  return { ...cut, chapters, style: body.style === undefined ? cut.style : validateStyle(body.style, "Demo", cut.style) };
}

const MAX_OPS = 20;
const OP_FIELDS = {
  "chapter-move": ["op", "chapter", "after"], "chapter-rename": ["op", "chapter", "title"],
  "chapter-trim": ["op", "chapter", "inSec", "outSec"], "chapter-take": ["op", "chapter", "take"],
  "chapter-say": ["op", "chapter", "say"], "chapter-drop": ["op", "chapter"],
};
/** An op's refusal names the op's field and why, so a caller can say which change failed and how. */
const refuse = (field, reason) => { throw new CutError("invalid_body", field, 400, { reason }); };
const takeOf = (cut, chapter) => (Object.hasOwn(cut.takes ?? {}, chapter.id) ? cut.takes[chapter.id].find((t) => t.file === chapter.take) : undefined);
/**
 * Fold the ops in order, each against the chapters the previous one left; a bad op throws and nothing has moved. Each
 * op checks only what it touches (a recorder's long label elsewhere never refuses it). A take is any file in the cut's
 * own takes inventory (.mp4 included) and resets that chapter's trim to the whole take; a trim must stay inside the
 * chapter's take as folded so far. A drop removes the chapter from the cut and keeps its takes (a restore brings it
 * back); the last chapter can't be dropped. Refusals: `reason` is unknown | dropped | self | last_chapter |
 * out_of_take | too_short | format | unsupported (an op name this service doesn't know).
 */
export function foldOps(cut, ops) {
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPS) bad("ops");
  const chapters = cut.chapters.map((c) => ({ ...c }));
  const dropped = new Set();
  const find = (id, field) => {
    if (typeof id !== "string") refuse(field, "format");
    const at = chapters.findIndex((c) => c.id === id);
    if (at < 0) refuse(field, dropped.has(id) ? "dropped" : "unknown");
    return at;
  };
  ops.forEach((op, i) => {
    const field = `ops.${i}`;
    if (!object(op)) refuse(field, "format");
    if (typeof op.op !== "string") refuse(`${field}.op`, "format");
    if (!Object.hasOwn(OP_FIELDS, op.op)) refuse(`${field}.op`, "unsupported");
    for (const key of Object.keys(op)) if (!OP_FIELDS[op.op].includes(key)) refuse(`${field}.${key}`, "format");
    const at = find(op.chapter, `${field}.chapter`);
    const chapter = chapters[at];
    switch (op.op) {
      case "chapter-move": {
        if (op.after !== null) {
          if (op.after === op.chapter) refuse(`${field}.after`, "self");
          find(op.after, `${field}.after`);
        }
        chapters.splice(at, 1);
        chapters.splice(op.after === null ? 0 : chapters.findIndex((c) => c.id === op.after) + 1, 0, chapter);
        break;
      }
      case "chapter-rename":
        if (typeof op.title !== "string" || op.title.length > 80 || /[\r\n]/.test(op.title)) refuse(`${field}.title`, "format");
        chapter.title = op.title;
        break;
      case "chapter-trim": {
        if (!Number.isFinite(op.inSec)) refuse(`${field}.inSec`, "format");
        if (!Number.isFinite(op.outSec)) refuse(`${field}.outSec`, "format");
        const take = takeOf(cut, chapter);
        if (op.inSec < 0) refuse(`${field}.inSec`, "out_of_take");
        if (!take || op.outSec > take.durationSec) refuse(`${field}.outSec`, "out_of_take");
        if (op.outSec - op.inSec < 0.5 - Number.EPSILON * 8) refuse(`${field}.outSec`, "too_short");
        chapter.inSec = op.inSec; chapter.outSec = op.outSec;
        break;
      }
      case "chapter-take": {
        if (typeof op.take !== "string") refuse(`${field}.take`, "format");
        const take = takeOf(cut, { ...chapter, take: op.take });
        if (!take) refuse(`${field}.take`, "unknown");
        chapter.take = take.file; chapter.inSec = 0; chapter.outSec = take.durationSec;
        break;
      }
      case "chapter-drop":
        if (chapters.length === 1) refuse(`${field}.chapter`, "last_chapter");
        chapters.splice(at, 1);
        dropped.add(chapter.id);
        break;
      default:
        if (typeof op.say !== "string" || op.say.length > MAX_SAY || /[\r\n]/.test(op.say)) refuse(`${field}.say`, "format");
        chapter.say = op.say;
    }
  });
  return chapters;
}

/**
 * The recut. The new body `{expect_head, ops[], request_id?}` is folded, validated and rendered once; a known
 * `request_id` replays its version and renders nothing. The old body `{rev, chapters, style}` works as it did (and may
 * add `expect_head`). Runs inside the document's queue.
 */
export async function recutCut(dir, body, opts = {}) {
  if (!object(body) || !Object.hasOwn(body, "ops")) {
    const { expect_head: expectHead, ...old } = object(body) ? body : {};
    const cut = loadCut(dir);
    if (expectHead !== undefined) checkHead(dir, expectHead);
    return renderCut(dir, validateRecut(cut, object(body) ? old : body), opts);
  }
  closed(body, ["expect_head", "ops", "request_id"], "body");
  const requestId = body.request_id === undefined ? undefined : readRequestId(body.request_id);
  if (requestId !== undefined) {
    const known = findRequest(dir, requestId);
    if (known) {
      const path = join(dir, cutSnapshotFile(known.version));
      return { rev: existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).rev : null, version: known.version, parent: known.parent, replayed: true };
    }
  }
  const cut = loadCut(dir);
  checkHead(dir, body.expect_head);
  const chapters = foldOps(cut, body.ops);
  return renderCut(dir, { ...cut, chapters }, { ...opts, ...(requestId === undefined ? {} : { requestId }) });
}

// One runner per binary in production; one probe per runner, including injected fakes.
const binaryRunners = new Map();
const runnerFilters = new WeakMap();
/** One ffmpeg call: asynchronous (an encode never blocks the service), killed after `timeoutMs`. */
export function ffmpegRunner(ffmpegPath) {
  if (binaryRunners.has(ffmpegPath)) return binaryRunners.get(ffmpegPath);
  const runner = (args, { cwd, timeoutMs = 180_000 } = {}) => new Promise((resolve) => {
    let out = "", error = null;
    const child = spawn(ffmpegPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const keep = (chunk) => { out = (out + chunk).slice(-64 * 1024); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => { error = new Error(`ffmpeg timed out after ${timeoutMs} ms`); child.kill("SIGKILL"); }, timeoutMs);
    child.on("error", (e) => { error = e; });
    child.on("close", (status) => { clearTimeout(timer); resolve({ status: error ? null : status, stderr: out, error }); });
  });
  binaryRunners.set(ffmpegPath, runner);
  return runner;
}
export function ffmpegContext(opts = {}) {
  const path = opts.ffmpegPath !== undefined ? opts.ffmpegPath : opts.runner ? "injected" : findFfmpeg();
  if (!path) throw new CutError("ffmpeg_missing", null, 400, { hint: "Install ffmpeg (brew install ffmpeg / apt install ffmpeg), or set WI_FFMPEG." });
  return { path, runner: opts.runner ?? ffmpegRunner(path) };
}
export async function ffmpegCapabilities(opts = {}) {
  let ctx;
  try { ctx = ffmpegContext(opts); }
  catch (e) { if (e.payload?.error === "ffmpeg_missing") return { ok: false, burnIn: false }; throw e; }
  const cache = runnerFilters;
  const key = ctx.runner;
  if (!cache.has(key)) {
    const r = await ctx.runner(["-hide_banner", "-filters"]);
    if (r.status !== 0) throw new CutError("ffmpeg_failed", null, 400, { detail: String(r.stderr).slice(-1000) });
    cache.set(key, /^\s*[TSC.]+\s+ass\s/m.test(String(r.stderr)));
  }
  return { ok: true, burnIn: cache.get(key) };
}
export async function runFfmpeg(runner, args, opts) {
  const r = await runner(args, opts);
  if (r.status !== 0) throw new CutError("ffmpeg_failed", null, 400, { detail: String(r.stderr || r.error || "encoder failed").slice(-1000) });
  return r;
}

export function timeline(cut) {
  let at = cut.style.theme.titleCard.on ? cut.style.theme.titleCard.seconds : 0;
  return cut.chapters.map((chapter) => {
    const start = at;
    at += chapter.outSec - chapter.inSec;
    return { ...chapter, at: start, end: at };
  });
}
function wrap(text, width) {
  const lines = [];
  let line = "";
  for (const word of String(text).trim().split(/\s+/).filter(Boolean)) {
    let rest = word;
    if (line && line.length + 1 + rest.length > width) { lines.push(line); line = ""; }
    while (rest.length > width) { lines.push(rest.slice(0, width)); rest = rest.slice(width); }
    line = line ? `${line} ${rest}` : rest;
  }
  if (line) lines.push(line);
  return lines;
}
export function captionEvents(cut, { captions: withCaptions = true } = {}) {
  const events = [], { theme, captions } = cut.style;
  const card = (c, start) => {
    if (c.on && (c.title || c.subtitle)) events.push({ start, end: start + c.seconds, style: "Card", lines: [c.title, c.subtitle].filter(Boolean) });
  };
  card(theme.titleCard, 0);
  const chapters = timeline(cut);
  if (captions.on && withCaptions) for (const c of chapters) {
    const lines = wrap(c.say || "", captions.wrapChars);
    const count = Math.ceil(lines.length / captions.maxLines);
    for (let i = 0; i < count; i++) events.push({
      start: c.at + (c.end - c.at) * i / count,
      end: c.at + (c.end - c.at) * (i + 1) / count,
      style: "Caption", lines: lines.slice(i * captions.maxLines, (i + 1) * captions.maxLines),
    });
  }
  card(theme.endCard, chapters.at(-1)?.end ?? (theme.titleCard.on ? theme.titleCard.seconds : 0));
  return events;
}
function timestamp(seconds, ass = false) {
  const units = ass ? 100 : 1000;
  const t = Math.round(seconds * units);
  return `${ass ? Math.floor(t / units / 3600) : String(Math.floor(t / units / 3600)).padStart(2, "0")}:${String(Math.floor(t / units / 60) % 60).padStart(2, "0")}:${String(Math.floor(t / units) % 60).padStart(2, "0")}.${String(t % units).padStart(ass ? 2 : 3, "0")}`;
}

/** Resolve the CSS colour grammar to numeric RGBA (ffmpeg/ASS do not parse CSS). */
function rgba(color, vars = {}, seen = []) {
  if (color.startsWith("var(")) {
    const key = color.slice(4, -1);
    const resolved = vars[key]?.trim();
    // An alias chain (var → var → colour) resolves, bounded and cycle-free; a missing variable, a cycle, or a
    // variable that holds a font, a size or a shadow is refused.
    if (!resolved || seen.includes(key) || seen.length >= 8 || !isColor(resolved)) throw new CutError("unresolved_color", key);
    return rgba(resolved, vars, [...seen, key]);
  }
  if (color.startsWith("#")) {
    let hex = color.slice(1);
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
    if (hex.length === 6) hex += "ff";
    return hex.match(/../g).map((n) => parseInt(n, 16));
  }
  const parts = color.slice(color.indexOf("(") + 1, -1).split(",").map((v) => v.trim());
  const alpha = parts[3] === undefined ? 255 : Math.round(Math.min(1, parseFloat(parts[3]) / (parts[3].endsWith("%") ? 100 : 1)) * 255);
  if (/^rgb/i.test(color)) return [...parts.slice(0, 3).map((v) => Math.round(Math.min(255, parseFloat(v) * (v.endsWith("%") ? 2.55 : 1)))), alpha];
  const h = parseFloat(parts[0]) % 360 / 60, s = Math.min(1, parseFloat(parts[1]) / 100), l = Math.min(1, parseFloat(parts[2]) / 100);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h % 2 - 1)), m = l - c / 2;
  const rgb = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [...rgb.map((v) => Math.round((v + m) * 255)), alpha];
}
const hexByte = (n) => n.toString(16).padStart(2, "0").toUpperCase();
function assColor(color, vars) {
  const [r, g, b, a] = rgba(color, vars);
  return `&H${[255 - a, b, g, r].map(hexByte).join("")}`;
}
// Author text is literal: a word joiner after each backslash means libass reads no escape (`\N`, `\n`, `\h`), and
// braces are escaped so no override block opens. Only writeAss's own `\N` joins lines.
const assText = (s) => s.replace(/\\/g, "\\\u2060").replace(/{/g, "\\{").replace(/}/g, "\\}");
/** The burned-in overlay: card text always, chapter captions only when `captions` (the style's burnIn). */
export function writeAss(cut, vars = {}, { captions = true } = {}) {
  const { theme: t, captions: c } = cut.style;
  const fg = assColor(t.foreground, vars), bg = assColor(t.background, vars), accent = assColor(t.accent, vars);
  const border = c.style === "bar" ? 3 : 1, outline = c.style === "plain" ? 0 : c.style === "bar" ? 12 : 2;
  const format = "Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";
  const style = (name, size, alignment, bs, ol) => `Style: ${name},${t.font},${size},${fg},${accent},${bg},${bg},0,0,0,0,100,100,0,0,${bs},${ol},0,${alignment},64,64,48,1`;
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: ${format}\n${style("Caption", c.size, c.position === "top" ? 8 : 2, border, outline)}\n${style("Card", 64, 5, 1, 0)}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
    captionEvents(cut, { captions }).map((e) => `Dialogue: 0,${timestamp(e.start, true)},${timestamp(e.end, true)},${e.style},,0,0,0,,${e.lines.map(assText).join("\\N")}`).join("\n") + "\n";
}
export function writeVtt(cut) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return "WEBVTT\n\n" + captionEvents(cut).map((e, i) => `${i + 1}\n${timestamp(e.start)} --> ${timestamp(e.end)}\n${e.lines.map(esc).join("\n")}\n`).join("\n");
}

// Garden's segments may contain their own partial indexes. FFmpeg would otherwise copy the
// first index it found, dropping the supplied intro and keeping stale offsets after a trim.
function sourceChapters(cut) {
  const rows = [";FFMETADATA1"];
  for (const c of timeline(cut)) {
    const label = c.title.replace(/[\r\n\0]/g, " ").replace(/[=;#\\]/g, (ch) => "\\" + ch);
    rows.push("[CHAPTER]", "TIMEBASE=1/1000", "START=" + Math.round(c.at * 1000),
      "END=" + Math.round(c.end * 1000), "title=" + label);
  }
  return rows.join("\n") + "\n";
}

export function renderArgs(dir, cut, version, burnIn, vars = {}, overlay = null, chapterFile = null) {
  const inputs = [], args = ["-y", "-hide_banner", "-filter_complex_threads", "1"];
  const addCard = (card) => {
    if (!card.on) return;
    const color = rgba(cut.style.theme.background, vars);
    args.push("-f", "lavfi", "-i", `color=c=0x${color.slice(0, 3).map(hexByte).join("")}:s=1920x1080:d=${card.seconds}:r=30`);
    inputs.push(card.seconds);
  };
  addCard(cut.style.theme.titleCard);
  for (const c of cut.chapters) {
    args.push("-ss", String(c.inSec), "-to", String(c.outSec), "-i", join(dir, RECORDINGS_DIR, c.take));
    inputs.push(c.outSec - c.inSec);
  }
  addCard(cut.style.theme.endCard);
  if (!inputs.length) bad("chapters");
  const size = overlay ? "1600:900" : "1920:1080";
  // A native presentation already includes its own framing. Preserve its geometry on imports
  // and trims. Explicit new cards, overlays or burned captions use the normal editing path.
  const composed = cut.sourceStyle === "wicked-labs" && !overlay && !burnIn
    && !cut.style.theme.titleCard.on && !cut.style.theme.endCard.on;
  let clock = 0;
  const filters = inputs.map((seconds, i) => {
    if (composed) return `[${i}:v]setpts=PTS-STARTPTS[v${i}]`;
    const first = Math.round(clock * 30);
    clock += seconds;
    // A 25 fps take may straddle a fractional trim. Snap the video and caption boundaries
    // to the same 30 fps output frame, including a short take's last partial frame.
    const trim = overlay ? `,tpad=stop=2:stop_mode=clone,trim=end_frame=${Math.round(clock * 30) - first}` : "";
    return `[${i}:v]scale=${size}:force_original_aspect_ratio=decrease,pad=${size}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p${trim},setpts=PTS-STARTPTS[v${i}]`;
  });
  filters.push(inputs.map((_, i) => `[v${i}]`).join("") + `concat=n=${inputs.length}:v=1:a=0[stitched]`);
  // ffmpeg runs in the recordings directory, so the ASS file is a plain basename (no path quoting layers).
  if (overlay) {
    // Only generated local filenames enter the concat list. The recording stays visible inside the
    // transparent window at its original aspect ratio. All labels and callouts stay outside it.
    args.push("-f", "concat", "-safe", "1", "-protocol_whitelist", "file", "-i", overlay.file);
    // concat uses a microsecond clock. A fractional tick can put a chapter's first frame
    // just before its matching overlay. Put both streams on the same exact frame clock.
    filters.push(`[stitched]settb=1/150,setpts=N*5,pad=1920:1080:160:${overlay.top}[framed]`);
    filters.push(`[${inputs.length}:v]format=rgba,settb=1/150,setpts=PTS*5/6[layer]`);
    filters.push("[framed][layer]overlay=repeatlast=1:format=yuv420[out]");
  } else {
    filters.push(`[stitched]${burnIn ? `ass=_v${version}.ass` : "null"}[out]`);
  }
  if (chapterFile) args.push("-f", "ffmetadata", "-protocol_whitelist", "file", "-i", chapterFile,
    "-map_chapters", String(inputs.length + (overlay ? 1 : 0)));
  return [...args, "-filter_complex", filters.join(";"), "-map", "[out]", "-an", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(dir, RECORDINGS_DIR, `_v${version}.mp4`)];
}

export async function renderCut(dir, cut, opts = {}) {
  const ctx = ffmpegContext(opts);
  const capabilities = await ffmpegCapabilities({ ...opts, ffmpegPath: ctx.path, runner: ctx.runner });
  // Above the manifest AND any number a pending feedback file reserved on disk (as writeFeedback/forkVersion do).
  const manifest = loadManifest(dir), parent = manifest.head;
  const version = Math.max(nextVersionNumber(manifest), highestVersionOnDisk(dir) + 1);
  const rec = join(dir, RECORDINGS_DIR);
  mkdirSync(rec, { recursive: true });
  const tokens = opts.tokens ?? resolveThemeTokens(opts.theme);
  const vars = { ...Object.fromEntries([...themeCss(tokens).matchAll(/(--wi-[a-z-]+):([^;{}]+);/g)].map((m) => [m[1], m[2]])), ...opts.colorVars };
  // The colours this render uses: the studio skin's by default (fetched now, so a changed skin is followed), the
  // style's own when it chose custom. The stored cut keeps the choice, not the resolved colours.
  const skin = await skinFor(cut.style.theme, opts);
  const labs = cut.style.theme.palette === "wicked-labs";
  const stored = cut;
  cut = { ...cut, style: { ...cut.style, theme: effectiveTheme(cut.style.theme, skin) } };
  const { titleCard, endCard } = cut.style.theme;
  const cardText = [titleCard, endCard].some((c) => c.on && (c.title || c.subtitle));
  // A first creation is classified as a cut before its first output file lands (a process that dies mid-render leaves
  // a marker, never output files on a document that is not yet a cut). A render that fails cleanly takes its marker back.
  const first = newestCutVersion(manifest) === null, hadMarker = isCut(dir);
  const saved = { ...stored, rev: stored.rev + 1, version };
  const body = JSON.stringify(saved, null, 2), published = (step) => opts.onPublish?.(step);
  if (first && !hadMarker) { atomicWrite(join(dir, CUT_FILE), body); published("marker"); }
  let burnIn, html;
  try {
    burnIn = cut.style.captions.burnIn && capabilities.burnIn;
    let overlay;
    if (labs) {
      const captions = captionEvents(cut, { captions: cut.style.captions.burnIn }).filter((event) => event.style === "Caption");
      burnIn = captions.length > 0;
      try {
        overlay = await labsOverlay(rec, cut.style, timeline(cut), captions, opts);
      } catch (error) {
        const hint = error instanceof LabsError ? error.message : "Wicked Labs could not prepare the local overlay. Check available disk space and write access.";
        throw new CutError("video_skin_unavailable", "style.theme.palette", 400, { hint });
      }
    }
    const chapterFile = cut.sourceStyle === "wicked-labs" ? join(rec, `.chapters-${version}.ffmeta`) : null;
    try {
      atomicWrite(join(rec, `_v${version}.ass`), writeAss(cut, vars, { captions: cut.style.captions.burnIn }));
      atomicWrite(join(rec, `_v${version}.vtt`), writeVtt(cut));
      if (chapterFile) atomicWrite(chapterFile, sourceChapters(cut));
      const ass = capabilities.burnIn && (cut.style.captions.burnIn || cardText);
      await runFfmpeg(ctx.runner, renderArgs(dir, cut, version, ass, vars, overlay, chapterFile), { cwd: rec });
    } finally {
      try { if (chapterFile) rmSync(chapterFile, { force: true }); } finally { overlay?.dispose(); }
    }
    await runFfmpeg(ctx.runner, ["-y", "-i", join(rec, `_v${version}.mp4`), "-frames:v", "1", "-q:v", "2", join(rec, `_v${version}-poster.jpg`)], { cwd: rec });
    html = storyboard({ documentId: opts.documentId ?? "doc", title: cut.style.theme.titleCard.title,
      url: opts.url ?? cut.url ?? "", videoFile: null, mp4File: `_v${version}.mp4`, posterFile: `_v${version}-poster.jpg`,
      steps: timeline(cut).map((c) => ({ label: c.title, at: c.at })) });
    atomicWrite(join(dir, `_v${version}.html`), themed(instrument(html).html, opts));
  } catch (e) {
    if (first && !hadMarker) rmSync(join(dir, CUT_FILE), { force: true });
    throw e;
  }
  const landed = recordVersion(manifest, { version, parent, kind: "demo", sha256: contentHash(readVersionHtml(dir, version)) }).manifest;
  if (typeof opts.requestId === "string") landed.versions.at(-1).request_id = opts.requestId;
  landed.versions.at(-1).render = { mp4: `_v${version}.mp4`, vtt: `_v${version}.vtt`, ass: `_v${version}.ass`,
    burnIn: cut.style.captions.burnIn && !labs && !capabilities.burnIn ? "unavailable" : burnIn,
    cardText: cardText && !labs && !capabilities.burnIn ? "unavailable" : cardText,
    palette: { source: skin === null ? "custom" : skin.source, theme: skin?.theme ?? null, background: cut.style.theme.background,
      foreground: cut.style.theme.foreground, accent: cut.style.theme.accent, font: cut.style.theme.font } };
  if (Number.isInteger(opts.restoredFrom)) landed.versions.at(-1).restored_from = opts.restoredFrom;
  // Publication. The manifest write is the commit point: a crash before it leaves the previous commit in force (the
  // next load ignores the orphan snapshot and marker), and a version in the manifest always has its cut. On a first
  // creation the marker went first (above, before any output file), so a document with any cut state is already
  // classified as a cut; on later edits it follows the snapshot, before the manifest; on an old-style cut (a marker and
  // no cut version yet) it follows the manifest, because that marker is still the state until a cut version lands.
  atomicWrite(join(dir, cutSnapshotFile(version)), body);
  published("snapshot");
  if (!first) { atomicWrite(join(dir, CUT_FILE), body); published("marker"); }
  saveManifest(dir, landed);
  published("manifest");
  // An old-style cut (a marker, no cut version yet) is read from its marker until a cut version lands: its new marker
  // goes only after the manifest commits, so a crash in between still reads the old cut, never none.
  // The version is committed by then: a failed marker write is not a failed render (the snapshot is the state).
  if (first && hadMarker) {
    try { atomicWrite(join(dir, CUT_FILE), body); } catch { /* the next render writes it */ }
    published("marker");
  }
  // The bus's own vocabulary (the fork and theme routes announce a version the same way).
  opts.emit?.("wicked.interactive.version.created", versionCreated({ version, parent, kind: "demo" }));
  return { rev: saved.rev, version, parent };
}

/** An unverified history's style, as its marker kept it (a bad one reads as the default). */
function markerStyle(marker, title) {
  if (!marker?.style) return defaultStyle(title);
  // Validated as input over the defaults: a malformed or partial one never reaches the render.
  try { return validateStyle(marker.style, title); } catch { return defaultStyle(title); }
}

/** Extract frame-accurate chapter takes from the SAME caption-free browser run. */
export async function extractTakes(dir, recording, steps, duration, meta, opts = {}) {
  const ctx = ffmpegContext(opts), rec = join(dir, RECORDINGS_DIR);
  // "Record it again" is the remedy for an unverified history: a full take starts a new cut from the steps (its rev
  // keeps counting up from the marker's); one chapter re-taken needs a cut it can trust.
  let existing, unverified = null;
  try { existing = currentCut(dir); } catch (e) {
    if (e.payload?.error !== "cut_unverified" || opts.chapter !== undefined) throw e;
    existing = null;
    unverified = JSON.parse(readFileSync(join(dir, CUT_FILE), "utf8"));
  }
  if (opts.chapter !== undefined && !existing?.chapters.some((c) => c.id === opts.chapter)) bad("chapter");
  const ids = chapterIds(steps.map((s) => s.label));
  // The spec is re-authored when it names a chapter the cut never had, or leaves out one the cut has. A chapter the cut
  // had and lost (dropped, or left out by a restore) keeps its takes in the inventory, so naming it again is no change.
  const known = existing === null ? null : new Set([...existing.chapters.map((c) => c.id), ...Object.keys(existing.takes ?? {})]);
  const changed = known !== null && (ids.some((id) => !known.has(id)) || existing.chapters.some((c) => !ids.includes(c.id)));
  // One chapter re-taken needs the same chapters; a full take of a re-authored spec starts a new cut (its
  // chapters and takes), keeping the style and the rev sequence.
  if (changed && opts.chapter !== undefined) bad("chapters");
  const fresh = existing && !changed ? structuredClone(existing)
    : { rev: existing?.rev ?? (Number.isInteger(unverified?.rev) ? unverified.rev : 0), version: existing?.version ?? null, chapters: [], takes: {},
        style: existing?.style ?? markerStyle(unverified, meta.title || opts.documentId || "Demo") };
  // The recorded app's address, kept for every later re-cut's storyboard link.
  const cut = { ...fresh, url: String(meta.url ?? fresh.url ?? "") };
  // Every take is checked before the first encode, so a bad step leaves no files behind.
  if (!steps.length) bad("chapters");
  steps.forEach((s, index) => {
    if (opts.chapter !== undefined && opts.chapter !== ids[index]) return;
    if ((steps[index + 1]?.at ?? duration) - s.at < 0.5) bad(`chapters.${index}.durationSec`);
  });
  const added = [];
  for (const [index, s] of steps.entries()) {
    const id = ids[index];
    if (opts.chapter !== undefined && opts.chapter !== id) continue;
    const seconds = (steps[index + 1]?.at ?? duration) - s.at;
    let n = 1;
    while (readdirSync(rec).some((f) => f === `_take-${id}-${n}.webm` || f === `_take-${id}-${n}.mp4`)) n++;
    const file = `_take-${id}-${n}.webm`;
    const trim = ["-y", "-ss", String(s.at), "-to", String(s.at + seconds), "-i", join(rec, recording), "-an", "-threads", "2"];
    await runFfmpeg(ctx.runner, [...trim, "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", join(rec, file)], { cwd: rec });
    await runFfmpeg(ctx.runner, [...trim, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(rec, file.replace(/webm$/, "mp4"))], { cwd: rec });
    const take = { file, durationSec: seconds, at: new Date().toISOString() };
    if (!Object.hasOwn(cut.takes, id)) cut.takes[id] = [];
    cut.takes[id].push(take);
    const chapter = cut.chapters.find((c) => c.id === id);
    const fields = { take: file, inSec: 0, outSec: seconds, say: s.say || "" };
    if (chapter) Object.assign(chapter, fields);
    // A chapter the person dropped stays dropped: its new take joins the inventory only (Undo or a restore uses it).
    else if (changed || existing === null) cut.chapters.push({ id, title: s.label, ...fields });
    added.push({ chapter: id, file, durationSec: seconds });
  }
  const result = await renderCut(dir, cut, opts);
  return { ...result, takes: added };
}

// ── Import: a cut from takes recorded elsewhere (a crew demo run's segments) ────────────────────────────────
// The caller stages each chapter's video (PUT /api/demo/import/:chapter, the bytes), then names the chapters
// (POST /api/demo/import): each staged file becomes that chapter's first take, whole, and the cut renders once.
const IMPORT_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_IMPORT_CHAPTERS = 60;

/** Where a chapter's staged video waits for the import (a plain basename under recordings/). */
export function importStagePath(dir, chapter) {
  if (typeof chapter !== "string" || !IMPORT_ID.test(chapter)) bad("chapter");
  return join(dir, RECORDINGS_DIR, `_import-${chapter}.mp4`);
}

/** Stage one chapter's video bytes (atomic: a temp file, then a rename). The HTTP route streams to disk instead
 *  (server.js); this in-memory form is for callers inside the process. */
export function stageImport(dir, chapter, bytes) {
  const target = importStagePath(dir, chapter);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) bad("body");
  if (cutExists(dir)) throw new CutError("cut_exists", null, 409, { rev: currentCut(dir, { write: false })?.rev });
  mkdirSync(join(dir, RECORDINGS_DIR), { recursive: true });
  const tmp = `${target}.part`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, target);
  return { chapter, bytes: bytes.length };
}

/** The chapter's staged video, or (an import killed after its files moved, before its manifest write) its first take. */
function stagedOrTaken(dir, chapter) {
  const staged = importStagePath(dir, chapter);
  return existsSync(staged) ? staged : join(dir, RECORDINGS_DIR, `_take-${chapter}-1.mp4`);
}

/** A file's duration in seconds, from ffmpeg's own header read (`-i` with no output exits non-zero; that is fine).
 *  Only the input's duration line counts (two spaces, `Duration: …, start|bitrate`), never a metadata value that
 *  merely contains the word, and the file must carry a video stream. */
export async function probeDuration(runner, file) {
  const r = await runner(["-hide_banner", "-i", file]);
  const err = String(r.stderr);
  const m = /^ {2}Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?), (?:start|bitrate):/m.exec(err);
  if (!m || !/^ {2}Stream #\d+:\d+.*: Video: /m.test(err)) throw new CutError("not_a_video", null, 400, { detail: err.slice(-300) });
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Build the first cut from the staged chapters and render it. Refused once the document has a cut. */
export async function importCut(dir, body, opts = {}) {
  closed(body, ["title", "url", "chapters", "sourceStyle"], "body");
  if (body.sourceStyle !== undefined && body.sourceStyle !== "wicked-labs") bad("sourceStyle");
  if (cutExists(dir)) throw new CutError("cut_exists", null, 409, { rev: currentCut(dir, { write: false })?.rev });
  const title = body.title ?? "Demo";
  text(title, "title");
  if (body.url !== undefined && (typeof body.url !== "string" || body.url.length > 2000 || /[\r\n]/.test(body.url))) bad("url");
  if (!Array.isArray(body.chapters) || body.chapters.length < 1 || body.chapters.length > MAX_IMPORT_CHAPTERS) bad("chapters");
  const seen = new Set();
  const named = body.chapters.map((c, i) => {
    const field = `chapters.${i}`;
    closed(c, ["id", "title", "say"], field);
    importStagePath(dir, c.id);
    if (seen.has(c.id)) bad(`${field}.id`);
    seen.add(c.id);
    text(c.title, `${field}.title`);
    if (c.say !== undefined && (typeof c.say !== "string" || c.say.length > 2000)) bad(`${field}.say`);
    if (!existsSync(stagedOrTaken(dir, c.id))) throw new CutError("not_staged", `${field}.id`, 409);
    return c;
  });
  const ctx = ffmpegContext(opts);
  // Every chapter is probed BEFORE any file moves, and the staged files come back if the render fails: a refused
  // or failed import can be retried as it is, without uploading again.
  const durations = [];
  for (const [i, c] of named.entries()) {
    const seconds = await probeDuration(ctx.runner, stagedOrTaken(dir, c.id));
    if (!(seconds >= 0.5)) throw new CutError("too_short", `chapters.${i}.id`, 400);
    durations.push(seconds);
  }
  const cut = { rev: 0, version: null, chapters: [], takes: {}, style: defaultStyle(title), url: body.url ?? "" };
  // Only the recorder import identifies composed footage. The intro is a supplied chapter.
  // Preserve the author's words for editing without repeating them over the finished source.
  if (body.sourceStyle === "wicked-labs") {
    cut.sourceStyle = body.sourceStyle;
    cut.style.theme.titleCard.on = false;
    cut.style.theme.endCard.on = false;
    cut.style.captions.on = false;
    cut.style.captions.burnIn = false;
  }
  const moved = [], before = newestCutVersion(loadManifest(dir))?.version ?? null;
  try {
    for (const [i, c] of named.entries()) {
      const file = `_take-${c.id}-1.mp4`;
      // A process killed after the move left the take in place and no staged file: the retry finds it there.
      if (existsSync(importStagePath(dir, c.id))) {
        renameSync(importStagePath(dir, c.id), join(dir, RECORDINGS_DIR, file));
        moved.push([c.id, file]);
      }
      cut.takes[c.id] = [{ file, durationSec: durations[i], at: new Date().toISOString() }];
      cut.chapters.push({ id: c.id, title: c.title, say: (c.say ?? "").replace(/[\r\n]+/g, " "), take: file, inSec: 0, outSec: durations[i] });
    }
    return await renderCut(dir, cut, opts);
  } catch (e) {
    // Only an import that did not commit gives its files back (a cut version in the manifest names these takes).
    if ((newestCutVersion(loadManifest(dir))?.version ?? null) === before) {
      for (const [id, file] of moved) renameSync(join(dir, RECORDINGS_DIR, file), importStagePath(dir, id));
    }
    throw e;
  }
}
