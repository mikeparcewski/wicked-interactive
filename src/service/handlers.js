// handlers.js — materialize command events into workspace state (ADR-0019).
//
// The command loop (createMultiServer) routes each inbound command event to one of these,
// serialized on the target doc's FIFO (ADR-0007). Handlers are the ONLY place the service
// mutates a workspace in response to the bus; they call the deterministic core functions
// (workspace/structural/generation/demo) and then emit the resulting fact(s) via `ctx.emit`.
//
// `ctx.emit(type, payload)` is bound to the service producer + this doc's document_id by the
// caller, so handlers never have to thread identity. Handlers return a small summary (useful
// in tests); side effects are the version files + the emitted facts.
//
// State plane unchanged: every version still lands write-once through instrument + theme +
// the INV-2 gate exactly as before. Only the trigger (an event, not a watched file) is new.

import { createHash } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";
import * as cheerio from "cheerio";
import { instrument } from "../core/instrument.js";
import { writeFeedback, applyFeedbackItems, loadManifest, readVersionHtml } from "./workspace.js";
import { getVersion, versionCreated, readRunId, readExpectHead, readIfMoved, readHtmlSha256 } from "../core/versions.js";
import { applyDeckOp, DECK_OPS, isDeckManifest, isSafeSlideId } from "../core/deck.js";
import { applyStructuralResults, REQUESTS_DIR } from "./structural.js";
import { applyGeneratedHtml } from "./generation.js";
import { recordDemo } from "./demo.js";
import { ensureRecorderBrowser, classifyRecorderError, recorderErrorPayload, stripAnsi, RecorderError } from "./recorder-preflight.js";
import { grabUrlToPdf } from "./theme-grab.js";
import { resolveLearnedTheme } from "./theme-source.js";
import { isCut } from "./demo-cut.js";

/** Append a line to the doc's conversation transcript (ADR-0014). Best-effort. */
export function appendConversation(dir, entry) {
  try {
    appendFileSync(resolve(dir, "conversation.jsonl"),
      JSON.stringify({ ...entry, ts: entry.ts || new Date().toISOString() }) + "\n");
  } catch { /* best-effort */ }
}

// Theme opts for a version-creation. An explicit ctx.themeOpts wins (incl. theme:false). Otherwise,
// if this doc has LEARNED a theme from a URL (<doc>/theme/learned.theme.json), re-theme with it so
// the learned brand sticks across every draft/edit/feedback version (ADR-0020) — no need to thread
// tokens through each event payload. Falls back to the named/default theme when no learned theme.
function themeOpts(ctx, dir) {
  const base = ctx.themeOpts || {};
  if (base.tokens || base.theme === false) return base;
  const learned = resolveLearnedTheme(dir, {
    // A learned file outside the token grammar is ignored, never applied (EP-I2) — and said so.
    onInvalid: (reason) => ctx.emit?.("wicked.interactive.status.posted", {
      state: "error", message: `The learned theme was not applied: a value is outside the theme grammar (${reason}).`,
    }),
  });
  return learned ? { ...base, tokens: learned } : base;
}

/**
 * UI feedback batch → apply deterministic edits now, hand the structural remainder to the
 * agent via the emitted `wicked.interactive.feedback.processed` (with fragments inline — no request file).
 */
