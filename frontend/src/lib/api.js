// api.js — thin HTTP client (ADR-0019). Two shapes now:
//  • STATE-PLANE reads + synchronous artifact commands → doc-prefixed HTTP (apiPath).
//  • CONTROL-PLANE intent (feedback / chat / answer / sources / demo) → ONE bus emit via
//    POST /api/events (top-level). The service validates the UI whitelist + enriches the
//    envelope; the result fans back over the SSE bridge (useSse).

import { apiPath, docSrc, getCurrentDoc } from "./apiPath.js";

export const docUrl = (version) => docSrc(version);

async function jpost(path, body) {
  const r = await fetch(apiPath(path), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `request failed: ${path}`);
  return data;
}

// --- Control plane: emit a bus event (top-level POST /api/events, NEVER doc-prefixed).
// document_id is stamped from the current ?doc= so every payload routes to its workspace.
export async function postEvent(event_type, payload = {}) {
  const document_id = payload.document_id || getCurrentDoc();
  const r = await fetch("/api/events", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event_type, payload: { ...payload, document_id } }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `emit failed: ${event_type}`);
  return data;
}

// Intent helpers (what the browser is allowed to originate — the UI whitelist).
export const emitFeedback = (items, author) => postEvent("wicked.interactive.feedback.submitted", { items, ...(author ? { author } : {}) });
export const emitChat = (text, role = "user") => postEvent("wicked.interactive.chat.posted", { role, text });
export const emitAnswer = (requestId, answer) => postEvent("wicked.interactive.question.answered", { request_id: requestId, answer });
export const emitSourceAttached = (added) => postEvent("wicked.interactive.source.attached", { added });
export const emitSourceRemoved = (path) => postEvent("wicked.interactive.source.removed", { path });
export const emitDemoRecord = () => postEvent("wicked.interactive.demo.requested", {});
// Learn a theme from a live URL: the service grabs it to a PDF, the agent reads the design and
// re-themes the current doc. document_id is stamped by postEvent.
export const emitThemeFromUrl = (url) => postEvent("wicked.interactive.theme.requested", { url });
// Learn a theme from a LOCAL file (PDF/image) the agent reads in place — nothing uploads.
export const emitThemeFromFile = (path) => postEvent("wicked.interactive.theme.requested", { path });
// Run a review pass on the current version with the selected reviewers; the agent posts
// verdicts back as wicked.interactive.chat.posted (role: "review").
export const emitReviewRequested = (reviewers) => postEvent("wicked.interactive.review.requested", { reviewers });
// Heartbeat while the agent is working: nudge it to post a real status update (the UI fires
// this on a timer during the working state). The agent answers with wicked.interactive.status.posted.
export const emitStatusRequested = (reason) => postEvent("wicked.interactive.status.requested", { ts: Date.now(), ...(reason ? { reason } : {}) });

// --- State-plane reads (doc-prefixed) ---
export async function getVersions() {
  const r = await fetch(apiPath("/api/versions"));
  if (!r.ok) throw new Error("failed to load versions");
  return r.json();
}

export async function getConversation() {
  const r = await fetch(apiPath("/api/conversation"));
  if (!r.ok) return [];
  return r.json();
}

export async function getSources() {
  const r = await fetch(apiPath("/api/sources"));
  if (!r.ok) return { sources: [] };
  return r.json();
}

// The running instances the project switcher offers (top-level route, not doc-scoped).
export async function getProjects() {
  try { const r = await fetch("/api/projects"); return r.ok ? r.json() : { root: null, projects: [] }; }
  catch { return { root: null, projects: [] }; }
}

// Local path picker — lists a directory's entries so the user navigates instead of typing.
export async function browseFs(path) {
  const r = await fetch(apiPath(`/api/fs${path ? `?path=${encodeURIComponent(path)}` : ""}`));
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "couldn't read directory");
  return data;
}

// --- Synchronous artifact commands (doc-prefixed; each also emits its fact server-side) ---
export const postFork = (from) => jpost("/api/fork", { from });
// `allowRemote` lets a PDF export load remote content; without it the service contacts no host.
export const postExport = (version, format, { allowRemote = false } = {}) =>
  jpost("/api/export", { version, format, ...(allowRemote ? { allow_remote: true } : {}) });
// Convert a recorded version's video to an embeddable animated GIF (cached server-side).
export const postDemoGif = (version) => jpost("/api/demo/gif", { version });

// --- Multi-doc registry + install gate (top-level, NEVER prefixed) ---
export async function listDocs() {
  const r = await fetch("/api/docs");
  if (!r.ok) return [];
  return r.json();
}

// Doc build activity (#165): is a governed run / live build in flight for this doc? Called on
// doc open so a remount mid-build (nav back, reload, new tab) rehydrates the working indicator
// instead of waiting for the next SSE frame. Never throws — any failure reads as "nothing in
// flight" (the SSE stream self-heals on the next pulse anyway).
const NO_ACTIVITY = { active: false, status: null, run: null };
export async function getDocActivity() {
  const doc = getCurrentDoc();
  if (!doc) return NO_ACTIVITY;
  try {
    const r = await fetch(`/api/docs/${encodeURIComponent(doc)}/activity`);
    // await INSIDE the try — an unawaited r.json() would let a parse failure escape the catch.
    return r.ok ? await r.json() : NO_ACTIVITY;
  } catch { return NO_ACTIVITY; }
}

export async function getPreflight() {
  const r = await fetch("/api/preflight");
  if (!r.ok) return { ok: false, missing: [], required: {}, install_hint: null, unreachable: true };
  return r.json();
}

// meta: { kind: "blank"|"html"|"source"|"demo", sourcePaths?, brief?, url?, style? }.
export async function createDoc(name, html, meta = {}) {
  const body = { name, html };
  // Governed routing needs the binding for EVERY kind (#162): a blank doc's later structural
  // edits route through crew only if the doc is project-bound, not just brief-based drafts.
  if (meta.project) body.project = meta.project;
  if (meta.kind === "source") {
    body.kind = "source";
    body.source_paths = Array.isArray(meta.sourcePaths) ? meta.sourcePaths : [];
    body.brief = meta.brief || "";
    if (meta.style) body.style = meta.style;
  } else if (meta.kind === "demo") {
    body.kind = "demo";
    body.url = meta.url || "";
    body.brief = meta.brief || "";
  } else if (meta.style) {
    body.style = meta.style;
  }
  const r = await fetch("/api/docs", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "couldn't create doc");
  return data;
}

/** Crew projects for the creation wizard's picker (#162). `available:false` ⇒ no picker. */
export async function getCrewProjects() {
  const res = await fetch(`/api/crew/projects`);
  if (!res.ok) return { available: false, projects: [] };
  return res.json();
}

/** Create a crew project from the wizard (#167). Resolves to `{id, name}`, throws crew's reason. */
export async function createCrewProject(name) {
  const res = await fetch(`/api/crew/projects`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "couldn't create the project");
  return data;
}
