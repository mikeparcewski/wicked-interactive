// landing-digest.test.js — the bytes that land are the bytes the sender checked (`html_sha256`).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { initWorkspace } from "../src/service/workspace.js";
import { materializeDraft } from "../src/service/handlers.js";

const sha = (v) => createHash("sha256").update(v).digest("hex");
const DRAFT = "<section><h1>Investor Update</h1><p>Zahlen \u2013 geprüft.</p></section>";
const SCHEMA = JSON.parse(readFileSync(new URL("../src/service/event-schemas/wicked.interactive.draft.completed.json", import.meta.url), "utf-8"));

async function land(payload, { file = DRAFT } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wi-digest-"));
  try {
    initWorkspace(dir, "<h1>Before</h1>");
    const htmlPath = join(dir, "..", `${basename(dir)}-draft.html`);
    writeFileSync(htmlPath, file);
    const state = () => ({ files: readdirSync(dir).sort(), manifest: readFileSync(join(dir, "versions.json"), "utf-8") });
    const before = state();
    const events = [];
    const ctx = { documentId: "t1", emit: (type, p) => events.push({ type, payload: p }) };
    const out = await materializeDraft(dir, { ...(payload.html === undefined ? { html_path: htmlPath } : {}), ...payload }, ctx);
    const after = state();
    rmSync(htmlPath, { force: true });
    return { out, events, before, after, page: after.files.includes("_v1.html") ? readFileSync(join(dir, "_v1.html"), "utf-8") : null };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function assertRefused(r, code) {
  assert.deepEqual(r.after, r.before, "no version, no file, the manifest is byte-identical");
  assert.deepEqual(r.events.map((e) => e.type), ["wicked.interactive.status.posted"], "one sentence, no version.created");
  const p = r.events[0].payload;
  assert.equal(p.state, "error");
  assert.equal(p.code, code);
  assert.equal(p.retryable, false);
  assert.equal(p.run_id, "run-1", "the sender can tell which run was refused");
  assert.match(p.message, /was not landed: .+\. Nothing was changed\.$/);
}

test("the checked file lands", async () => {
  const r = await land({ html_sha256: sha(DRAFT), run_id: "run-1" });
  assert.equal(r.out.version, 1);
  assert.match(r.page, /Investor Update/);
});

test("a file changed after the check lands nothing, with and without expect_head", async () => {
  for (const extra of [{}, { expect_head: 0 }]) {
    const r = await land({ html_sha256: sha(DRAFT), run_id: "run-1", ...extra }, { file: `${DRAFT}<p>added later</p>` });
    assertRefused(r, "draft_bytes_changed");
  }
});

test("the raw bytes are compared: a byte that decodes to the same text is still another file", async () => {
  const other = Buffer.concat([Buffer.from("<h1>A"), Buffer.from([0xff]), Buffer.from("</h1>")]);
  const r = await land({ html_sha256: sha(other.toString("utf-8")), run_id: "run-1" }, { file: other });
  assertRefused(r, "draft_bytes_changed");
});

test("a digest that is none is refused, never read as absent", async () => {
  for (const bad of ["", "abc", sha(DRAFT).toUpperCase(), `${sha(DRAFT)}\n`, 7, {}, false]) {
    assertRefused(await land({ html_sha256: bad, run_id: "run-1" }), "invalid_landing");
  }
  assert.equal(new RegExp(SCHEMA.properties.html_sha256.pattern).test(sha(DRAFT)), true);
});

test("without a digest (an older crew, an agent) a draft lands as before", async () => {
  for (const extra of [{}, { html_sha256: null }]) assert.equal((await land({ run_id: "run-1", ...extra })).out.version, 1);
});

test("inline html is held to its digest too", async () => {
  assert.equal((await land({ html: DRAFT, html_sha256: sha(DRAFT), run_id: "run-1" })).out.version, 1);
  assertRefused(await land({ html: `${DRAFT} `, html_sha256: sha(DRAFT), run_id: "run-1" }), "draft_bytes_changed");
});