export async function materializeFeedback(dir, payload, ctx) {
  const { items, author } = payload;
  if (isCut(dir)) return refuseCut(ctx, "feedback");
  // Optional `expect_head` (I-D1, C5): the head the batch was made against. A head that moved is
  // refused with nothing written, said on the doc thread as a typed error.
  if (Number.isInteger(payload.expect_head)) {
    const { head } = loadManifest(dir);
    if (head !== payload.expect_head) {
      ctx.emit("wicked.interactive.status.posted", {
        state: "error", code: "head_moved", retryable: false, head,
        message: `The document changed (version ${head}) before this edit arrived; nothing was changed.`,
      });
      return { headMoved: true, head };
    }
  }
  const { version, parent } = writeFeedback(dir, { items, author });
  const result = await applyFeedbackItems(dir, { version, parent, items }, themeOpts(ctx, dir));
  // version.created announces a version that EXISTS. An unchanged batch (structural-only, or
  // deterministic edits that were all no-ops) lands nothing (F-RECON-005) — so nothing is
  // announced, and no skin can say "v3 landed" for a document that did not change.
  if (!result.idempotent && result.landed) {
    ctx.emit("wicked.interactive.version.created", versionCreated({
      version, parent, kind: "deterministic", htmlFile: result.html_file,
    }));
  }
  ctx.emit("wicked.interactive.feedback.processed", {
    // `version` stays the batch's reserved number — the handoff id the agent/crew edit is keyed on
    // (edit.completed {version}) — whether or not a partial landed under it.
    version, applied: result.applied, rejected: result.rejected, stale: result.stale,
    awaiting_structural: result.structural_items.length,
    structural_items: result.structural_items,
    // Additive (F-RECON-005): did this batch land a version, and what is the current base?
    landed: result.landed !== false,
    unchanged: result.unchanged === true,
    base_version: result.base_version ?? parent,
    ...(result.feedback_file ? { feedback_file: result.feedback_file } : {}),
  });
  return { version, ...result };
}

/**
 * Why a deck op cannot be applied as given, or null (I-D1). Checks the SHAPE only; the slides it
 * names are checked against the version itself when it is applied (regenerate → deck.js).
 */
export function deckOpProblem(op) {
  if (typeof op !== "object" || op === null || Array.isArray(op)) return "op must be an object";
  if (!DECK_OPS.includes(op.type)) return `op.type must be one of ${DECK_OPS.join(", ")}`;
  if (!isSafeSlideId(op.slide)) return "op.slide must be a slide id";
  if (op.type === "slide-insert" || op.type === "slide-move") {
    if (op.after !== null && op.after !== "" && !isSafeSlideId(op.after)) return "op.after must be a slide id, or null for first";
  }
  if (op.type === "notes-set") {
    // Omit text on a full-field write. A server without this contract will reject it.
    if (op.all_notes_text !== undefined && op.text !== undefined) return "send either text or all_notes_text";
    const value = op.all_notes_text === undefined ? op.text : op.all_notes_text;
    if (typeof value !== "string") return "op.text must be text";
    if (value.length > 20000) return "op.text is too long (20000 characters at most)";
  }
  return null;
}

/**
 * One deck op → exactly one version (I-D1; `POST /d/:doc/api/deck`). The caller names the head it
 * edits (`expect_head`); a head that moved is refused (`{ headMoved, head }`, the C5 shape), and so is
 * a document that is not a deck. The op lands through the feedback pipeline (a `_v{n}.md` and a
 * deterministic `_v{n}.html`), so its lineage, the INV-2 gate and the no-phantom-version rule are the
 * feedback batch's own. An op that changes nothing (a move to where the slide already is) lands no
 * version (`unchanged`); one the version cannot take (an unknown slide) is `refused` with its reason.
 */
export async function materializeDeckOp(dir, { expect_head: expectHead, op, author }, ctx) {
  if (isCut(dir)) return { cutDocument: true };
  const manifest = loadManifest(dir);
  if (!isDeckManifest(manifest)) return { notDeck: true };
  if (manifest.head !== expectHead) return { headMoved: true, head: manifest.head };
  const item = {
    selector: op.slide,
    type: op.type,
    ...(op.type === "slide-insert" || op.type === "slide-move" ? { after: op.after ?? "" } : {}),
    ...(op.type === "notes-set" ? { value: op.text } : {}),
  };
  if (op.type === "notes-set") {
    if (deckOpProblem(op)) return { refused: "invalid-notes", head: manifest.head };
    if (op.all_notes_text !== undefined) {
      item.value = op.all_notes_text;
      item.notes_scope = "all";
    }
    // The same instrumented base and operation as regeneration. Check before reserving a file.
    const base = instrument(readVersionHtml(dir, manifest.head), { slideIds: true });
    const check = applyDeckOp(cheerio.load(base.html, null, false), item);
    if (!check.ok) return { refused: check.reason, head: manifest.head };
  }
  const items = [item];
  const { version, parent } = writeFeedback(dir, { items, author: author ?? "studio" });
  const result = await applyFeedbackItems(dir, { version, parent, items }, themeOpts(ctx, dir));
  if (result.rejected.length > 0) return { refused: result.rejected[0].reason, head: manifest.head };
  if (!result.landed) return { unchanged: true, head: manifest.head };
  ctx.emit("wicked.interactive.version.created", versionCreated({ version, parent, kind: "deterministic", htmlFile: result.html_file }));
  return { version, parent };
}

