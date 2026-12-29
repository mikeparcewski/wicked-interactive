// server.js — the long-running local service (ADR-0005). It is model-free infrastructure:
// it serves versions, accepts the synchronous artifact commands (fork/export), and bridges
// the wicked-bus control plane to the browser (ADR-0019). It is NOT the intelligence — the
// supervising agent is (assist skill).
//
// Control plane = wicked-bus (ADR-0019). The browser can't read SQLite, so the service is
// the bridge: bus → SSE down (GET /api/events), a whitelisted POST /api/events up. The agent
// talks to the bus directly (wicked-bus subscribe/emit). State plane (versions, data-wid,
// fork model, INV-2) is unchanged — only the trigger/announce path moved to the bus.

import express from "express";
import { basename, dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { createServer as createHttpServer } from "node:http";
import { emitEvent, busDb, startSubscription, closeBus } from "./bus-client.js";
import { PRODUCERS, ALL_FILTER, uiEmittable, isKnownType } from "./events.js";
import { appendConversation, deckOpProblem, materializeDeckOp, materializeFeedback, materializeEdit, materializeDraft, materializeDemo, materializeSourceAttached, materializeSourceUpdated, materializeSourceRemoved, materializeThemeRequested } from "./handlers.js";
import { initWorkspace, forkVersion, loadManifest, readVersionHtml, rethemeHead, planRetheme } from "./workspace.js";
import { themeEffect, ThemeCheckUnavailable, ThemeCheckUnverifiable } from "./theme-effect.js";

/** How long a theme apply may take to check its render, from the request's arrival (theme-effect.js). */
const THEME_CHECK_MS = 30_000;
import { closeProposal, openProposal, recordDecision, reviewFor, setAudience } from "./deck-review.js";
import { saveManifest, atomicWrite } from "./fsstore.js";
import { isRetired as manifestRetired, retireManifest, versionCreated, readRunId } from "../core/versions.js";
import { REQUESTS_DIR } from "./structural.js";
import { generationPlaceholder } from "./generation.js";
import { demoPlaceholder, exportGif, recordDemo, RECORDINGS_DIR } from "./demo.js";
import { SUPPORTED_PALETTES, loadCut, loadCutVersion, restoreCut, recutCut, validateStyle, checkRev, checkHead, findRequest, readRequestId, isCut, cutExists, newestCutVersion, timeline, closed, ffmpegCapabilities, ffmpegContext, renderCut, importStagePath, importCut, CutError, CUT_FILE } from "./demo-cut.js";
/** One staged chapter's upload cap. */
const IMPORT_UPLOAD_LIMIT = 1024 * 1024 * 1024;
/** One brand source a learn reads (a PDF or an image the operator chose in studio). */
const THEME_SOURCE_LIMIT = 20 * 1024 * 1024;
/** The kinds a theme learn reads, by content type — and the bytes each must start with (never trust the label). */
const THEME_SOURCE_TYPES = {
  "application/pdf": { ext: "pdf", format: "pdf", magic: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  "image/png": { ext: "png", format: "image", magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/jpeg": { ext: "jpg", format: "image", magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/gif": { ext: "gif", format: "image", magic: (b) => /^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1")) },
  "image/webp": { ext: "webp", format: "image", magic: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
};
import { deckFit } from "./deck-fit.js";
import { effectiveTheme, skinFor } from "./video-skin.js";
import { exportHtml, exportPdf, listExports, emptyReceipt, ExportNotOfflineError } from "./export.js";
import { exportPptx } from "./pptx.js";
import { preflightWithCrew } from "./preflight.js";
import {
  recorderBrowserStatus, ensureRecorderBrowser, recorderAutoInstallEnabled, missingBrowserError,
  recorderErrorPayload, RecorderError, RECORDER_ERROR_CODES,
  classifyRecorderError,
} from "./recorder-preflight.js";
import { listInstances } from "./instances.mjs";
import { pidAlive, LOCK_NAME, normalizeOrigin, readStudioOrigin, recordStudioOrigin, SPAWN_TOKEN_ENV } from "./serve-bridge.mjs";
import { listenLoopback } from "./loopback.js";
import { bindDocToProject, projectIdFor, resolveCrewApi, NO_CREW_API } from "./project.js";
import { resolveLearnedTheme, learnedThemePath } from "./theme-source.js";
import { checkThemeTokens } from "../core/theme-grammar.js";

const HERE = dirname(fileURLToPath(import.meta.url));

// The standalone SPA shell is retired (DES-MERGE-001 §6.4/§7.13): the bridge is API-only and the
// UI lives in the merged wicked-studio app. `--standalone` / WI_STANDALONE=1 keeps the old shell
// for development. Read per call so the CLI and tests can flip it without reloading the module.
const standaloneDefault = () => process.env.WI_STANDALONE === "1";

// Loopback check for the endpoints that are a LOCAL trust decision (the filesystem browser, the
// studio-origin record) — not something any origin that can reach the port gets to drive.
function isLocalRequest(req) {
  const ip = (req.ip || req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  return ip === "127.0.0.1" || ip === "::1" || ip === "localhost" || ip === "";
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// GET / with no studio origin recorded. The honest page: what this port is, where the UI went,
// and how to get the old shell back — never a bare 404 at someone who just wanted the UI.
function noStudioOriginPage(root) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>wicked-interactive — API-only bridge</title><style>
body{margin:0;padding:3rem 1.5rem;background:#0b1020;color:#e6e9f5;font:16px/1.6 system-ui,sans-serif}
main{max-width:44rem;margin:0 auto}h1{font-size:1.5rem;margin:0 0 1rem}
code{background:#1b2340;padding:.15rem .4rem;border-radius:4px}
a{color:#8fb4ff}p{margin:0 0 1rem}
</style></head><body><main>
<h1>This is the wicked-interactive bridge — it serves the API, not the UI.</h1>
<p>The standalone builder UI has moved into the merged <strong>wicked-studio</strong> app; open your
document there. This service still answers every <code>/api/*</code> route (start at
<a href="/api/docs">/api/docs</a>), serving <code>${escapeHtml(root)}</code>.</p>
<p>No studio origin has been recorded in <code>${LOCK_NAME}</code> yet, so there is nothing to
redirect you to. wicked-crew records it when it starts or adopts this bridge; you can also record
it yourself with <code>POST /api/studio-origin {"origin":"http://localhost:4200"}</code> or start
the bridge with <code>--studio-origin &lt;url&gt;</code>.</p>
<p>Need the old shell for development? Start the service with <code>--standalone</code> (or
<code>WI_STANDALONE=1</code>).</p>
</main></body></html>`;
}

// Command events a per-doc workspace materializes (everything else on the bus — facts, chat,
// status, question.answered — is handled by the bridge or another subscriber, not here).
const COMMAND_TYPES = new Set([
  "wicked.interactive.feedback.submitted", "wicked.interactive.edit.completed", "wicked.interactive.draft.completed",
  "wicked.interactive.demo.requested", "wicked.interactive.theme.requested", "wicked.interactive.source.attached", "wicked.interactive.source.updated", "wicked.interactive.source.removed",
]);

/**
 * Build a per-document sub-app: state-plane reads, synchronous artifact commands, and a
 * `runCommand(event)` the multi-server's command loop drives. No SSE, no watcher — those
 * are the bus bridge's job (createMultiServer).
 *
 * @param {object} opts
 * @param {string} opts.dir            workspace directory (already initialised)
 * @param {string} [opts.documentId]
 * @param {(type:string, payload:object)=>any} [opts.emit]  service emit bound to this doc
 * @param {string} [opts.frontendDir]
 * @param {boolean} [opts.feedbackReceipts]  the parent bridge correlates feedback responses
 * @param {boolean} [opts.standalone]  serve the retired SPA shell (dev only, DES-MERGE-001 §7.13)
 */
// Run `fn` once the request body has been read to its end (now, if it already has). An aborted request never
// calls it: there is no one left to answer.
function afterBody(req, fn) {
  if (req.complete && req.readableEnded) fn(); else req.once("end", fn);
}

export function createServer({ dir, documentId = "doc", emit = () => {}, feedbackReceipts = false, frontendDir, standalone = standaloneDefault(), recorder = {}, demoCut = {}, deckFitOptions = {}, themeCheck = themeEffect, themeCheckMs = THEME_CHECK_MS } = {}) {
  const app = express();
  app.use(express.json({ limit: "5mb" }));

  // Per-doc RECORDING STATE (F-RECON-014): idle → preflight → installing → recording → recorded |
  // failed. Fed by materializeDemo via ctx.recorder.onState, read by GET /api/demo/status and by
  // the multi-server's demo.requested gate — so a skin's "Re-record" button follows the wire
  // instead of guessing, and a second click while one is in flight is refused (409), not queued
  // into an identical failure. `recorder.status/install/autoInstall` are the injectable
  // preflight seams (tests never probe the developer's machine).
  const demoState = { state: "idle", since: new Date().toISOString(), started_at: null, finished_at: null, version: null, step: null, progress: null, error: null };
  // The LAST OUTCOME survives a bridge restart (wicked-studio#278): crew recycles bridges on upgrade
  // and a reboot restarts them, and a failed recording must still read `failed` (step, reason,
  // remedy) on the storyboard afterwards — not `idle`, as though nothing had happened. Only the
  // terminal states are written; an in-flight state cannot outlive the process that was running it.
  const demoStatusFile = resolve(dir, DEMO_STATUS_FILE);
  try {
    const saved = JSON.parse(readFileSync(demoStatusFile, "utf-8"));
    if (saved && (saved.state === "recorded" || saved.state === "failed")) Object.assign(demoState, saved);
  } catch { /* none yet, or unreadable — start idle */ }
  // Resolved per call (not captured) so an injected seam can be swapped by a test harness.
  const recorderStatus = (o) => (recorder.status || recorderBrowserStatus)(o);
  function onDemoState(next) {
    const now = new Date().toISOString();
    if (demoState.state !== next.state) { demoState.state = next.state; demoState.since = now; }
    if (next.state === "preflight") { demoState.started_at = now; demoState.finished_at = null; demoState.error = null; demoState.step = null; demoState.progress = null; }
    if (next.state === "recorded" || next.state === "failed") demoState.finished_at = now;
    if (next.step) demoState.step = next.step;
    if (next.progress !== undefined) demoState.progress = next.progress;
    if (next.version !== undefined) demoState.version = next.version;
    if (next.error) demoState.error = next.error;
    if (next.state === "recorded" || next.state === "failed") {
      try { atomicWrite(demoStatusFile, JSON.stringify(demoState)); } catch { /* best-effort: the live state still answers */ }
    }
  }
  const demoStatus = () => ({ ...demoState, in_flight: DEMO_IN_FLIGHT.has(demoState.state) });

  // FIFO serialization (ADR-0007): process one mutation at a time so concurrent
  // regenerations never race on the manifest. Returns a promise reflecting THIS task so the
  // command loop can retry/DLQ on failure, while keeping the chain alive after an error.
  let queue = Promise.resolve();
  function enqueue(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  const cutOptions = () => ({ ...demoCut, documentId, emit, tokens: resolveLearnedTheme(dir) });
  const cutFailure = (res, e) => res.status(e.status ?? 400).json(e.payload ?? { error: e.message });
  // The cut, what this ffmpeg can do, and the colours the next render will use: the studio skin's (with its
  // source) unless the style chose custom colours. `?version=N`: the cut that version was rendered from.
  app.get("/api/demo/cut", async (req, res) => {
    try {
      // Does a version carry this request_id? (crew's launcher finds a recut it already sent.)
      // The answer echoes the id (an older service ignores the query and answers the whole cut); a recut still queued
      // or rendering is 202 pending, so a caller that lost its answer neither re-decides nor reads it as gone.
      if (req.query?.request_id !== undefined) {
        const id = readRequestId(req.query.request_id);
        const found = findRequest(dir, id);
        if (found) return res.json({ request_id: id, version: found.version });
        return pendingRecuts.has(id) ? res.status(202).json({ request_id: id, pending: true }) : res.status(404).json({ error: "not_found" });
      }
      const asked = req.query?.version;
      // A GET never writes: the legacy snapshot backfill belongs to the queue's mutations.
      const cut = asked === undefined ? loadCut(dir, { write: false })
        : loadCutVersion(dir, typeof asked === "string" && /^\d{1,9}$/.test(asked) ? Number(asked) : NaN, { write: false });
      // Read with the cut, before any await: a recut that lands meanwhile never pairs this cut with a newer head.
      const manifest = loadManifest(dir);
      const style = validateStyle({}, "Demo", cut.style);
      const skin = await skinFor(style.theme, demoCut);
      const start = new Map(timeline({ ...cut, style }).map((c) => [c.id, c]));
      const chapters = cut.chapters.map((c) => ({ ...c, startSec: start.get(c.id).at, durationSec: start.get(c.id).end - start.get(c.id).at }));
      const render = manifest.versions.find((v) => v.version === cut.version)?.render ?? null;
      // `head`: the document's head, the token every cut mutation's expect_head names (a page version can sit over the cut).
      res.json({ ...cut, head: manifest.head, chapters, render, style, supportedPalettes: SUPPORTED_PALETTES, ffmpeg: await ffmpegCapabilities(demoCut),
        skin: skin && { source: skin.source, theme: skin.theme, palette: skin.palette },
        resolvedTheme: effectiveTheme(style.theme, skin) });
    } catch (e) { cutFailure(res, e); }
  });
  app.post("/api/demo/takes", (req, res) => {
    enqueue(async () => {
      closed(req.body ?? {}, ["chapter", "expect_head"], "body");
      if (req.body?.expect_head !== undefined) checkHead(dir, req.body.expect_head);
      const chapter = req.body?.chapter;
      if (chapter !== undefined && !loadCut(dir).chapters.some((c) => c.id === chapter)) {
        return { status: 400, payload: { error: "invalid_body", field: "chapter" } };
      }
      ffmpegContext(demoCut);
      try {
        const result = await (demoCut.record ?? recordDemo)(dir, { ...cutOptions(), takes: true,
          ...(chapter === undefined ? {} : { chapter }) });
        return { status: 200, payload: { rev: result.rev, version: result.version, takes: result.takes } };
      } catch (e) {
        if (e.payload) throw e;
        return { status: 400, payload: recorderErrorPayload(classifyRecorderError(e, { headless: true })) };
      }
    }).then((r) => res.status(r.status).json(r.payload)).catch((e) => cutFailure(res, e));
  });
  // Import a cut from takes recorded elsewhere: stage each chapter's bytes, then name the chapters (one render).
  // The upload streams to a temp file (never buffered whole), at most IMPORT_UPLOAD_LIMIT bytes, one upload at a
  // time per document; the rename into place runs in the document's queue, after the cut-exists check.
  let uploading = false;
  const uploadLimit = demoCut.uploadLimit ?? IMPORT_UPLOAD_LIMIT;
  app.put("/api/demo/import/:chapter", (req, res) => {
    let target;
    try { target = importStagePath(dir, req.params.chapter); } catch (e) { return cutFailure(res, e); }
    if (cutExists(dir)) return res.status(409).json({ error: "cut_exists" });
    if (uploading) return res.status(429).json({ error: "upload_in_flight" });
    uploading = true;
    const tmp = `${target}.part`;
    mkdirSync(join(dir, RECORDINGS_DIR), { recursive: true });
    const out = createWriteStream(tmp);
    let bytes = 0;
    let settled = false;
    const finish = (fn) => { if (settled) return; settled = true; uploading = false; fn(); };
    // Remove the temp file only once the stream has closed: the file is opened asynchronously, so a remove
    // before the open completes would leave a `.part` behind.
    const discard = (then) => {
      const rm = () => { rmSync(tmp, { force: true }); then(); };
      if (out.closed) rm(); else { out.once("close", rm); out.destroy(); }
    };
    const fail = (e) => finish(() => discard(() => cutFailure(res, e)));
    // Over the cap: stop writing, drain the rest of the body, and answer 413 once it is read and the temp file is
    // gone. Answering while the caller is still sending resets the socket (unread bytes at close), and the caller
    // sees ECONNRESET/EPIPE instead of the 413.
    req.on("data", (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes <= uploadLimit) return;
      finish(() => {
        req.unpipe(out);
        let pending = 2;
        const done = () => { if (--pending === 0) res.status(413).set("Connection", "close").json({ error: "too_large", limit: uploadLimit }); };
        discard(done);
        afterBody(req, done);
        req.resume();
      });
    });
    req.on("error", fail);
    out.on("error", fail);
    out.on("finish", () => {
      if (settled) return;
      enqueue(async () => {
        if (bytes === 0) throw new CutError("invalid_body", "body");
        if (cutExists(dir)) throw new CutError("cut_exists", null, 409);
        renameSync(tmp, target);
        return { chapter: req.params.chapter, bytes };
      }).then((r) => finish(() => res.json(r)), fail);
    });
    req.pipe(out);
  });
  app.post("/api/demo/import", (req, res) => {
    enqueue(async () => {
      const { rev, version } = await importCut(dir, req.body, cutOptions());
      return { rev, version };
    }).then((r) => res.json(r)).catch((e) => cutFailure(res, e));
  });
  // A recut's request_id is pending from the moment it is queued until its task settles (the read above says so).
  const pendingRecuts = new Map();
  app.post("/api/demo/recut", (req, res) => {
    // Keyed exactly as the read and the version entry key it (readRequestId); an id it refuses is never pending.
    let id = null;
    try { id = req.body?.request_id === undefined ? null : readRequestId(req.body.request_id); } catch { id = null; }
    if (id !== null) pendingRecuts.set(id, (pendingRecuts.get(id) ?? 0) + 1);
    const settle = () => { if (id !== null) { const n = pendingRecuts.get(id) - 1; if (n > 0) pendingRecuts.set(id, n); else pendingRecuts.delete(id); } };
    enqueue(async () => {
      const { rev, version, replayed } = await recutCut(dir, req.body, cutOptions());
      return { rev, version, ...(replayed ? { replayed } : {}) };
    }).finally(settle).then((r) => res.json(r)).catch((e) => cutFailure(res, e));
  });
  // Restore: the cut as it was at an earlier version, rendered as a new version (history kept, nothing removed).
  app.post("/api/demo/restore", (req, res) => {
    enqueue(async () => {
      const { rev, version, parent } = await restoreCut(dir, req.body, cutOptions());
      return { rev, version, parent };
    }).then((r) => res.json(r)).catch((e) => cutFailure(res, e));
  });
  app.put("/api/demo/style", (req, res) => {
    enqueue(async () => {
      closed(req.body, ["rev", "style", "expect_head"], "body");
      const cut = loadCut(dir);
      if (req.body.expect_head !== undefined) checkHead(dir, req.body.expect_head);
      if (req.body.rev !== undefined || req.body.expect_head === undefined) checkRev(cut, req.body.rev);
      const style = validateStyle(req.body.style, "Demo", cut.style);
      const { rev, version } = await renderCut(dir, { ...cut, style }, cutOptions());
      return { rev, version };
    }).then((r) => res.json(r)).catch((e) => cutFailure(res, e));
  });
  app.post("/api/deck/fit", (req, res) => {
    enqueue(() => deckFit(dir, req.body ?? {}, deckFitOptions))
      .then((r) => res.json(r)).catch((e) => cutFailure(res, e));
  });

  // Plugin install-gate (ADR-0016): which sibling tools are present (+ the recorder's browser).
  app.get("/api/preflight", async (_req, res) => res.json(await preflightWithCrew({ recorderStatus })));

  // Recording state for this doc (F-RECON-014) + the recorder browser's presence (F-RECON-012):
  // what a "Re-record" control renders from. `browser` is the snapshot for a headless recording.
  app.get("/api/demo/status", async (_req, res) => {
    let browser;
    try { browser = await recorderStatus({ headless: true }); } catch (e) { browser = { ok: false, probe_error: e.message }; }
    res.json({ document_id: documentId, ...demoStatus(), browser });
  });

  app.get("/api/versions", (_req, res) => {
    // Advertise the bridge's response contract before the client submits an edit.
    // This belongs to the current service and is never stored in versions.json.
    try { res.json({ ...loadManifest(dir), feedback_receipt: feedbackReceipts ? true : undefined, notes_sections: true }); }
    catch (e) { res.status(404).json({ error: e.message }); }
  });

  function sendVersion(res, v) {
    try { res.type("html").send(readVersionHtml(dir, v)); }
    catch { res.status(404).send(`version ${v} not found`); }
  }
  app.get("/doc", (_req, res) => {
    try { sendVersion(res, loadManifest(dir).head); } catch (e) { res.status(404).send(e.message); }
  });
  app.get("/doc/:version", (req, res) => sendVersion(res, Number(req.params.version)));

  // Fork / "start again from here" (ADR-0008, AC-21): non-destructive. Enqueued so it can't
  // race a bus-driven regeneration on the manifest.
  // Optional `expect_head` guard: the caller states the head it believes is current (e.g. an
  // Undo of its own edit). If another version landed in between, refuse with 409 head_moved
  // instead of forking over it. The check runs INSIDE the queue, so a version queued ahead of
  // this fork is seen.
  app.post("/api/fork", (req, res) => {
    const from = Number(req.body?.from);
    if (!Number.isInteger(from)) return res.status(400).json({ error: "from (version number) required" });
    const hasExpect = req.body?.expect_head !== undefined && req.body?.expect_head !== null;
    const expectHead = hasExpect ? req.body.expect_head : null;
    if (hasExpect && !Number.isInteger(expectHead)) {
      return res.status(400).json({ error: "expect_head must be a version number" });
    }
    enqueue(async () => {
      // A demo cut's version is its render, not its storyboard page: forking the page would move the head without
      // the cut. Its restore is POST /api/demo/restore.
      if (existsSync(join(dir, CUT_FILE))) return { cut: true };
      if (hasExpect) {
        const { head } = loadManifest(dir);
        if (head !== expectHead) return { headMoved: true, head };
      }
      const { version, parent } = forkVersion(dir, from);
      emit("wicked.interactive.version.created", versionCreated({ version, parent, kind: "fork" }));
      return { version, parent };
    }).then((r) => (r.cut ? res.status(409).json({ error: "cut_restore", hint: "a demo cut restores with POST /api/demo/restore {rev, from}" })
      : r.headMoved ? res.status(409).json({ error: "head_moved", head: r.head }) : res.json(r)))
      .catch((e) => res.status(400).json({ error: e.message }));
  });

  // Deck ops (DES-PRESENTATION-EDITOR-001 I-D1): insert / duplicate / move a slide, set its speaker
  // notes. One op per call, one version per op, no model. `expect_head` is REQUIRED (C5): checked
  // inside the queue, so a version queued ahead of this op is seen, and a moved head is a 409
  // head_moved with nothing written. A slide is named by its `data-slide-id`; delete a slide with
  // the existing `remove` feedback item on its data-wid.
  app.post("/api/deck", (req, res) => {
    const expectHead = req.body?.expect_head;
    if (!Number.isInteger(expectHead)) return res.status(400).json({ error: "expect_head (the version you are editing) is required" });
    const op = req.body?.op;
    const problem = deckOpProblem(op);
    if (problem) return res.status(400).json({ error: problem });
    const ctx = { emit, documentId, dir };
    enqueue(() => materializeDeckOp(dir, { expect_head: expectHead, op }, ctx))
      .then((r) => {
        if (r.cutDocument) return res.status(409).json({ error: "cut_document" });
        if (r.notDeck) return res.status(409).json({ error: "not_a_deck" });
        if (r.headMoved) return res.status(409).json({ error: "head_moved", head: r.head });
        if (r.refused === "multiple-note-sections") return res.status(422).json({
          error: "refused", reason: r.refused, head: r.head,
          message: "This slide has several notes sections. Update Studio to edit all of them together. Nothing was saved.",
        });
        if (r.refused) return res.status(422).json({ error: "refused", reason: r.refused, head: r.head });
        if (r.unchanged) return res.json({ unchanged: true, head: r.head });
        return res.json({ version: r.version, parent: r.parent });
      })
      .catch((e) => res.status(400).json({ error: e.message }));
  });

  // A deck's review (DES-PRESENTATION-EDITOR-001 I-D2, the approvals half): per-slide decisions given
  // on a version and carried forward only on an unchanged slide (D5), the deck's audience (D8) and an
  // open audience proposal (D3). Review records only: no run's gate reads them (D4). Writes run in the
  // FIFO, so they never race a version.
  const reviewReply = (res, r, event) => {
    if (r.error) return res.status(r.status ?? 400).json({ error: r.error, ...(r.proposal ? { proposal: r.proposal } : {}) });
    if (event) emit(event.type, event.payload(r));
    return res.json(r);
  };
  app.get("/api/deck/review", (req, res) => {
    res.set("Cache-Control", "no-store");
    const raw = req.query?.version;
    const version = raw === undefined ? undefined : Number(raw);
    if (version !== undefined && !Number.isInteger(version)) return res.status(400).json({ error: "version must be a version number" });
    try { reviewReply(res, reviewFor(dir, version)); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post("/api/deck/decisions", (req, res) => {
    enqueue(async () => recordDecision(dir, req.body ?? {}))
      .then((r) => reviewReply(res, r, { type: "wicked.interactive.slide.decided", payload: (o) => ({ slide_id: o.decision.slide_id, version: o.decision.version, decision: o.decision.decision }) }))
      .catch((e) => res.status(400).json({ error: e.message }));
  });
  app.put("/api/deck/audience", (req, res) => {
    enqueue(async () => setAudience(dir, req.body ?? {}))
      .then((r) => reviewReply(res, r, { type: "wicked.interactive.audience.changed", payload: (o) => ({ state: "set", preset: o.audience.preset, label: o.audience.label, version: o.audience.version }) }))
      .catch((e) => res.status(400).json({ error: e.message }));
  });
  app.post("/api/deck/proposal", (req, res) => {
    enqueue(async () => openProposal(dir, req.body ?? {}))
      .then((r) => reviewReply(res, r, { type: "wicked.interactive.audience.changed", payload: (o) => ({ state: "proposed", preset: o.proposal.preset, label: o.proposal.label, version: o.proposal.base }) }))
      .catch((e) => res.status(400).json({ error: e.message }));
  });
  app.post("/api/deck/proposal/close", (req, res) => {
    enqueue(async () => closeProposal(dir, req.body ?? {}))
      .then((r) => reviewReply(res, r, { type: "wicked.interactive.audience.changed", payload: (o) => ({ state: o.outcome, preset: o.proposal.preset, label: o.proposal.label, version: o.outcome === "kept" ? o.audience.version : o.proposal.base }) }))
      .catch((e) => res.status(400).json({ error: e.message }));
  });

  // Export to self-contained HTML or PDF (ADR-0009), triggered from the browser. POST creates
  // the file; the response carries a `download` URL the frontend hits to pull the bytes, and a
  // `dependencies` receipt (embedded / remote / unresolved resources, #288).
  app.post("/api/export", async (req, res) => {
    const version = Number(req.body?.version);
    const format = String(req.body?.format || "html").toLowerCase();
    if (!Number.isInteger(version)) return res.status(400).json({ error: "version (number) required" });
    if (!["html", "pdf", "pptx"].includes(format)) return res.status(400).json({ error: "format must be html, pdf, or pptx" });
    // Strict offline mode (#288): embed everything or refuse with the list of what is not.
    const offline = req.body?.offline === true;
    // A PDF render contacts no host unless the request says so; `offline` wins over it.
    const allowRemote = req.body?.allow_remote === true;
    try {
      // PPTX is built natively from the markup's text and shapes: it carries no linked resources.
      const result = format === "pdf" ? await exportPdf(dir, version, undefined, { offline, allowRemote })
        : format === "pptx" ? { ...(await exportPptx(dir, version)), dependencies: emptyReceipt() }
        : exportHtml(dir, version, undefined, { offline });
      const file = basename(result.path);
      const download = `${req.baseUrl || ""}/api/export/file/${encodeURIComponent(file)}`;
      emit("wicked.interactive.export.requested", { version, format });
      // Export gate: announce the freshly-rendered artifact + its on-disk path so the supervising
      // agent can vision-review it before the user trusts it (the agent replies wicked.interactive.export.reviewed).
      // Additive (F-050 rule 4): what the export DID — `layout` (document|deck), `layout_source`,
      // the page size and, for a PDF, the page count actually produced — so the UI can show
      // "document · A4 portrait · 2 pages" before the customer opens the file.
      const report = {
        layout: result.layout ?? (format === "pptx" ? "deck" : undefined),
        layout_source: result.layout_source ?? (format === "pptx" ? "format: pptx" : undefined),
        page_size: result.page_size ?? null, pages: result.pages ?? null,
        // How many remote items a PDF was printed without, so a reviewer knows an image is missing on purpose.
        ...(format === "pdf" ? { remote_blocked: result.dependencies.remote.filter((r) => r.blocked).length } : {}),
      };
      emit("wicked.interactive.export.generated", { version, format, path: result.path, file, download, ...report });
      res.json({ format, ...result, file, download });
    } catch (e) {
      if (e instanceof ExportNotOfflineError) {
        return res.status(422).json({ error: e.message, code: e.code, format, dependencies: e.dependencies });
      }
      res.status(400).json({ error: e.message });
    }
  });

  // List the document's finished exports (#236): `[{ version, format, name, bytes, generated_at }]`,
  // each `name` resolvable at GET /api/export/file/:name. A reloaded client hydrates its export
  // row from this instead of probing download names (wicked-studio#234's stopgap).
  app.get("/api/export", (_req, res) => {
    try { res.json(listExports(dir)); } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Download the actual exported file. Filenames are restricted to the slug charset, so this
  // can't path-traverse. Content-Disposition forces a save dialog. dotfiles:"allow" because the
  // path is server-derived (docs root + validated name), and send's default "ignore" 404s any
  // absolute path with a dot-segment — e.g. a docs root under ~/.local/share or a .wicked/ worktree.
  app.get("/api/export/file/:name", (req, res) => {
    const name = req.params.name;
    // Leading dots rejected: with dotfiles:"allow" below, "." / ".." / ".hidden" would otherwise
    // reach sendFile ("." and ".." pass the charset test and resolve to DIRECTORIES).
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) return res.status(400).send("invalid name");
    const filePath = join(dir, "exports", name);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return res.status(404).send("not found");
    const lower = name.toLowerCase();
    const type = lower.endsWith(".pdf") ? "application/pdf"
      : lower.endsWith(".pptx") ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
      : "text/html; charset=utf-8";
    res.setHeader("Content-Type", type);
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.sendFile(filePath, { dotfiles: "allow" });
  });

  // Convert a recorded version's webm -> animated GIF (embeddable where video isn't). Lazy +
  // cached; a missing ffmpeg comes back as a 400 with an install hint rather than a crash.
  app.post("/api/demo/gif", (req, res) => {
    const version = Number(req.body?.version);
    if (!Number.isInteger(version)) return res.status(400).json({ error: "version (number) required" });
    try {
      const { path, bytes, cached } = exportGif(dir, version);
      const name = basename(path);
      const download = `${req.baseUrl || ""}/api/demo/recording/${encodeURIComponent(name)}`;
      res.json({ ok: true, file: name, bytes, cached, download });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // Stream a recorded demo video / thumbnail / GIF. Path-locked to the slug charset.
  app.get("/api/demo/recording/:name", (req, res) => {
    const name = req.params.name;
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith(".")) return res.status(400).send("invalid name");
    const filePath = join(dir, RECORDINGS_DIR, name);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) return res.status(404).send("not found");
    const lower = name.toLowerCase();
    const type = lower.endsWith(".mp4") ? "video/mp4"
      : lower.endsWith(".webm") ? "video/webm"
      : lower.endsWith(".gif") ? "image/gif"
      : lower.endsWith(".png") ? "image/png"
      : lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
      : lower.endsWith(".vtt") ? "text/vtt"
      : "application/octet-stream";
    res.setHeader("Content-Type", type);
    res.sendFile(filePath, { dotfiles: "allow" });
  });

  // Standalone HTML player for a recorded version — served into an iframe in the storyboard.
  // Using an iframe sidesteps React's cross-browser video element quirks entirely.
  app.get("/api/demo/player/:version", (req, res) => {
    const version = Number(req.params.version);
    if (!Number.isInteger(version) || version < 0) return res.status(400).send("invalid version");
    const base = `/d/${documentId}`;
    const mp4 = `${base}/api/demo/recording/_v${version}.mp4`;
    const webm = `${base}/api/demo/recording/_v${version}.webm`;
    const poster = `${base}/api/demo/recording/_v${version}-poster.jpg`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;background:#0b1020;overflow:hidden}
.c{position:relative;width:100%;height:100%}
video{width:100%;height:100%;display:block;object-fit:contain}
#btn{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);
  width:72px;height:72px;border-radius:50%;
  background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.5);
  display:flex;align-items:center;justify-content:center;
  cursor:pointer;transition:background .15s;pointer-events:all}
#btn:hover{background:rgba(255,255,255,.3)}
#btn svg{margin-left:5px}
#btn.gone{display:none}
</style></head><body>
<div class="c">
  <video id="v" controls poster="${poster}">
    <source src="${mp4}" type="video/mp4">
    <source src="${webm}" type="video/webm">
  </video>
  <div id="btn" onclick="go()"><svg width="30" height="30" viewBox="0 0 24 24" fill="white"><path d="M8 5v14l11-7z"/></svg></div>
</div>
<script>
const v=document.getElementById('v'),btn=document.getElementById('btn');
function go(){v.play();btn.classList.add('gone');}
v.addEventListener('play',()=>btn.classList.add('gone'));
v.addEventListener('pause',()=>{if(v.currentTime>0&&!v.ended)btn.classList.remove('gone');});
v.addEventListener('ended',()=>btn.classList.remove('gone'));
</script>
</body></html>`);
  });

  // Conversation transcript (ADR-0014): written by the bus bridge (chat/status), read here.
  app.get("/api/conversation", (_req, res) => {
    try {
      const f = resolve(dir, "conversation.jsonl");
      const lines = existsSync(f) ? readFileSync(f, "utf-8").trim() : "";
      res.json(lines ? lines.split("\n").map((l) => JSON.parse(l)) : []);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Sources (ADR-0017): the list, materialized into requests/sources.json by the command
  // handlers. The browser only reads it (and emits wicked.interactive.source.attached to add more).
  app.get("/api/sources", (_req, res) => {
    try {
      const f = resolve(dir, REQUESTS_DIR, "sources.json");
      const parsed = existsSync(f) ? JSON.parse(readFileSync(f, "utf-8")) : { sources: [] };
      res.json({ sources: Array.isArray(parsed?.sources) ? parsed.sources : [] });
    } catch { res.json({ sources: [] }); }
  });

  // Learned-theme readback (#180): what did "learn a theme" produce for this doc? The agent
  // writes <dir>/theme/learned.theme.json (assist Step 8.5) and the version-creation seam
  // re-applies it silently — but nothing could READ it over HTTP, which is why studio's
  // brand-learn accent mapper was retracted (studio#73). Read-only, no side effects: serve the
  // CURRENT file through the same resolver the apply seam uses (resolveLearnedTheme), so what
  // this returns is exactly what version-creation will apply — a corrupt/absent file is a 404
  // here precisely because the apply seam degrades to the named/default theme for it.
  // `learned_at` is the file's mtime — when the learn last landed; advisory, null if unstattable.
  app.get("/api/theme/learned", (_req, res) => {
    res.set("Cache-Control", "no-store");   // consumers poll this right after a learn — never stale
    const tokens = resolveLearnedTheme(dir);
    if (!tokens) return res.status(404).json({ error: "no learned theme" });
    let learned_at = null;
    try { learned_at = statSync(learnedThemePath(dir)).mtime.toISOString(); }
    catch { /* mtime is advisory — the tokens are the contract */ }
    res.json({ document_id: documentId, learned_at, tokens });
  });

  // Learned-theme write (EP-I2): crew's theme seam writes the validated tokens THROUGH here, so
  // interactive stays the only writer of its files. The token grammar is checked first (400, nothing
  // written); the write and the optional re-theme run inside the FIFO so they can't race a version.
  // `apply: true` lands one re-themed version of the head, announced as version.created {kind:'theme'}.
  // Undo = fork from that version's parent + DELETE below, so later versions stop wearing it.
  // Optional `run_id` (DES-CHAT-ARTIFACTS-001 §6.2): the run that re-themed it, recorded on that
  // version and announced; absent or null when a person did. A malformed one is a 400, nothing written.
  // With `apply: true` the head and its re-themed copy are rendered first (theme-effect.js): a theme that changes
  // nothing a reader can see writes nothing and answers `{written:false, version:null, unchanged:true,
  // reason:"no_visible_change", message}`; a version the check can't render faithfully offline (a remote or missing
  // resource, a render that differs from itself, too large) is a 422 `theme_unverifiable`; no browser to check it
  // with (or a check past its deadline) is a 503 `theme_check_unavailable`. Tokens that are byte-identical to the head's theme still
  // write the learned theme (they are what the head already wears) and answer `{version:null, unchanged:true}`.
  app.put("/api/theme/learned", (req, res) => {
    const tokens = req.body?.tokens;
    const check = checkThemeTokens(tokens);
    if (!check.ok) return res.status(400).json({ error: `theme tokens refused: ${check.reason}` });
    const run = readRunId(req.body?.run_id);
    if (run.problem) return res.status(400).json({ error: run.problem });
    const apply = req.body?.apply === true;
    // A re-theme's check has one deadline from this request's arrival: its wait in the document queue counts. Past
    // it, the caller gets a 503 at once and the queued work is inert (it checks nothing and writes nothing).
    const expiresAt = Date.now() + themeCheckMs;
    let answered = false, expired = false, timer = null;
    const answer = (status, body) => { if (answered) return; answered = true; clearTimeout(timer); res.status(status).json(body); };
    const busy = () => new ThemeCheckUnavailable("the check ran past its deadline (the machine may be busy)", "try again in a moment");
    if (apply) {
      timer = setTimeout(() => {
        expired = true;
        const e = busy();
        answer(503, { error: e.message, code: e.code, hint: e.hint });
      }, themeCheckMs);
    }
    enqueue(async () => {
      // F8: a re-theme is recorded only when it changes how the version looks (theme-effect.js renders both). Every
      // refusal returns before anything is written: no learned theme, no version, no event.
      let plan = null;
      if (apply) {
        // A cut changes only through the cut module: a re-theme would land a page version over its render.
        if (isCut(dir)) throw new CutError("cut_document", null, 409, { message: "this document is a demo cut" });
        if (expired || Date.now() >= expiresAt) throw busy();
        plan = planRetheme(dir, tokens);
        if (!plan.unchanged) {
          const effect = await themeCheck(plan.prevHtml, plan.html, { dir, expiresAt });
          if (expired) throw busy(); // answered already: write nothing it didn't promise
          if (!effect.changed) {
            return { written: false, version: null, parent: plan.parent, kind: null, unchanged: true, reason: "no_visible_change",
              message: "This theme changes nothing you can see on this version, so no version was made. If the " +
                "version sets its own colours and fonts (documents drafted before themes do), draft it again to restyle it." };
          }
        }
      }
      const file = learnedThemePath(dir);
      mkdirSync(dirname(file), { recursive: true });
      atomicWrite(file, JSON.stringify(tokens, null, 2));
      if (!apply) return { written: true, version: null, parent: null, kind: null };
      const out = rethemeHead(dir, tokens, { runId: run.runId, plan });
      if (out.unchanged) return { written: true, version: null, parent: out.parent, kind: null, unchanged: true };
      emit("wicked.interactive.version.created", versionCreated({ version: out.version, parent: out.parent, kind: "theme", runId: run.runId }));
      return { written: true, version: out.version, parent: out.parent, kind: "theme" };
    }).then((r) => answer(200, { document_id: documentId, ...r }))
      .catch((e) => (e instanceof CutError ? answer(e.status, e.payload) : e instanceof ThemeCheckUnavailable ? answer(503, { error: e.message, code: e.code, hint: e.hint })
        : e instanceof ThemeCheckUnverifiable ? answer(422, { error: `No version was made: ${e.message}.`, code: e.code })
        : answer(500, { error: e.message })));
  });

  // A brand source the operator chose in studio (studio, operator 2026-10-17: "it's impossible to guess what
  // paths it would take but it could be an upload or select file"). The bytes ride a raw body — an image or a
  // PDF by its content type, checked against its first bytes — and land in this doc's theme dir beside the
  // pages a URL learn grabs. Nothing is served back: the answer is only the path a `theme.requested {path}`
  // then names, so the learn reads the file in place exactly as it reads a path typed by hand. At most
  // THEME_SOURCE_LIMIT bytes; one upload at a time per document.
  let sourceUploading = false;
  app.put("/api/theme/source", (req, res) => {
    const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    // Own keys only: a type named `constructor` or `__proto__` must never reach an inherited value (codex r1).
    const kind = Object.hasOwn(THEME_SOURCE_TYPES, type) ? THEME_SOURCE_TYPES[type] : null;
    if (!kind) return res.status(415).json({ error: "unsupported_type", accepted: Object.keys(THEME_SOURCE_TYPES) });
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > THEME_SOURCE_LIMIT) {
      // Answer, then drain what the caller is still sending (closing the socket under it would lose the answer).
      res.status(413).json({ error: "too_large", limit: THEME_SOURCE_LIMIT });
      req.resume();
      return;
    }
    if (sourceUploading) return res.status(429).json({ error: "upload_in_flight" });
    sourceUploading = true;
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const finish = (fn) => { if (settled) return; settled = true; sourceUploading = false; fn(); };
    req.on("data", (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > THEME_SOURCE_LIMIT) {
        // Drain the rest, then answer: a 413 sent while the caller is still sending resets the socket.
        finish(() => {
          chunks.length = 0;
          afterBody(req, () => res.status(413).set("Connection", "close").json({ error: "too_large", limit: THEME_SOURCE_LIMIT }));
          req.resume();
        });
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", (e) => finish(() => res.status(400).json({ error: e.message })));
    req.on("end", () => {
      if (settled) return;
      // Everything after the body landed answers through `finish`: nothing thrown here may escape the listener.
      try {
        const body = Buffer.concat(chunks);
        if (body.length === 0) return finish(() => res.status(400).json({ error: "invalid_body" }));
        if (!kind.magic(body)) return finish(() => res.status(415).json({ error: "content_mismatch", type }));
        const file = resolve(dir, "theme", `source_${Date.now()}_${randomUUID().slice(0, 8)}.${kind.ext}`);
        mkdirSync(dirname(file), { recursive: true });
        atomicWrite(file, body);
        finish(() => res.json({ document_id: documentId, path: file, format: kind.format, bytes: body.length }));
      } catch (e) {
        finish(() => res.status(500).json({ error: e.message }));
      }
    });
  });

  app.delete("/api/theme/learned", (_req, res) => {
    enqueue(async () => {
      const file = learnedThemePath(dir);
      if (!existsSync(file)) return { deleted: false };
      rmSync(file, { force: true });
      return { deleted: true };
    }).then((r) => (r.deleted ? res.json({ document_id: documentId, deleted: true }) : res.status(404).json({ error: "no learned theme" })))
      .catch((e) => res.status(500).json({ error: e.message }));
  });

  // A managed service sees a local proxy even for a remote user. Only its parent
  // can authorize the picker at launch. Preserve standalone local access.
  const pickerAllowed = process.env[SPAWN_TOKEN_ENV] === undefined || process.env.WICKED_BRIDGE_LOCAL_PICKER === "1";
  app.get("/api/fs", (req, res) => {
    if (!pickerAllowed || !isLocalRequest(req)) {
      return res.status(403).json({ code: "local_only", error: "local only" });
    }
    const home = homedir();
    const target = resolve((req.query?.path || "").toString().trim() || home);
    try {
      const st = statSync(target);
      if (!st.isDirectory()) return res.status(400).json({ error: "not a directory" });
      const entries = readdirSync(target, { withFileTypes: true })
        .filter((d) => !d.name.startsWith("."))
        .map((d) => {
          let isDir = d.isDirectory();
          if (d.isSymbolicLink()) { try { isDir = statSync(join(target, d.name)).isDirectory(); } catch { isDir = false; } }
          return { name: d.name, path: join(target, d.name), dir: isDir };
        })
        .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
      const parent = dirname(target);
      res.json({ path: target, parent: parent === target ? null : parent, home, entries });
    } catch (e) {
      const code = e.code === "EACCES" ? 403 : e.code === "ENOENT" ? 404 : 500;
      res.status(code).json({ error: e.message });
    }
  });

  // Materialize a command event on the FIFO. Returns a promise reflecting success/failure
  // so the bus subscriber can retry/DLQ. `emit` is already bound to this doc's identity.
  function runCommand(event) {
    const p = event.payload || {};
    const ctx = { emit, documentId, dir };
    switch (event.event_type) {
      case "wicked.interactive.feedback.submitted": return enqueue(() => materializeFeedback(dir, p, {
        ...ctx, emit: (type, payload) => emit(type, payload, event.correlation_id),
      }));
      case "wicked.interactive.edit.completed":     return enqueue(() => materializeEdit(dir, p, ctx));
      case "wicked.interactive.draft.completed":    return enqueue(() => materializeDraft(dir, p, ctx));
      case "wicked.interactive.demo.requested":     return enqueue(() => materializeDemo(dir, p, { ...ctx, recorder: { autoInstall: recorder.autoInstall, status: recorderStatus, ...(recorder.install ? { install: (o) => recorder.install(o) } : {}), onState: onDemoState } }));
      case "wicked.interactive.theme.requested":    return enqueue(() => materializeThemeRequested(dir, p, ctx));
      case "wicked.interactive.source.attached":    return enqueue(() => materializeSourceAttached(dir, p));
      case "wicked.interactive.source.updated":     return enqueue(() => materializeSourceUpdated(dir, p));
      case "wicked.interactive.source.removed":     return enqueue(() => materializeSourceRemoved(dir, p));
      default: return Promise.resolve();
    }
  }

  // The retired SPA shell, dev-only behind --standalone (DES-MERGE-001 §7.13). Mounted after
  // the API routes; without the flag this sub-app serves its API surface and nothing else.
  if (standalone) {
    const staticDir = frontendDir || resolve(HERE, "../../frontend/dist");
    if (existsSync(staticDir)) app.use(express.static(staticDir));
  }

  // Loopback only (#344): 127.0.0.1 + ::1 on one port, never every interface.
  let listener;
  async function start(port = 0) {
    listener = await listenLoopback(() => createHttpServer(app), port);
    return listener.port;
  }
  async function stop() {
    if (listener) await listener.close();
  }

  return { app, start, stop, enqueue, runCommand, emit, dir, documentId, demoStatus, addresses: () => listener?.addresses() ?? [] };
}

/** Recording states during which a second demo.requested is refused rather than queued (F-RECON-014). */
const DEMO_IN_FLIGHT = new Set(["preflight", "installing", "recording"]);
/** The doc's last recording outcome on disk (see createServer's demoState). */
const DEMO_STATUS_FILE = "demo-status.json";

// ---------------------------------------------------------------------------
// Multi-document mode (ADR-0015): one express server hosting many workspaces under a docs
// root, each mounted at /d/:doc/. Owns the single wicked-bus connection (ADR-0019): the SSE
// bridge down, the UI-emit bridge up, and the command loop that materializes events.
// ---------------------------------------------------------------------------

const DOC_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/; // slug-safe, no path separators
const ARTIFACT_KIND = /^[a-z][a-z0-9-]{1,40}$/; // Studio editor manifest kind
// Outbox marker for doc.retired (#198): written alongside the tombstone, cleared after a
// confirmed emit. A surviving marker means the emit never landed; re-emit on repeat DELETE
// or boot so crew's ledger sweep never silently misses a retirement.
const PENDING_RETIRE_EVENT = "retired-event-pending.json";

function slugify(name) {
  // Cut THEN strip (#212): the 64-char cut can land on a separator, so stripping edge hyphens
  // must come last — the other order shipped names like `…-` that DOC_NAME happily accepts.
  return String(name || "").toLowerCase().trim().replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-").slice(0, 64).replace(/^-|-$/g, "");
}

/**
 * Bus identity for a served root (F-RC1-120 / D-19 R20): the first 8 hex of sha256 over the
 * RESOLVED root. Two bridges on one bus db used to share the fixed plugin names — and with
 * them ONE cursor per (plugin, filter) — so the wrong bridge consumed (and silently acked) the
 * other root's commands. The plugin name is the bus's existing identity dimension (the filter
 * is `type@domain` and cannot carry the root), so keying it by root needs no new mechanism.
 * realpath first (symlinked roots collapse to one identity); a root that cannot be realpath'd
 * falls back to its absolute form. A moved root is a NEW identity: fresh cursors at `latest`,
 * the old rows stay inert (never polled, never deregistered — a still-running 0.9.2 bridge
 * on the legacy names would hit WB-006 if we did).
 */
export function bridgeRootId(root) {
  let canonical;
  try { canonical = realpathSync(root); } catch { canonical = resolve(root); }
  return createHash("sha256").update(canonical).digest("hex").slice(0, 8);
}
/** The two per-root plugin names a bridge registers on the bus. */
export function bridgePluginNames(root) {
  const id = bridgeRootId(root);
  return Object.freeze({ bridge: `wi-service-bridge@${id}`, commands: `wi-service-commands@${id}` });
}

/** Create a multi-doc server. `root` is the parent dir holding one subdir per doc. */
export function createMultiServer({ root, frontendDir, standalone = standaloneDefault(), recorder = {}, themeCheck } = {}) {
  if (!root) throw new Error("createMultiServer: root is required");
  // Recorder preflight seams (F-RECON-012), shared by every doc app + the top-level gates.
  // Resolved per call (not captured) so an injected seam can be swapped by a test harness.
  const recorderStatus = (o) => (recorder.status || recorderBrowserStatus)(o);
  const recorderAutoInstall = () => (recorder.autoInstall ?? recorderAutoInstallEnabled());
  mkdirSync(root, { recursive: true });
  // Per-root bus identity (see bridgeRootId) — mkdirSync above guarantees realpath can resolve.
  const rootId = bridgeRootId(root);
  const PLUGIN = bridgePluginNames(root);
  // Frames for a doc that is NOT under this root (another bridge's doc on the shared bus, or a
  // malformed id) are REFUSED loudly instead of acked silently: counted on /api/health and
  // warned once per (handler, doc). On any two-root host `unknown_doc_refused ≥ 1` is EXPECTED —
  // each handler counts its own refusal (a foreign COMMAND is refused by both, so it counts
  // twice); it is the mechanism proof, not an alarm (hence warn level).
  let unknownDocRefused = 0;
  const warnedOnce = new Set();   // "<kind>:<doc>" — bounded like the status maps
  function warnOnce(key, message) {
    if (warnedOnce.has(key)) return;
    warnedOnce.add(key);
    if (warnedOnce.size > 500) warnedOnce.delete(warnedOnce.values().next().value);
    console.warn(`[wi-service ${rootId}] ${message}`);
  }
  function refuse(handler, name, event) {
    unknownDocRefused += 1;
    warnOnce(`${handler}:${name || "(none)"}`, `refused ${event?.event_type ?? "?"} for doc ${name || "(none)"}: not under ${root}`);
  }
  const top = express();
  top.use(express.json({ limit: "5mb" }));

  const docs = new Map();   // name -> { svc, dir }
  let topServer;
  const SESSION_ID = randomUUID();   // server lifetime; stamped on UI emits for tracing
  const subs = [];          // bus subscription handles (stopped on shutdown)
  const processedKeys = new Set();   // in-process command idempotency (at-least-once dedupe)

  function docDir(name) { return resolve(root, name); }
  function isExistingDoc(name) {
    return DOC_NAME.test(name) && existsSync(join(docDir(name), "versions.json"));
  }

  // Retirement tombstone (#189): `retired_at` stamped on versions.json by DELETE /api/docs/:doc.
  // SOFT retire, deliberately: this engine's versions are write-once (INV-4) and the fork model
  // promises "nothing is removed" (AC-22), so retiring must not shred a lineage that evidence and
  // audits may still point at — the doc leaves every LIVE surface (listing, /d/ routes, the UI
  // emit bridge, command materialization) while its files stay on disk, readable by an operator
  // and re-listable via ?includeRetired. Reads the manifest per call (same posture as listDocs);
  // an unreadable/absent manifest is simply "not retired" — the existing unknown-doc paths answer.
  // @returns {{retired_at:string}|null}
  function retiredInfo(name) {
    if (!DOC_NAME.test(name)) return null; // also keeps arbitrary path segments away from disk
    try {
      const m = loadManifest(docDir(name));
      return manifestRetired(m) ? { retired_at: m.retired_at } : null;
    } catch { return null; }
  }

  // Outbox drain (#198): if a pending marker exists, emit doc.retired and clear the marker.
  // At-least-once: the consumer (crew's ledger sweep) handles replay dedupe. Returns the
  // event_id on a successful emit, undefined if the marker was absent or the emit failed
  // (bus still down — marker left for next boot/retry).
  async function drainPendingRetireEvent(name) {
    const pendingPath = join(docDir(name), PENDING_RETIRE_EVENT);
    if (!existsSync(pendingPath)) return undefined;
    try {
      const pending = JSON.parse(readFileSync(pendingPath, "utf-8"));
      const { event_id } = await serviceEmit(name)("wicked.interactive.doc.retired", {
        retired_at: pending.retired_at, kind: pending.kind, versions: pending.versions,
      });
      try { rmSync(pendingPath); } catch { /* best-effort clear */ }
      return event_id;
    } catch { return undefined; }
  }

  // Boot-time drain: scan all doc dirs for surviving markers and emit them.
  async function drainAllPendingRetireEvents() {
    for (const entry of (existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [])) {
      if (!entry.isDirectory() || !DOC_NAME.test(entry.name)) continue;
      if (!existsSync(join(docDir(entry.name), PENDING_RETIRE_EVENT))) continue;
      try { await drainPendingRetireEvent(entry.name); } catch { /* individual failures don't block boot */ }
    }
  }

  // ── Browser SSE bridge (down) ─────────────────────────────────────────────
  // One stream of bus envelopes (replaces the old per-doc + cross-doc SSE streams). The frontend
  // routes on event_type and filters on payload.document_id. 15s heartbeat keeps proxies +
  // any downstream watchdog warm; setNoDelay defeats Nagle on the tiny comment frames.
  const sseClients = new Set();
  function bridgeSend(event) {
    const frame = `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) { try { res.write(frame); } catch { /* dead socket; close handler clears */ } }
  }
  top.get("/api/events", (req, res) => {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.flushHeaders?.();
    res.socket?.setNoDelay(true);
    res.write("event: ready\ndata: {}\n\n");
    sseClients.add(res);
    const heartbeat = setInterval(() => { try { res.write(`: ping ${Date.now()}\n\n`); } catch { /* cleared on close */ } }, 15_000);
    const cleanup = () => { clearInterval(heartbeat); sseClients.delete(res); };
    req.on("close", cleanup);
    res.on("close", cleanup);
  });

  // The service emit, bound to a doc's identity. Stamps document_id + producer so the
  // ownership table + loop-safety (consumers drop their own producer) hold.
  function serviceEmit(documentId) {
    // Additive project enrichment (DES-PROJECT-001 §2.3): a doc bound to a crew project carries
    // its `project_id` on every service-emitted payload (version.created, export.generated, …).
    // The breadcrumb is the doc-side hint — advisory, read per emit (docs emit rarely); an
    // unbound doc's payloads are byte-identical to before this field existed.
    //
    // DERIVED, never caller-supplied: the binding is a fact about the DOC, so a payload's own
    // project_id is dropped — bound docs get the breadcrumb's id (applied after the spread so it
    // cannot be overridden), unbound docs carry none. Anything else would let one emit site
    // forge attribution into another project's activity feed.
    return (type, payload, correlationId) => {
      const projectId = projectIdFor(docDir(documentId));
      const enriched = { document_id: documentId, ...payload };
      delete enriched.project_id;
      if (projectId) enriched.project_id = projectId;
      return emitEvent(type, enriched, { producer: PRODUCERS.SERVICE, correlationId });
    };
  }

  // Retired-doc gate for every per-doc route (#189), registered BEFORE any doc app is mounted
  // (mounts happen at bootstrap/request time, always after construction) so it fires first for
  // docs retired in this process AND for tombstones already on disk at boot. 410 Gone with a JSON
  // body — a service refusal that says WHY, never Express's route-missing text (the exact failure
  // mode the issue pinned).
  top.use("/d/:doc", (req, res, next) => {
    const name = String(req.params.doc || "");
    // A mounted doc is live by construction (mountDoc refuses retired docs and retirement
    // unmounts) — skip the manifest read on the hot path and only hit disk for unmounted names.
    if (docs.has(name)) return next();
    const tomb = retiredInfo(name);
    if (tomb) return res.status(410).json({ error: "doc retired", document_id: req.params.doc, retired_at: tomb.retired_at });
    next();
  });

  async function mountDoc(name) {
    if (docs.has(name)) return docs.get(name);
    if (!isExistingDoc(name)) throw new Error(`unknown or invalid doc: ${name}`);
    if (retiredInfo(name)) throw new Error(`doc retired: ${name}`);
    const dir = docDir(name);
    const svc = createServer({ dir, documentId: name, emit: serviceEmit(name), feedbackReceipts: true, frontendDir: null, standalone, recorder, ...(themeCheck ? { themeCheck } : {}) });
    top.use(`/d/${name}`, svc.app);
    docs.set(name, { svc, dir });
    return docs.get(name);
  }

  // Retired docs are EXCLUDED by default (#189) — the tombstone's whole point is leaving the
  // picker — with `includeRetired` as the audit escape hatch; a retired row carries
  // `retired: true, retired_at` so a client can render it as history, while live rows stay
  // byte-identical to before retirement existed.
  function listDocs({ includeRetired = false } = {}) {
    const out = [];
    for (const entry of (existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [])) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (!DOC_NAME.test(name)) continue;
      const v = join(docDir(name), "versions.json");
      if (!existsSync(v)) continue;
      try {
        const m = JSON.parse(readFileSync(v, "utf-8"));
        if (manifestRetired(m) && !includeRetired) continue;
        // The current version's age: a side version is newer in the list but changes nothing of the document.
        const last = m.versions.find((v) => v.version === m.head) || {};
        out.push({
          name, kind: m.kind || "doc", ...(m.style ? { style: m.style } : {}),
          ...(typeof m.artifact_kind === "string" && ARTIFACT_KIND.test(m.artifact_kind) ? { artifact_kind: m.artifact_kind } : {}),
          head: m.head, versions: m.versions.length, updated_at: last.created_at || null,
          ...(manifestRetired(m) ? { retired: true, retired_at: m.retired_at } : {}),
        });
      } catch { /* skip malformed */ }
    }
    return out.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  }

  // ── Bus handlers ──────────────────────────────────────────────────────────
  // Bridge: fan every event to SSE clients, and persist chat/status to the doc transcript
  // (single logger, so no double-logging). Best-effort — never throws into the subscribe loop.
  // Last durably-appended status text per doc (#160): crew HEARTBEATS its narration on an
  // interval to keep the liveness window fed, so identical consecutive status.posted frames are
  // a pulse, not new conversation — the SSE bridge above still relays every frame (the canvas
  // indicator stays live), but the transcript and thread record each narration once. In-memory
  // on purpose: a restart forgetting the last line costs at most one duplicate entry.
  const lastStatusText = new Map();
  // Last FULL status frame per doc (#165) — pulses included, unlike the transcript above. A
  // remounting frontend (nav back / reload mid-build) reads it via GET /api/docs/:doc/activity
  // to rehydrate the working indicator instead of waiting for the next bus frame. In-memory on
  // purpose (same contract as lastStatusText): a restart forgetting it degrades to the crew-run
  // probe below, never to a wrong answer.
  const lastStatus = new Map();
  function onBridge(event) {
    // Guard BEFORE the fan-out (review F6): a foreign root's frame must reach neither this
    // bridge's SSE clients nor its transcript writer (which would ENOENT under the wrong root
    // while the owning bridge never gets the line — the "thread forgets" half of #210/#278).
    const name = event.payload?.document_id;
    if (!name || !DOC_NAME.test(name) || !isExistingDoc(name)) { refuse("bridge", name, event); return; }
    bridgeSend(event);
    const dir = docDir(name);
    try {
      if (event.event_type === "wicked.interactive.chat.posted") {
        appendConversation(dir, { role: event.payload.role, text: event.payload.text });
        lastStatusText.delete(name); // real conversation separates status repeats
      } else if (event.event_type === "wicked.interactive.status.posted") {
        const { message, question, state } = event.payload;
        lastStatus.set(name, {
          state: state ?? null,
          message: message ?? null,
          question: question ?? null,
          options: Array.isArray(event.payload.options) ? event.payload.options : [],
          request_id: event.payload.request_id ?? null,
          at: typeof event.payload.ts === "string" ? event.payload.ts : new Date().toISOString(),
        });
        // Bounded like lastStatusText: evict oldest past 500 docs (insertion order is Map order).
        if (lastStatus.size > 500) lastStatus.delete(lastStatus.keys().next().value);
        // 'working' statuses are the run's PULSE (#164) — they render in the live indicator via
        // SSE and never enter the durable transcript; only major transitions (pickup, questions,
        // errors, completion) are conversation.
        if (state === "working") return;
        const text = question || message;
        if (text && lastStatusText.get(name) !== text) {
          appendConversation(dir, { role: "agent", text, state });
          lastStatusText.set(name, text);
          // Bounded (Copilot): evict oldest past 500 docs — insertion order is Map order.
          if (lastStatusText.size > 500) {
            lastStatusText.delete(lastStatusText.keys().next().value);
          }
        }
      }
    } catch (e) {
      // Best-effort, but no longer silent (DES §5 ":615"): an OWN-root transcript write that fails
      // warns once per doc — the foreign-root ENOENT that used to land here is closed by the guard.
      warnOnce(`transcript:${name}`, `transcript write failed for doc ${name}: ${e?.message ?? e}`);
    }
  }

  // Commands: materialize state. Drops our own facts (loop safety) and non-command types.
  // Throwing propagates to the subscribe loop -> retry -> DLQ.
  async function onCommand(event) {
    if (event.producer_id === PRODUCERS.SERVICE) return;
    if (!COMMAND_TYPES.has(event.event_type)) return;
    const key = event.idempotency_key;
    if (key && processedKeys.has(key)) return;
    const name = event.payload?.document_id;
    if (!name || !DOC_NAME.test(name)) { refuse("commands", name, event); return; }
    if (retiredInfo(name)) return;  // retired doc (#189) — the tombstone is final; ack, don't DLQ
    let entry = docs.get(name);
    if (!entry && isExistingDoc(name)) entry = await mountDoc(name);
    // Unknown doc: nothing to materialize against HERE — the doc belongs to another bridge's root
    // (or nowhere). Ack loudly (counter + warn), never silently: the silent ack is how bridge B
    // "ate" root A's demo.requested (F-RC1-120). Not thrown — a retry/DLQ cannot make it ours.
    if (!entry) { refuse("commands", name, event); return; }
    await entry.svc.runCommand(event);
    if (key) processedKeys.add(key);
  }

  // ── Top-level endpoints ─────────────────────────────────────────────────────
  // Identity probe (ADR-0022): says WHICH instance this is (the docs root it serves) so a
  // launching agent can tell "my bridge is already up" from "someone else is on this port".
  // `plugin` = this bridge's per-root bus identity; `unknown_doc_refused` = frames for docs not
  // under this root that were refused (≥ 1 is expected wherever two roots share a bus).
  top.get("/api/health", (_req, res) => res.json({
    ok: true, root, pid: process.pid, port: topServer?.port ?? null,
    plugin: PLUGIN, unknown_doc_refused: unknownDocRefused,
    // What a landing may ask for, so a sender can tell this service from an older one that would ignore it.
    landing: { if_moved: ["aside"] },
  }));
  // Crew projects for the creation wizard's picker (#162): docs must be project-bound to route
  // through the governed crew, and the ONLY place a browser user can bind is at creation. Proxied
  // here (same-origin) because the frontend cannot call the crew API cross-origin. `available:
  // false` (crew down/absent) renders the wizard without a picker — the assist-only path.
  // `null` when WICKED_CREW_API is unset (R-L7-a): every consumer below fails closed and names
  // the variable — no hidden loopback default, so a bridge nobody pointed at a daemon never
  // talks to whatever sits on the default port.
  const crewApiBase = () => { const b = resolveCrewApi(); return b ? b.replace(/\/+$/, "") : null; };
  top.get("/api/crew/projects", async (_req, res) => {
    const base = crewApiBase();
    if (!base) return res.json({ available: false, projects: [], reason: "WICKED_CREW_API unset" });
    try {
      const r = await fetch(`${base}/api/v1/projects`, { signal: AbortSignal.timeout(750) });
      if (!r.ok) return res.json({ available: false, projects: [] });
      const body = await r.json();
      const projects = (body.projects || [])
        .filter((p) => p.status !== "archived" && p.id !== "default")
        .map((p) => ({ id: p.id, name: p.name }));
      return res.json({ available: true, projects });
    } catch {
      return res.json({ available: false, projects: [] });
    }
  });
  // Create a project from the wizard (#167). The picker can only bind to projects that already
  // exist, so a first-run user with an empty crew had nowhere to file a doc. Pure passthrough —
  // crew stays the authority on the id, the name rules, and the lifecycle; we mint nothing and
  // forward its refusal verbatim so the wizard can show the real reason.
  top.post("/api/crew/projects", async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "a project name is required" });
    const base = crewApiBase();
    if (!base) return res.status(503).json({ error: NO_CREW_API });
    try {
      const r = await fetch(`${base}/api/v1/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(750),
      });
      const body = await r.json().catch(() => ({}));
      // A 4xx is crew judging the REQUEST (bad name, duplicate) — keep its status so the user
      // sees "you" not "us"; anything else is crew failing, which is a 502 from here.
      if (!r.ok) {
        const status = r.status >= 400 && r.status < 500 ? r.status : 502;
        return res.status(status).json({ error: body.error || `crew rejected the project (${r.status})` });
      }
      const project = body.project || body;
      if (!project?.id) return res.status(502).json({ error: "crew returned no project id" });
      return res.json({ id: project.id, name: project.name || name });
    } catch {
      return res.status(502).json({ error: "crew is unreachable — create the doc without a project, or start crew" });
    }
  });
  // Doc build activity (#165): is a build in flight for this doc? A frontend that remounts
  // mid-build (nav back, reload, new tab) asks this on doc open and rehydrates the working
  // indicator instead of waiting for the next bus frame. Two additive sources:
  //  • the last status.posted frame this service bridged (lastStatus — pulses included), and
  //  • crew's run list: the doc→run association is the problem-statement marker BOTH crew
  //    seams stamp verbatim (`the wicked-interactive document "<name>"` — draft-events.ts /
  //    edit-events.ts), scanned for a run in a non-terminal state.
  // Crew down/absent/slow degrades to the status snapshot alone — never an error (same silent
  // contract as GET /api/crew/projects): this read happens on every doc open.
  const RUN_ACTIVE_STATUSES = new Set(["planning", "distributing", "executing", "awaiting_human"]);
  const PULSE_FRESH_MS = 60_000; // crew heartbeats narration every ≤15s — a fresh pulse means live work
  // Shared by GET /api/docs/:doc/activity and DELETE /api/docs/:doc (the in-flight gate, #189).
  async function activityFor(name) {
    const status = lastStatus.get(name) || null;
    let run = null;
    const base = crewApiBase();
    if (base) {   // unset ⇒ the probe is skipped outright (run: null), never dialed at a default
      try {
        const r = await fetch(`${base}/api/v1/runs`, { signal: AbortSignal.timeout(750) });
        if (r.ok) {
          const body = await r.json();
          const marker = `the wicked-interactive document "${name}"`;
          const hit = (body.runs || []).find((v) =>
            typeof v?.session?.problem === "string" && v.session.problem.includes(marker) &&
            RUN_ACTIVE_STATUSES.has(v.session.status));
          if (hit) run = { id: hit.session.id, workflow_id: hit.session.workflow_id, status: hit.session.status };
        }
      } catch { /* crew unreachable — the status snapshot is still the honest answer */ }
    }
    // Active = crew reports a live run, OR the last pulse is fresh (covers the assist-skill
    // answerer, which has no crew run, and a crew API the service can't reach).
    const at = status ? Date.parse(status.at) : NaN;
    const pulseFresh = !!status && status.state === "working" &&
      Number.isFinite(at) && Date.now() - at < PULSE_FRESH_MS;
    return { active: !!run || pulseFresh, status, run };
  }
  top.get("/api/docs/:doc/activity", async (req, res) => {
    const name = String(req.params.doc || "");
    if (!docs.has(name) && !isExistingDoc(name)) return res.status(404).json({ error: "unknown doc" });
    const tomb = retiredInfo(name);
    if (tomb) return res.status(410).json({ error: "doc retired", document_id: name, retired_at: tomb.retired_at });
    res.json({ document_id: name, ...(await activityFor(name)) });
  });
  // The running instances the UI's project switcher can jump between (ADR-0025 follow-up). Live
  // pids only; the current root is flagged + sorted first. Each `serve` registers itself on start.
  top.get("/api/projects", (_req, res) => {
    const here = resolve(root);
    const projects = listInstances({ isAlive: pidAlive })
      .map((i) => ({ root: i.root, name: i.name, port: i.port, version: i.version,
        url: `http://localhost:${i.port}/`, current: resolve(i.root) === here }))
      .sort((a, b) => (a.current === b.current ? a.name.localeCompare(b.name) : a.current ? -1 : 1));
    res.json({ root: here, projects });
  });
  top.get("/api/preflight", async (_req, res) => res.json(await preflightWithCrew({ recorderStatus })));

  // Provision the demo recorder's browser on demand (F-RECON-012): the bundled Playwright CLI
  // downloads the headless shell + ffmpeg into Playwright's cache. Blocks for the download
  // (minutes on a slow link — a local bridge, so the caller waits), answers the fresh presence
  // snapshot, or the typed 503 when it could not be provisioned. Forces the install regardless
  // of WI_RECORDER_AUTO_INSTALL: an explicit request IS the operator's consent.
  top.post("/api/demo/browser/install", async (req, res) => {
    const headless = req.body?.headless !== false;
    try {
      const status = await ensureRecorderBrowser({ headless, autoInstall: true, status: recorderStatus, ...(recorder.install ? { install: (o) => recorder.install(o) } : {}) });
      res.json({ ok: true, ...status });
    } catch (e) {
      res.status(503).json(recorderErrorPayload(e));
    }
  });
  top.get("/api/docs", (req, res) => {
    const includeRetired = ["1", "true"].includes(String(req.query?.includeRetired ?? "").toLowerCase());
    res.json(listDocs({ includeRetired }));
  });

  // Retire a doc (#189): the unmake half of POST /api/docs. SOFT retire — see retiredInfo() for
  // why hard deletion is the wrong verb for this engine (write-once versions, INV-4/AC-22): the
  // tombstone lands in versions.json, the doc leaves the default listing and every live surface,
  // the lineage stays on disk for audit, and the name stays reserved (a recreated "q3-report"
  // silently inheriting an old doc's audit trail would be worse than a 409).
  //
  // In-flight work (issue decision, spelled out so a client can say it out loud): REFUSE with the
  // reason — 409 carrying the same {status, run} shape as GET /api/docs/:doc/activity. Cancel-then-
  // delete would put this bridge in the business of killing crew runs it doesn't own.
  //
  // Idempotent: retiring a retired doc is 200 with `already_retired: true` and the ORIGINAL
  // retired_at (no second event). Unknown or invalid name: 404, JSON body.
  top.delete("/api/docs/:doc", async (req, res) => {
    const name = String(req.params.doc || "");
    if (!isExistingDoc(name)) return res.status(404).json({ error: "unknown doc" });

    const answer = (m, { already, event_id } = {}) => res.json({
      name, kind: m.kind || "doc", retired: true, already_retired: !!already,
      retired_at: m.retired_at, head: m.head, versions: m.versions.length,
      ...(event_id != null ? { event_id } : {}),
    });

    try {
      if (retiredInfo(name)) {
        const m = loadManifest(docDir(name));
        const event_id = await drainPendingRetireEvent(name);
        return answer(m, { already: true, ...(event_id != null ? { event_id } : {}) });
      }

      const activity = await activityFor(name);
      if (activity.active) {
        return res.status(409).json({
          error: "doc has a build in flight — wait for it to finish (or cancel the run in crew), then retire",
          document_id: name, active: true, run: activity.run, status: activity.status,
        });
      }

      // Serialize the tombstone write on the doc's FIFO (ADR-0007) so it can't race a
      // materializing command's manifest read-modify-write.
      let entry = docs.get(name);
      if (!entry) {
        try { entry = await mountDoc(name); }
        catch (e) {
          // Lost a concurrent retire race: the tombstone landed while this request sat in the
          // activity read (mountDoc refuses retired docs), so the doc is already unmounted.
          // Idempotency is the wire promise — answer the same 200 {already_retired:true} any
          // other repeat gets, with the original timestamp. Anything else rethrows to the 500.
          if (retiredInfo(name)) {
            const m = loadManifest(docDir(name));
            const event_id = await drainPendingRetireEvent(name);
            return answer(m, { already: true, ...(event_id != null ? { event_id } : {}) });
          }
          throw e;
        }
      }
      const outcome = await entry.svc.enqueue(() => {
        const { manifest, retired_at, already } = retireManifest(loadManifest(docDir(name)));
        if (!already) {
          saveManifest(docDir(name), manifest);
          // Outbox marker written atomically beside the tombstone (#198): if the emit below
          // fails or the process dies, a surviving marker triggers re-emit on repeat DELETE
          // or next boot — at-least-once, consumer dedupes.
          atomicWrite(
            join(docDir(name), PENDING_RETIRE_EVENT),
            JSON.stringify({ retired_at, kind: manifest.kind || "doc", versions: manifest.versions.length })
          );
        }
        return { manifest, retired_at, already };
      });

      // Off every live surface: the /d/:doc gate answers 410 from here on (the mounted app stays
      // in the express stack but is unreachable behind it); the maps forget the doc.
      docs.delete(name);
      lastStatus.delete(name);
      lastStatusText.delete(name);

      let event_id;
      if (!outcome.already) {
        // The observable unmake fact (project_id enriched for bound docs, like every service emit)
        // — crew cleans its draft ledger on it; open canvases learn the doc is gone.
        ({ event_id } = await serviceEmit(name)("wicked.interactive.doc.retired", {
          retired_at: outcome.retired_at, kind: outcome.manifest.kind || "doc", versions: outcome.manifest.versions.length,
        }));
        // Emit confirmed: clear the outbox marker. A crash between the write above and here
        // leaves the marker for the next boot/retry to drain (at-least-once, consumer dedupes).
        try { rmSync(join(docDir(name), PENDING_RETIRE_EVENT)); } catch { /* best-effort */ }
      }
      return answer(outcome.manifest, { already: outcome.already, event_id });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  });

  // Studio origin (DES-MERGE-001 §7.13). The shell is retired, so GET / redirects to the merged
  // studio app — and the bridge owns .wi-serve.json, so crew records the origin it serves that
  // app from THROUGH here, on start or when it adopts an already-running bridge. Loopback-only:
  // the redirect target is a local trust decision, not one any reachable client gets to make.
  top.get("/api/studio-origin", (_req, res) => res.json({ studio_origin: readStudioOrigin(root) }));
  top.post("/api/studio-origin", (req, res) => {
    if (!isLocalRequest(req)) return res.status(403).json({ error: "local only" });
    const wanted = normalizeOrigin(req.body?.origin);
    if (!wanted) return res.status(400).json({ error: "origin must be an http(s) URL" });
    const stored = recordStudioOrigin(root, wanted);
    if (!stored) return res.status(409).json({ error: `no ${LOCK_NAME} to record into — is this bridge serving a writable root?` });
    res.json({ ok: true, studio_origin: stored });
  });

  // UI emit bridge (up): the browser may only originate the whitelisted intent events. We
  // enrich with the UI producer + a fresh correlation id (per user action) + session id.
  top.post("/api/events", async (req, res) => {
    const type = String(req.body?.event_type || "");
    const payload = req.body?.payload || {};
    if (!isKnownType(type)) return res.status(400).json({ error: `unknown event type: ${type}` });
    if (!uiEmittable(type)) return res.status(403).json({ error: `not a UI-emittable event: ${type}` });
    const name = String(payload.document_id || "");
    if (!docs.has(name) && !isExistingDoc(name)) return res.status(404).json({ error: "unknown doc" });
    const tomb = retiredInfo(name);
    if (tomb) return res.status(410).json({ error: "doc retired", document_id: name, retired_at: tomb.retired_at });
    // Demo (re-)record gate (F-RECON-012 / F-RECON-014): refuse, with the typed reason, what
    // would only replay a known failure. (a) A recording is in flight for this doc → 409 — a
    // second click must not queue an identical run. (b) The recorder's browser is missing and
    // auto-install is OFF → 503 `recorder_browser_missing` with the one-line remedy, instead of a
    // 200 that fails seconds later on the thread. With auto-install on, the request is accepted
    // and the materializer provisions the browser first (progress narrated on the thread).
    if (type === "wicked.interactive.demo.requested") {
      let entry = docs.get(name);
      if (!entry) { try { entry = await mountDoc(name); } catch (e) { return res.status(400).json({ error: e.message }); } }
      const st = entry.svc.demoStatus();
      if (st.in_flight) {
        const err = new RecorderError(RECORDER_ERROR_CODES.IN_FLIGHT,
          `a recording is already ${st.state} for ${name} (since ${st.since}) — wait for it to finish or fail, then Re-record.`,
          { remedy: "wait for the current recording to finish", state: st.state, started_at: st.started_at });
        err.retryable = true;   // the one recorder condition that clears by itself
        return res.status(409).json({ ...recorderErrorPayload(err), document_id: name });
      }
      const browser = await recorderStatus({ headless: payload.headless !== false });
      if (!browser.ok && !recorderAutoInstall()) {
        return res.status(503).json({ ...recorderErrorPayload(missingBrowserError(browser)), document_id: name, auto_install: false });
      }
    }
    // The version under review (EP-I1): a review is about one version, so review.requested always
    // carries it. Omitted → the doc's head at request time (what the operator is looking at); given
    // (null included) → it must be an integer version in this doc's lineage, else 400, nothing emitted.
    let reviewVersion;
    if (type === "wicked.interactive.review.requested") {
      let manifest;
      try { manifest = loadManifest(docDir(name)); } catch (e) { return res.status(404).json({ error: e.message }); }
      if (!Object.prototype.hasOwnProperty.call(payload, "version")) {
        reviewVersion = manifest.head;
      } else if (Number.isInteger(payload.version) && manifest.versions.some((v) => v.version === payload.version)) {
        reviewVersion = payload.version;
      } else {
        return res.status(400).json({ error: `version ${JSON.stringify(payload.version)} is not a version of ${name}` });
      }
    }
    try {
      const correlationId = randomUUID();
      // Same additive enrichment as serviceEmit: UI-originated events (feedback.submitted, …)
      // for a project-bound doc carry its project_id (DES-PROJECT-001 §2.3). DERIVED ONLY — a
      // browser-supplied project_id is dropped, bound or not, so a client cannot spoof a doc
      // into (or out of) a project's activity feed; the breadcrumb is the one source.
      const projectId = projectIdFor(docDir(name));
      const enriched = { ...payload };
      delete enriched.project_id;
      if (projectId) enriched.project_id = projectId;
      if (reviewVersion !== undefined) enriched.version = reviewVersion;
      const { event_id } = await emitEvent(type, enriched, { producer: PRODUCERS.UI, correlationId, sessionId: SESSION_ID });
      res.json({
        ok: true, event_id, correlation_id: correlationId,
        ...(type === "wicked.interactive.feedback.submitted" ? { feedback_receipt: true } : {}),
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  top.post("/api/docs", async (req, res) => {
    const raw = req.body?.name;
    const kind = String(req.body?.kind || "").toLowerCase();
    const fromSource = kind === "source";
    const isDemo = kind === "demo";
    const sourcePaths = (Array.isArray(req.body?.source_paths) ? req.body.source_paths : [])
      .map((s) => String(s).trim()).filter(Boolean);
    const brief = String(req.body?.brief ?? "").trim();
    const demoUrl = String(req.body?.url ?? "").trim();
    const style = ["web", "ppt", "brochure", "doc"].includes(req.body?.style) ? req.body.style : null;
    const artifactKind = req.body?.artifact_kind;
    if (artifactKind !== undefined && (isDemo || typeof artifactKind !== "string" || !ARTIFACT_KIND.test(artifactKind))) {
      return res.status(400).json({ error: "artifact_kind must name an editor kind on an ordinary document" });
    }
    const name = DOC_NAME.test(raw) ? raw : slugify(raw);
    if (!name || !DOC_NAME.test(name)) return res.status(400).json({ error: "valid name required (lowercase letters, digits, hyphens; up to 64 chars)" });
    if (isExistingDoc(name)) {
      // A retired name stays reserved (#189): its tombstoned lineage still answers to this name,
      // and a fresh doc silently inheriting an old audit trail would be a lie. Distinct message
      // so a client can explain WHICH kind of taken this is.
      if (retiredInfo(name)) return res.status(409).json({ error: "doc name is retired — its tombstoned lineage keeps the name reserved", name, retired: true });
      return res.status(409).json({ error: "doc already exists", name });
    }

    // Optional crew-project binding (DES-PROJECT-001 §2.3): registration is the AUTHORITY and it
    // happens FIRST — a doc that cannot be filed (unknown/archived project, no daemon reachable)
    // is a loud error with NO doc created, never a queued intent. A membership that briefly
    // predates its doc dir is fine by contract (members may predate what they point to); the
    // reverse — a doc the caller believes is filed but isn't — is the failure §2.2 forbids.
    // No `project` field ⇒ none of this runs: the offline solo-creator loop is untouched.
    const projectId = String(req.body?.project ?? "").trim();
    // Binds through here so BOTH creation branches share one contract: the dir must exist for
    // the breadcrumb, but a FAILED bind must leave no trace — the dir is removed again when
    // this call (not a later step) created it. "Nothing created on a refused bind" is literal.
    const bindProject = projectId
      ? async (dir, title) => {
          const existed = existsSync(dir);
          mkdirSync(dir, { recursive: true });
          try {
            await bindDocToProject({ dir, docName: name, projectId, meta: { title } });
          } catch (e) {
            if (!existed) rmSync(dir, { recursive: true, force: true });
            throw e;
          }
          return { project_id: projectId };
        }
      : null;
    if (bindProject) {
      // Validate reachability + attachability up-front (cheap GET) so the create fails BEFORE
      // any disk write when the binding can never succeed.
      try {
        const { assertProjectAttachable, resolveCrewApi } = await import("./project.js");
        await assertProjectAttachable(resolveCrewApi(), projectId);
      } catch (e) {
        return res.status(502).json({ error: e.message });
      }
    }

    // Demo (ADR-0018): seed a placeholder storyboard v0, emit wicked.interactive.doc.created(kind:demo).
    // The agent explores the app, authors demo.spec.mjs, then emits wicked.interactive.demo.requested.
    if (isDemo) {
      let u;
      try { u = new URL(demoUrl); } catch { return res.status(400).json({ error: "a valid http(s) url is required for a demo" }); }
      if (u.protocol !== "http:" && u.protocol !== "https:") return res.status(400).json({ error: "demo url must be http or https" });
      try {
        const dir = docDir(name);
        // Registration precedes any doc content; bindProject owns the dir lifecycle (creates it
        // for the breadcrumb, removes it again on a refused bind).
        const bound = bindProject ? await bindProject(dir, name) : null;
        initWorkspace(dir, demoPlaceholder(name, demoUrl, brief), { kind: "demo" });
        await mountDoc(name);
        // Seed the user's brief as the first conversation entry, exactly as the "from my content"
        // path below does — a demo thread used to restore with no trace of what was asked (#210).
        if (brief) appendConversation(dir, { role: "user", text: brief });
        await emitEvent("wicked.interactive.doc.created", { document_id: name, kind: "demo", url: demoUrl, brief, ...(bound ?? {}) }, { producer: PRODUCERS.SERVICE });
        return res.json({ name, head: 0, kind: "demo", learning: true, ...(bound ?? {}) });
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }

    // "From my content" (ADR-0010): seed a placeholder v0, emit wicked.interactive.doc.created(kind:source).
    // The agent indexes the source(s)/brief and emits wicked.interactive.draft.completed with the first draft.
    if (fromSource && sourcePaths.length === 0 && !brief) return res.status(400).json({ error: "add at least one source path or a brief" });
    const html = fromSource
      ? (String(req.body?.html ?? "") || generationPlaceholder(name, sourcePaths, brief))
      : String(req.body?.html ?? "");
    if (!fromSource && !html.trim()) return res.status(400).json({ error: "html required" });

    try {
      const dir = docDir(name);
      // Registration (the authority) precedes content; bindProject owns the dir lifecycle.
      const bound = bindProject ? await bindProject(dir, name) : null;
      // The requested output format is recorded on the manifest (F-050): the exporter reads it
      // so a brochure / doc / web page is never paginated as a slide deck, and a ppt IS one.
      initWorkspace(dir, html, { style, artifactKind });
      await mountDoc(name);
      // Seed the original ask as the first conversation entry — the durable "intent" the Intent
      // review (semantic-reviewer) checks the current version against. Best-effort.
      if (brief) appendConversation(dir, { role: "user", text: brief });
      const docKind = fromSource ? "source" : (kind || "html");
      await emitEvent("wicked.interactive.doc.created",
        { document_id: name, kind: docKind, ...(fromSource ? { source_paths: sourcePaths, brief } : {}), ...(style ? { style } : {}), ...(bound ?? {}) },
        { producer: PRODUCERS.SERVICE });
      res.json({ name, head: 0, ...(artifactKind ? { artifact_kind: artifactKind } : {}), ...(fromSource ? { generating: true } : {}), ...(bound ?? {}) });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // Mount docs already on disk so their routes are live from the first request.
  async function bootstrap() {
    for (const entry of (existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [])) {
      // Tombstoned docs stay unmounted (#189) — the /d/:doc gate would 410 them anyway.
      if (entry.isDirectory() && isExistingDoc(entry.name) && !retiredInfo(entry.name)) await mountDoc(entry.name);
    }
  }

  // Where a `?doc=` bookmark lands in the merged app: a project-bound doc has a home in studio's
  // route map (DES-MERGE-001 §1.5); an unbound (or unknown) one lands on the board.
  function studioPathFor(doc) {
    const name = String(doc ?? "");
    if (!DOC_NAME.test(name) || !isExistingDoc(name) || retiredInfo(name)) return "/";
    const projectId = projectIdFor(docDir(name));
    return projectId ? `/p/${encodeURIComponent(projectId)}/document/${encodeURIComponent(name)}` : "/";
  }

  // The root, mounted LAST so /api/* and /d/* take precedence. API-only by default
  // (DES-MERGE-001 §6.4/§7.13): GET / redirects to the studio origin recorded in the lockfile,
  // and with none recorded it says so in plain words rather than 404ing at someone who wanted a
  // UI. --standalone restores the retired SPA shell for development.
  if (standalone) {
    const staticDir = frontendDir || resolve(HERE, "../../frontend/dist");
    if (existsSync(staticDir)) top.use(express.static(staticDir));
  } else {
    top.get("/", (req, res) => {
      res.set("Cache-Control", "no-store");   // never cache a hop to an origin that can move
      const origin = readStudioOrigin(root);
      if (!origin) return res.type("html").send(noStudioOriginPage(root));
      res.redirect(302, origin + studioPathFor(req.query?.doc));
    });
  }

  async function start(port = 0) {
    await bootstrap();
    busDb(); // fail-fast: open the bus before we accept traffic (ADR-0021)
    await drainAllPendingRetireEvents(); // recover any doc.retired lost to a previous crash (#198)
    // Two subscriptions on the one bus: the bridge (fan-out + transcript, best-effort) and
    // the command loop (materialize, retry+DLQ). cursor_init "latest" — live events only.
    // Plugin names are keyed by the served root (bridgeRootId) so two bridges on one bus db
    // hold two cursors each — never one shared cursor that the wrong bridge drains.
    console.log(`[wi-service] bus identity: ${rootId} (root ${root})`);
    subs.push(startSubscription({ plugin: PLUGIN.bridge, filter: ALL_FILTER, handler: onBridge, maxRetries: 0 }));
    subs.push(startSubscription({ plugin: PLUGIN.commands, filter: ALL_FILTER, handler: onCommand, maxRetries: 2 }));
    // Loopback only (#344): 127.0.0.1 + ::1 on one port, never every interface. A taken port
    // rejects with EADDRINUSE so the CLI can fall forward (ADR-0022).
    topServer = await listenLoopback(() => createHttpServer(top), port);
    return topServer.port;
  }
  async function stop() {
    for (const s of subs) { try { await s.stop(); } catch { /* already stopped */ } }
    subs.length = 0;
    for (const { svc } of docs.values()) { try { await svc.stop(); } catch { /* not listening */ } }
    if (topServer) await topServer.close();
    for (const res of sseClients) { try { res.end(); } catch {} }
    sseClients.clear();
    closeBus();
  }

  return {
    app: top, start, stop, mountDoc, listDocs, addresses: () => topServer?.addresses() ?? [], get docCount() { return docs.size; },
    plugin: PLUGIN, rootId, get unknownDocRefused() { return unknownDocRefused; },
  };
}