/**
 * A landing command whose new field is malformed lands nothing (DES-CHAT-ARTIFACTS-001 §6.2): a
 * dropped `run_id` would record a run's version as a hand edit, and an unreadable `expect_head`
 * would land over a hand edit. Said on the doc thread as a typed error; the command resolves, so
 * the bus does not retry a deterministic refusal. The announce is awaited: if it can't be published
 * the command fails and is retried, and the retry refuses (and announces) again.
 */
async function refuseLanding(ctx, type, problem, code = "invalid_landing", runId = null) {
  await ctx.emit("wicked.interactive.status.posted", {
    state: "error", code, retryable: false,
    message: `The ${type} was not landed: ${problem}. Nothing was changed.`,
    ...(runId !== null ? { run_id: runId } : {}),
  });
  return { refused: problem };
}

/** A demo cut changes only through the cut module (its recut route): no other writer lands a page version on it. */
const refuseCut = (ctx, type) => refuseLanding(ctx, type, "this document is a demo cut", "cut_document");

/**
 * Where a job's result belongs, decided on the doc FIFO, so a version queued ahead of it is seen:
 *   { land: true }     the head is still the one the job was made against, or the sender names none
 *   { replayed: v }    this run's result is already in the list (the bus sent the command again)
 *   { beside: head }   the head moved and the sender asked for a side version
 *   { conflict: head } the head moved
 * `isResult` tells an entry this very result made, by what the command says and never by what lies on disk now.
 */
function placeOf(dir, { runId, expectHead, aside, isResult }) {
  if (expectHead === null) return { land: true };
  const manifest = loadManifest(dir);
  const mine = runId === null ? undefined : manifest.versions.find((v) => v.run_id === runId && isResult(v));
  if (mine) return { replayed: mine };
  if (manifest.head === expectHead) return { land: true };
  if (!aside) return { conflict: manifest.head };
  if (getVersion(manifest, expectHead) === null) return { problem: `version ${expectHead} is not in this document` };
  return { beside: manifest.head };
}

/** Says on the doc thread that a result was saved beside the head. Never version.created: that one means "this is current now". */
async function announceBeside(ctx, type, entry, madeFrom) {
  await ctx.emit("wicked.interactive.status.posted", {
    state: "complete", code: "saved_beside", version: entry.version, beside: entry.beside, parent: entry.parent, run_id: entry.run_id,
    message: `Your document changed while this job ran, so its result was not put over the current version ${entry.beside}. `
      + `It is saved beside it as version ${entry.version}, made from version ${madeFrom}. Open Versions to look at it or make it the working version.`
      + (type === "edit" ? ` Version ${entry.version} is the older page with this edit; the newer change is not in it.` : ""),
  });
  return { version: entry.version, parent: entry.parent, beside: entry.beside };
}

/** The outcomes that write nothing. All awaited: one that can't be published fails the command for the bus to retry. */
async function settleUnlanded(ctx, type, place, { runId, expectHead }) {
  if (place.replayed && Number.isInteger(place.replayed.beside)) {
    return { ...(await announceBeside(ctx, type, place.replayed, place.replayed.parent)), replayed: true };
  }
  if (place.replayed) {
    const { version, parent, kind } = place.replayed;
    await ctx.emit("wicked.interactive.version.created", versionCreated({ version, parent, kind, runId }));
    return { version, parent, replayed: true };
  }
  if (place.problem) return refuseLanding(ctx, type, place.problem, "invalid_landing", runId);
  await ctx.emit("wicked.interactive.draft.conflict", { run_id: runId, expect_head: expectHead, actual_head: place.conflict });
  return { conflict: true, expect_head: expectHead, actual_head: place.conflict };
}

/**
 * Agent structural results → follow-on version (INV-2 gate). An optional `run_id` (the run that
 * made the edit) is recorded on the version and announced on version.created.
 *
 * `expect_head` / `if_moved` (optional): the rule of a draft (materializeDraft). `version` stays the
 * base the edit was made on, so a side version is that page with the edit. Without them, an edit
 * lands as before.
 */
export async function materializeEdit(dir, payload, ctx) {
  const { version, results } = payload;
  if (isCut(dir)) return refuseCut(ctx, "edit");
  const run = readRunId(payload.run_id);
  if (run.problem) return refuseLanding(ctx, "edit", run.problem);
  const { runId } = run;
  const expect = readExpectHead(payload.expect_head);
  if (expect.problem) return refuseLanding(ctx, "edit", expect.problem, "invalid_landing", runId);
  const { expectHead } = expect;
  const moved = readIfMoved(payload.if_moved, { expectHead, runId });
  if (moved.problem) return refuseLanding(ctx, "edit", moved.problem, "invalid_landing", runId);
  // An edit is known by its order: made on version `version`, or answering `_v{version}.md` where the order alone held
  // that number. (Once it landed under it, `_v{version}.html` is the edit itself and no longer its base.)
  const isResult = (v) => v.kind === "structural" && (v.parent === version || v.feedback_file === `_v${version}.md`);
  const place = placeOf(dir, { runId, expectHead, aside: moved.aside, isResult });
  const beside = place.beside !== undefined;
  if (!place.land && !beside) return settleUnlanded(ctx, "edit", place, { runId, expectHead });
  const out = await applyStructuralResults(dir, { version, results, runId, checked: expectHead !== null, beside }, themeOpts(ctx, dir));
  if (out.version === null) return refuseLanding(ctx, "edit", "none of its changes fits the page it was made from", "edit_not_applied", runId);
  if (beside) return { ...out, ...(await announceBeside(ctx, "edit", getVersion(loadManifest(dir), out.version), out.parent)) };
  ctx.emit("wicked.interactive.version.created", versionCreated({
    version: out.version, parent: out.parent, kind: "structural", runId,
  }));
  return out;
}

/**
 * Agent first draft → land it as a new version. html inline, or html_path on disk (ADR-0019 D5).
 *
 * Landing contract (DES-CHAT-ARTIFACTS-001 §6.2, slice I1), both fields optional:
 *   • `run_id` — the run that made the draft, recorded on the version and on version.created.
 *   • `expect_head` — the head the run worked from. The draft lands only on that head, the rule
 *     `POST /api/fork` already follows. Checked on the doc FIFO, so a version queued ahead of this
 *     command is seen. A moved head lands nothing and emits exactly one
 *     `draft.conflict {run_id, expect_head, actual_head}`: a hand edit made while the run worked
 *     is never overwritten. A redelivered draft whose run already landed on that head is the
 *     landing it made, not a conflict: its version.created is announced again.
 *   The conflict and the re-announce are the command's only outcome, so both are awaited: one that
 *   can't be published fails the command for the bus to retry, and the retry decides the same way.
 *   • `if_moved: "aside"` — on a moved head, save the result instead as a SIDE version: a normal entry whose parent is
 *     `expect_head`, while the head stays. No version.created; one `status.posted {code: "saved_beside"}` names both
 *     versions. Sent again, the same run makes no second version.
 * Without them, a draft lands exactly as before I1 (on the current head, `run_id: null`).
 *
 * `html_sha256` (optional): the SHA-256 of the bytes the sender checked. The file at `html_path` is
 * read once, and those same bytes are compared and landed. Other bytes land nothing: one typed error
 * (`code: "draft_bytes_changed"`) that names the run. Without it, a draft lands as before.
 */
export async function materializeDraft(dir, payload, ctx) {
  if (isCut(dir)) return refuseCut(ctx, "draft");
  const run = readRunId(payload.run_id);
  if (run.problem) return refuseLanding(ctx, "draft", run.problem);
  const expect = readExpectHead(payload.expect_head);
  if (expect.problem) return refuseLanding(ctx, "draft", expect.problem);
  const digest = readHtmlSha256(payload.html_sha256);
  if (digest.problem) return refuseLanding(ctx, "draft", digest.problem, "invalid_landing", run.runId);
  const { runId } = run;
  const { expectHead } = expect;
  const moved = readIfMoved(payload.if_moved, { expectHead, runId });
  if (moved.problem) return refuseLanding(ctx, "draft", moved.problem, "invalid_landing", runId);
  const place = placeOf(dir, { runId, expectHead, aside: moved.aside, isResult: (v) => v.kind === "generated" && v.parent === expectHead });
  const beside = place.beside !== undefined;
  if (!place.land && !beside) return settleUnlanded(ctx, "draft", place, { runId, expectHead });
  let html = payload.html;
  let bytes = null;
  if ((html == null || html === "") && payload.html_path) {
    bytes = readFileSync(resolve(payload.html_path));
    html = bytes.toString("utf-8");
  }
  if (digest.sha256 !== null && createHash("sha256").update(bytes ?? String(html ?? "")).digest("hex") !== digest.sha256) {
    return refuseLanding(ctx, "draft", "its file is not the one that was checked", "draft_bytes_changed", runId);
  }
  const out = await applyGeneratedHtml(dir, html, themeOpts(ctx, dir), { runId, checked: expectHead !== null, besideOf: beside ? expectHead : null });
  if (beside) return announceBeside(ctx, "draft", getVersion(loadManifest(dir), out.version), expectHead);
  ctx.emit("wicked.interactive.version.created", versionCreated({
    version: out.version, parent: out.parent, kind: "generated", runId,
  }));
  return out;
}

/**
 * Demo (re-)record trigger → preflight the recorder's browser (provisioning it on first use),
 * run the authored spec with Playwright, land the storyboard.
 *
 * FAILURES ARE TERMINAL, TYPED, AND NEVER RETRIED (F-RECON-012 / F-RECON-014). Before this, a
 * missing browser threw straight into the command loop, which retried the deterministic failure
 * three times in four seconds and dead-lettered it, while the thread showed Playwright's raw
 * ASCII box three times. Every failure now becomes a RecorderError (recorder-preflight.js):
 *   • `wicked.interactive.status.posted {state:"error", code, retryable:false, remedy, …}` — the
 *     human line + the machine fields, on the doc thread (what crew relays, what studio renders);
 *   • `wicked.interactive.error.raised {source:"recorder", error:<code>, context:{…}}` — the same
 *     payload for machine consumers;
 * and the handler RESOLVES (`{ error }`) so the bus acks the command: one honest failure per
 * request, and a "Re-record" is one honest attempt, not a third dead letter.
 *
 * `ctx.recorder` (optional, bound by server.js) carries the injectable preflight seams
 * (`status`, `install`, `autoInstall`) and `onState` — the per-doc recording state the HTTP
 * surface exposes (`GET /d/:doc/api/demo/status`) so a button can follow the wire.
 */
export async function materializeDemo(dir, payload, ctx, { record = recordDemo, ensureBrowser = ensureRecorderBrowser } = {}) {
  // This recorder lands a storyboard page version, never takes; takes are POST /api/demo/takes.
  if (isCut(dir)) return refuseCut(ctx, "demo");
  const headless = payload.headless !== false;
  const recorder = ctx.recorder || {};
  const onState = typeof recorder.onState === "function" ? recorder.onState : () => {};
  // Every narrated line is ANSI-free: the install CLI's dim codes used to land on the thread as
  // literal "[2m" / "[22m" (wicked-interactive#210).
  const emitWorking = (message, extra = {}) => ctx.emit("wicked.interactive.status.posted", { state: "working", message: stripAnsi(message), ...extra });
  let lastProgressAt = 0;
  try {
    onState({ state: "preflight", headless });
    await ensureBrowser({
      headless,
      autoInstall: recorder.autoInstall,
      ...(recorder.status ? { status: recorder.status } : {}),
      ...(recorder.install ? { install: recorder.install } : {}),
      onProgress: (p) => {
        if (p.phase === "installing") { onState({ state: "installing", headless }); emitWorking(p.message); return; }
        if (p.phase === "installed") { emitWorking(p.message); return; }
        // Download progress: keep the UI's liveness window fed without flooding the bus.
        const now = Date.now();
        if (now - lastProgressAt < 2000 && p.percent !== 100) return;
        lastProgressAt = now;
        onState({ state: "installing", headless, progress: p.percent ?? null });
        emitWorking(p.percent != null ? `Installing the recorder's browser… ${p.percent}% of ${p.size}` : `Installing the recorder's browser… ${p.line}`);
      },
    });
    onState({ state: "recording", headless });
    const result = await record(dir, {
      documentId: ctx.documentId,
      headless,
      onStep: ({ index, total, label }) => {
        onState({ state: "recording", headless, step: { index, label } });
        emitWorking(`Step ${index}${total ? `/${total}` : ""}: ${label}`);
      },
    });
    ctx.emit("wicked.interactive.version.created", versionCreated({
      version: result.version, parent: result.parent, kind: "demo",
    }));
    onState({ state: "recorded", headless, version: result.version });
    return result;
  } catch (e) {
    const err = classifyRecorderError(e, { headless });
    const wire = recorderErrorPayload(err);
    // The human line names the kept partial clip when there is one (`attempt_video`, #210) —
    // the best debugging artifact the user can get for a step that never showed what it waited for.
    const keptClip = wire.attempt_video ? ` The attempt's clip is kept as recordings/${wire.attempt_video}.` : "";
    ctx.emit("wicked.interactive.status.posted", {
      document_id: ctx.documentId, state: "error",
      message: `Recording failed: ${stripAnsi(err.message)}${keptClip}`,
      ...wire,
    });
    ctx.emit("wicked.interactive.error.raised", { document_id: ctx.documentId, source: "recorder", error: err.code, context: wire });
    onState({ state: "failed", headless, error: wire });
    return { error: wire };
  }
}

// --- Learn-a-theme-from-a-URL (ADR-0010/ADR-0020): the deterministic service half.
// The grab is model-free — render the URL to a PDF in a per-doc runtime artifact dir (like
// recordings/) and announce the path. The agent reads that PDF with vision, synthesizes a theme
// JSON, and applies it via the theming seam (assist skill). The service never "reads the design".
const THEME_DIR = "theme";

/** Per-doc theme artifact path builder — exported so it's unit-testable without a real grab. */
export function themeArtifactPath(dir, ts = Date.now()) {
  return resolve(dir, THEME_DIR, `learned_${ts}.pdf`);
}

/**
 * Theme-learn trigger → render the URL to a PDF in the doc workspace, then announce its path via
 * `wicked.interactive.theme.learned`. Mirrors materializeDemo's shape. `grab` is injectable so tests don't
 * need a real browser/network. On failure we surface a `wicked.interactive.status.posted` {state:"error"}
 * rather than throwing into the command loop (which would retry/DLQ a non-retryable bad URL or a
 * missing Chrome).
 */
export async function materializeThemeRequested(dir, payload, ctx, { grab = grabUrlToPdf } = {}) {
  const url = String(payload.url || "").trim();
  const filePath = String(payload.path || "").trim();
  try {
    // Learn from a LOCAL file (PDF/image) the user pointed at: no grab — the file IS the render,
    // the agent reads it in place (nothing uploads, local-first). Announce it like a grabbed PDF.
    if (filePath) {
      const abs = resolve(filePath);
      if (!existsSync(abs)) throw new Error(`file not found: ${filePath}`);
      const ext = abs.toLowerCase().split(".").pop();
      if (!["pdf", "png", "jpg", "jpeg", "webp", "gif"].includes(ext)) {
        throw new Error(`learn-from-file needs a PDF or image (got .${ext})`);
      }
      const format = ext === "pdf" ? "pdf" : "image";
      ctx.emit("wicked.interactive.theme.learned", { path: abs, render_path: abs, format });
      return { path: abs, render_path: abs, format };
    }
    if (!url) throw new Error("a theme URL or file is required");
    // Validate http(s) up front (mirrors server.js's demo branch) so a bad-protocol URL fails
    // fast WITHOUT touching the filesystem or invoking the grab — grabUrlToPdf re-checks too.
    let u;
    try { u = new URL(url); } catch { throw new Error(`theme URL must be a valid http(s) URL: ${url}`); }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`theme URL must be http or https: ${url}`);
    mkdirSync(resolve(dir, THEME_DIR), { recursive: true });
    const renderPath = themeArtifactPath(dir);
    ctx.emit("wicked.interactive.status.posted", { state: "working", message: "Grabbing the page to read its design…" });
    // A fresh state home provisions the headless browser once before the first grab (#264): narrate
    // it so the Theme tab shows a one-time download, not a silent multi-minute spinner.
    let lastProgressAt = 0;
    const emitWorking = (message) => ctx.emit("wicked.interactive.status.posted", { state: "working", message: stripAnsi(message) });
    const onProgress = (p) => {
      if (p.phase === "installing") { emitWorking("Installing the headless browser that reads the page — a one-time download, then the grab starts…"); return; }
      if (p.phase === "installed") { emitWorking("Headless browser installed — grabbing the page…"); return; }
      const now = Date.now();
      if (now - lastProgressAt < 2000 && p.percent !== 100) return;
      lastProgressAt = now;
      emitWorking(p.percent != null ? `Installing the headless browser… ${p.percent}% of ${p.size}` : `Installing the headless browser… ${p.line ?? ""}`);
    };
    const { path } = await grab(url, renderPath, { renderOpts: { onProgress } });
    ctx.emit("wicked.interactive.theme.learned", { url, render_path: path, format: "pdf" });
    return { url, render_path: path };
  } catch (e) {
    // A browser failure is typed (code / retryable:false / remedy — the same wire fields a recorder
    // failure carries, source "theme") so studio can render the fix instead of a raw launch stack.
    const wire = e instanceof RecorderError ? { ...recorderErrorPayload(e), source: e.source || "theme" } : null;
    const message = `Couldn't grab that URL: ${stripAnsi(e?.message ?? e)}`;
    ctx.emit("wicked.interactive.status.posted", { state: "error", message, ...(wire || {}) });
    if (wire) {
      ctx.emit("wicked.interactive.error.raised", { document_id: ctx.documentId, source: wire.source, error: wire.code, context: wire });
      return { error: wire };
    }
    return { error: e.message };
  }
}

// --- Sources (ADR-0017): the service persists sources.json so GET /api/sources is correct on
// reload; the bridge forwards source.attached / source.updated to the UI + agent directly, so
// no extra "sources" broadcast is needed (the events ARE the update).
const SOURCES_FILE = (dir) => resolve(dir, REQUESTS_DIR, "sources.json");
function readSources(dir) {
  try {
    const f = SOURCES_FILE(dir);
    if (!existsSync(f)) return [];
    const parsed = JSON.parse(readFileSync(f, "utf-8"));
    return Array.isArray(parsed?.sources) ? parsed.sources : [];
  } catch { return []; }
}
function writeSources(dir, sources) {
  mkdirSync(resolve(dir, REQUESTS_DIR), { recursive: true });
  writeFileSync(SOURCES_FILE(dir), JSON.stringify({ sources }, null, 2));
}

/** UI attached reference paths → persist as pending (dedupe by absolute path). */
export function materializeSourceAttached(dir, payload) {
  const added = Array.isArray(payload.added) ? payload.added : [];
  const sources = readSources(dir);
  const known = new Set(sources.map((s) => s.path));
  for (const a of added) {
    const path = resolve(String(a.path || "").trim());
    if (!path || known.has(path)) continue;
    known.add(path);
    sources.push({ path, note: a.note || "", status: "pending", added_at: new Date().toISOString(), indexed_at: null });
  }
  writeSources(dir, sources);
  return { sources };
}

/** Agent index-status update → persist (pending→indexing→indexed|error). */
export function materializeSourceUpdated(dir, payload) {
  const target = resolve(String(payload.path || "").trim());
  const sources = readSources(dir);
  const entry = sources.find((s) => s.path === target);
  if (!entry) return { sources, unknown: true };
  entry.status = payload.status;
  if (payload.status === "indexed") entry.indexed_at = new Date().toISOString();
  writeSources(dir, sources);
  return { sources };
}

/** UI removed a source from context → drop it from sources.json by path (persists the removal). */
export function materializeSourceRemoved(dir, payload) {
  const target = resolve(String(payload.path || "").trim());
  const sources = readSources(dir).filter((s) => s.path !== target);
  writeSources(dir, sources);
  return { sources };
}
