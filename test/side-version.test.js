// side-version.test.js — a job's result never goes over a newer change: it is saved beside it (`if_moved: "aside"`).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { forkVersion, initWorkspace, loadManifest, readVersionHtml } from "../src/service/workspace.js";
import { materializeFeedback, materializeEdit, materializeDraft } from "../src/service/handlers.js";
import { createServer, createMultiServer } from "../src/service/server.js";
import { getVersion } from "../src/core/versions.js";

const VC = "wicked.interactive.version.created", STATUS = "wicked.interactive.status.posted", CONFLICT = "wicked.interactive.draft.conflict";
const HEADING = "slide-0-heading-1", TEXT = "slide-0-paragraph-1";
const sha = (v) => createHash("sha256").update(v).digest("hex");

async function doc(fn) {
  const root = mkdtempSync(join(tmpdir(), "wi-side-")), dir = join(root, "t1");
  initWorkspace(dir, "<h1>Plan</h1><p>first text</p>");
  const events = [];
  const ctx = { documentId: "t1", emit: (type, payload) => { events.push({ type, payload }); } };
  const hand = (value, selector = HEADING) => materializeFeedback(dir, { items: [{ selector, type: "content-edit", value }] }, ctx);
  const order = () => materializeFeedback(dir, { items: [{ selector: TEXT, type: "structural-change", instruction: "make it a table" }] }, ctx);
  try { await fn({ root, dir, events, ctx, hand, order, list: () => loadManifest(dir), page: (v) => readVersionHtml(dir, v) }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
const byType = (events, t) => events.filter((e) => e.type === t).map((e) => e.payload);
const numbersOnce = (m) => assert.equal(new Set(m.versions.map((v) => v.version)).size, m.versions.length, "no number twice");

// The three kinds of a job, as Crew announces them.
const draftOf = (text) => (dir, extra) => [materializeDraft, { html: `<section><h1>${text}</h1><p>by the job</p></section>`, html_sha256: sha(`<section><h1>${text}</h1><p>by the job</p></section>`), ...extra }];
const KINDS = {
  draft: { kind: "generated", send: draftOf("Drafted"), has: /Drafted/ },
  revision: { kind: "generated", send: draftOf("Revised"), has: /Revised/ },
  edit: { kind: "structural", send: (dir, extra) => [materializeEdit, { version: 1, results: [{ selector: TEXT, fragment: `<p data-wid="${TEXT}">edited by the job</p>` }], ...extra }], has: /edited by the job/ },
};
const ASIDE = { expect_head: 1, if_moved: "aside", run_id: "run-1" };

for (const [name, k] of Object.entries(KINDS)) {
  const job = (d, extra = ASIDE) => { const [fn, payload] = k.send(d.dir, extra); return fn(d.dir, payload, d.ctx); };

  test(`${name}: not moved, it lands as today`, () => doc(async (d) => {
    await d.hand("Before"); d.events.length = 0;
    const out = await job(d);
    const m = d.list(), e = getVersion(m, out.version);
    assert.deepEqual([m.head, e.parent, e.kind, e.run_id, "beside" in e], [2, 1, k.kind, "run-1", false]);
    assert.deepEqual(d.events, [{ type: VC, payload: { version: 2, parent: 1, kind: k.kind, run_id: "run-1", html_file: "_v2.html" } }]);
  }));

  for (const moves of [1, 2]) test(`${name}: moved ${moves}x, it is saved beside the current version`, () => doc(async (d) => {
    await d.hand("Before");
    for (let i = 1; i <= moves; i++) await d.hand(`Newer ${i}`);
    const head = 1 + moves, before = d.page(head); d.events.length = 0;
    const out = await job(d);
    const side = head + 1, m = d.list(), e = getVersion(m, side);
    assert.deepEqual([out.version, out.parent, out.beside], [side, 1, head]);
    assert.equal(m.head, head, "the person's version stays current");
    assert.equal(d.page(head), before, "and unchanged");
    assert.deepEqual([e.parent, e.beside, e.kind, e.run_id, e.sha256], [1, head, k.kind, "run-1", sha(d.page(side))]);
    assert.match(d.page(side), k.has); assert.doesNotMatch(d.page(side), /Newer/);
    if (name === "edit") assert.match(d.page(side), /Before/, "the older page with the edit");
    assert.deepEqual(d.events.map((x) => x.type), [STATUS], "one message, no version.created");
    const p = d.events[0].payload;
    assert.deepEqual([p.state, p.code, p.version, p.beside, p.parent, p.run_id], ["complete", "saved_beside", side, head, 1, "run-1"]);
    assert.match(p.message, new RegExp(`not put over the current version ${head}\\. .*version ${side}, made from version 1\\. Open Versions`));
    assert.equal(/the newer change is not in it/.test(p.message), name === "edit");
  }));

  test(`${name}: the same job sent again makes no second version, also after the document moved on`, () => doc(async (d) => {
    await d.hand("Before"); await d.hand("Newer");
    await job(d); const first = d.events.at(-1);
    await d.hand("Newest"); const m = readFileSync(join(d.dir, "versions.json"), "utf-8"); d.events.length = 0;
    const out = await job(d);
    assert.equal(out.replayed, true);
    assert.equal(readFileSync(join(d.dir, "versions.json"), "utf-8"), m, "nothing written");
    assert.deepEqual(d.events, [first], "the same message");
  }));

  test(`${name}: landed as current and sent again later, it is announced again, not saved beside`, () => doc(async (d) => {
    await d.hand("Before"); await job(d); await d.hand("Newer"); const m = d.list(); d.events.length = 0;
    assert.deepEqual(await job(d), { version: 2, parent: 1, replayed: true });
    assert.deepEqual(d.list(), m); assert.deepEqual(d.events.map((e) => [e.type, e.payload.version]), [[VC, 2]]);
  }));

  test(`${name}: an older Crew without the fields lands on the current version as before`, () => doc(async (d) => {
    await d.hand("Before"); await d.hand("Newer"); d.events.length = 0;
    await job(d, { run_id: "run-1" });
    const m = d.list(); assert.equal(m.head, 3); assert.equal("beside" in getVersion(m, 3), false);
    assert.deepEqual(d.events.map((e) => e.type), [VC]);
  }));

  test(`${name}: expect_head alone lands nothing on a moved document; fields that make no sense are refused`, () => doc(async (d) => {
    await d.hand("Before"); await d.hand("Newer"); const m = d.list(); d.events.length = 0;
    await job(d, { expect_head: 1, run_id: "run-1" });
    assert.deepEqual(d.events, [{ type: CONFLICT, payload: { run_id: "run-1", expect_head: 1, actual_head: 2 } }]);
    for (const bad of [{ ...ASIDE, if_moved: "over" }, { ...ASIDE, if_moved: true }, { ...ASIDE, run_id: null }, { ...ASIDE, expect_head: null }, { ...ASIDE, expect_head: 77 }, { ...ASIDE, expect_head: "1" }]) {
      d.events.length = 0; await job(d, bad);
      assert.deepEqual(d.events.map((e) => [e.type, e.payload.code]), [[STATUS, "invalid_landing"]], JSON.stringify(bad));
    }
    assert.deepEqual(d.list(), m, "nothing was written");
  }));
}

test("a changed file is not saved beside either", () => doc(async (d) => {
  await d.hand("Before"); await d.hand("Newer"); const m = d.list(); d.events.length = 0;
  await materializeDraft(d.dir, { html: "<h1>other</h1>", html_sha256: sha("<h1>checked</h1>"), ...ASIDE }, d.ctx);
  assert.deepEqual(d.events.map((e) => e.payload.code), ["draft_bytes_changed"]); assert.deepEqual(d.list(), m);
}));

test("an edit none of whose changes fits the older page saves nothing and says so", () => doc(async (d) => {
  await d.hand("Before"); await d.hand("Newer"); const m = d.list(); d.events.length = 0;
  await materializeEdit(d.dir, { version: 1, results: [{ selector: TEXT, fragment: "<p>the anchor is gone</p>" }], ...ASIDE }, d.ctx);
  assert.deepEqual(d.events.map((e) => e.payload.code), ["edit_not_applied"]); assert.deepEqual(d.list(), m);
}));

test("a message that can't be sent fails the command; the next delivery says it, with one version", () => doc(async (d) => {
  await d.hand("Before"); await d.hand("Newer");
  const [fn, p] = KINDS.draft.send(d.dir, ASIDE);
  await assert.rejects(fn(d.dir, p, { ...d.ctx, emit: async () => { throw new Error("bus down"); } }), /bus down/);
  d.events.length = 0; await fn(d.dir, p, d.ctx);
  assert.equal(d.list().versions.filter((v) => v.run_id === "run-1").length, 1);
  assert.deepEqual(d.events.map((e) => e.payload.code), ["saved_beside"]);
}));

test("an edit under way keeps its number and its base while another result lands", () => doc(async (d) => {
  await d.hand("Before");                                      // v1
  const { version } = await d.order();                          // holds v2 by _v2.md only
  assert.equal(version, 2);
  await materializeDraft(d.dir, { html: "<h1>Drafted</h1>", ...ASIDE, run_id: "draft" }, d.ctx);
  assert.equal(d.list().head, 3, "the draft leaves number 2 alone");
  await materializeEdit(d.dir, { version, results: [{ selector: TEXT, fragment: `<p data-wid="${TEXT}">table</p>` }], ...ASIDE, run_id: "edit" }, d.ctx);
  const m = d.list(), e = getVersion(m, 4);
  assert.deepEqual([m.head, e.parent, e.beside, e.feedback_file, e.run_id], [3, 1, 3, "_v2.md", "edit"]);
  assert.match(d.page(4), /Before/); assert.match(d.page(4), /table/); assert.doesNotMatch(d.page(4), /Drafted/); numbersOnce(m);
}));

// An order for the agent alone lands nothing by itself: it only holds a number, and the edit then lands under it.
const ordered = async (d, extra) => {
  const { version } = await d.order();
  const p = { version, results: [{ selector: TEXT, fragment: `<p data-wid="${TEXT}">by the job</p>` }], run_id: "run-1", ...extra };
  return { version, send: () => materializeEdit(d.dir, p, d.ctx) };
};
for (const extra of [{ expect_head: 0, if_moved: "aside" }, { expect_head: 0 }]) {
  test(`an edit from an order alone that landed and is sent again is announced again (${JSON.stringify(extra)})`, () => doc(async (d) => {
    const { version, send } = await ordered(d, extra);
    await send(); const m = d.list(); assert.deepEqual([version, m.head, m.versions.length], [1, 1, 2]); d.events.length = 0;
    assert.deepEqual(await send(), { version: 1, parent: 0, replayed: true });
    await d.hand("Newer"); const later = d.list(); await send();
    assert.deepEqual(d.list(), later, "nothing written, also after the document moved on");
    assert.deepEqual(d.events.filter((e) => e.payload.run_id === "run-1").map((e) => [e.type, e.payload.version]), [[VC, 1], [VC, 1]]);
  }));
}

test("such an edit saved beside and then made the working version: sent again, nothing changes", () => doc(async (d) => {
  const { send } = await ordered(d, { expect_head: 0, if_moved: "aside" });
  await d.hand("By hand"); await send();
  const side = d.list().versions.find((v) => "beside" in v); assert.match(d.page(d.list().head), /By hand/);
  forkVersion(d.dir, side.version); const m = d.list(); await send();
  assert.deepEqual(d.list(), m);
  await materializeDraft(d.dir, { html: "<h1>Late</h1>", ...ASIDE, expect_head: 0, run_id: "late" }, d.ctx); await d.hand("By hand 2");
  assert.equal(getVersion(d.list(), d.list().head).kind, "deterministic", "the person's newest is current");
}));

test("two orders answered by one job are two results, each kept once", () => doc(async (d) => {
  const a = await ordered(d, { expect_head: 0, if_moved: "aside" }), b = await ordered(d, { expect_head: 0, if_moved: "aside" });
  assert.notEqual(a.version, b.version); await d.hand("By hand");
  for (const one of [a, b, a, b]) await one.send();
  assert.deepEqual(d.list().versions.filter((v) => "beside" in v).map((v) => v.feedback_file), [`_v${a.version}.md`, `_v${b.version}.md`]); numbersOnce(d.list());
}));

// ── through the service: its queue, its routes ──

const send = (svc, type, payload) => svc.runCommand({ event_type: `wicked.interactive.${type}`, payload: { document_id: "t1", ...payload } });

test("rapid hand edits while two results land: in every order the person's newest is current and nothing is lost or doubled", async () => {
  const steps = ["hand 1", "hand 2", "hand 3", "draft", "edit"];
  const orders = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])))
    .filter((o) => o.filter((s) => s.startsWith("hand")).every((s, i, h) => i === 0 || h[i - 1] < s));
  const all = orders(steps); assert.equal(all.length, 20);
  for (const o of all) await doc(async (d) => {
    await d.hand("Before"); d.events.length = 0;
    const svc = createServer({ dir: d.dir, documentId: "t1", emit: d.ctx.emit });
    try {
      await Promise.all(o.map((s) => s.startsWith("hand") ? send(svc, "feedback.submitted", { items: [{ selector: HEADING, type: "content-edit", value: s }] })
        : s === "draft" ? send(svc, "draft.completed", { html: '<section><h1>Drafted</h1><p>by the job</p></section>', ...ASIDE, run_id: "draft" })
          : send(svc, "edit.completed", { version: 1, results: [{ selector: TEXT, fragment: `<p data-wid="${TEXT}">edited by the job</p>` }], ...ASIDE, run_id: "edit" })));
      const m = d.list(), at = o.join(" > ");
      numbersOnce(m);
      assert.equal(m.versions.length, 7, `${at}: two from the start, three by hand, two results`);
      for (const run of ["draft", "edit"]) assert.equal(m.versions.filter((v) => v.run_id === run).length, 1, `${at}: ${run} once`);
      const after = o.slice(o.findIndex((s) => s.startsWith("hand")));
      for (const v of m.versions) assert.equal(v.sha256 === undefined || v.sha256 === sha(d.page(v.version)), true, `${at}: v${v.version} is its own file`);
      for (const n of [1, 2, 3]) assert.equal(m.versions.some((v) => v.kind === "deterministic" && d.page(v.version).includes(`hand ${n}`)), true, `${at}: hand ${n} is there`);
      assert.match(d.page(m.head), /hand 3/, `${at}: the newest hand edit is current`);
      const first = o.find((s) => !s.startsWith("hand")), clean = o[0] === first;
      assert.equal(m.versions.filter((v) => "beside" in v).length, clean ? 1 : 2, `${at}: only a result that came first is not beside`);
      assert.ok(after.length > 0);
    } finally { await svc.stop(); }
  });
});

test("two results at the same time on an unmoved document: one current, one beside it", () => doc(async (d) => {
  await d.hand("Before");
  const svc = createServer({ dir: d.dir, documentId: "t1", emit: d.ctx.emit });
  try {
    await Promise.all(["a", "b", "a", "b"].map((r) => send(svc, "draft.completed", { html: `<h1>Result ${r}</h1>`, ...ASIDE, run_id: r })));
    const m = d.list(); numbersOnce(m);
    assert.deepEqual(m.versions.slice(2).map((v) => [v.run_id, v.version, v.parent, v.beside]), [["a", 2, 1, undefined], ["b", 3, 1, 2]]);
    assert.equal(m.head, 2);
  } finally { await svc.stop(); }
}));

test("a person makes the side version the working one; if the document moved again it is refused and the version stays", () => doc(async (d) => {
  await d.hand("Before"); await d.hand("Newer"); await materializeDraft(d.dir, { html: "<h1>Drafted</h1>", ...ASIDE }, d.ctx);   // v3 beside v2
  const svc = createServer({ dir: d.dir, documentId: "t1", emit: d.ctx.emit });
  const port = await svc.start(0), base = `http://127.0.0.1:${port}`;
  const press = (expect_head) => fetch(`${base}/api/fork`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: 3, expect_head }) });
  try {
    const seen = await (await fetch(`${base}/api/versions`)).json();
    assert.deepEqual([seen.head, seen.versions.at(-1).version, seen.versions.at(-1).beside], [2, 3, 2], "the list shows it after a reload");
    assert.match(await (await fetch(`${base}/doc/3`)).text(), /Drafted/, "and it can be looked at");
    assert.match(await (await fetch(`${base}/doc`)).text(), /Newer/, "the document still opens on the person's version");
    await d.hand("Newest");                                    // v4
    const no = await press(2); assert.equal(no.status, 409); assert.deepEqual(await no.json(), { error: "head_moved", head: 4 });
    assert.equal(d.list().versions.length, 5, "nothing was made");
    d.events.length = 0;
    const yes = await press(4); assert.equal(yes.status, 200); assert.deepEqual(await yes.json(), { version: 5, parent: 3 });
    const m = d.list(); assert.equal(m.head, 5); assert.match(d.page(5), /Drafted/); assert.match(d.page(4), /Newest/, "the person's change stays in the list");
    assert.equal("beside" in getVersion(m, 5), false); assert.equal(getVersion(m, 3).beside, 2);
    assert.deepEqual(d.events.map((e) => [e.type, e.payload.version, e.payload.kind]), [[VC, 5, "fork"]]);
  } finally { await svc.stop(); }
}));

test("export and deletion of a document with a side version", async () => {
  const prior = { api: process.env.WICKED_CREW_API, bus: process.env.WICKED_BUS_DATA_DIR };
  process.env.WICKED_CREW_API = "http://127.0.0.1:1";          // unreachable: deletion never waits for a crew
  process.env.WICKED_BUS_DATA_DIR = mkdtempSync(join(tmpdir(), "wi-bus-side-"));
  const root = mkdtempSync(join(tmpdir(), "wi-side-multi-")), dir = join(root, "plan");
  const svc = createMultiServer({ root });
  try {
    const base = `http://localhost:${await svc.start(0)}`;
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await post("/api/docs", { name: "plan", html: "<h1>Plan</h1><p>first text</p>" })).status, 200);
    const ctx = { documentId: "plan", emit: () => {} };
    for (const value of ["Before", "Newer"]) await materializeFeedback(dir, { items: [{ selector: HEADING, type: "content-edit", value }] }, ctx);
    const row = async (qs = "") => (await (await fetch(`${base}/api/docs${qs}`)).json()).find((r) => r.name === "plan");
    const was = await row();
    assert.deepEqual((await (await fetch(`${base}/api/health`)).json()).landing, { if_moved: ["aside"] }, "a sender can ask first");
    await new Promise((r) => setTimeout(r, 5));
    await materializeDraft(dir, { html: "<section><h1>Drafted</h1><p>by the job</p></section>", ...ASIDE }, ctx);
    const now = await row();
    assert.deepEqual([now.head, now.versions, now.updated_at], [2, 4, was.updated_at], "the document's own age and head are unchanged");

    const exported = async (body) => {
      const res = await post("/d/plan/api/export", { format: "html", ...body }), out = await res.json();
      assert.equal(res.status, 200, JSON.stringify(out));
      return (await fetch(`${base}${out.download ?? out.url}`)).text();
    };
    const current = await exported({ version: now.head }), side = await exported({ version: 3 });
    assert.match(current, /Newer/); assert.doesNotMatch(current, /Drafted/);
    assert.match(side, /Drafted/); assert.doesNotMatch(side, /Newer/);

    const gone = await fetch(`${base}/api/docs/plan`, { method: "DELETE" }); assert.equal(gone.status, 200, await gone.text());
    assert.equal(await row(), undefined);
    const kept = await row("?includeRetired=1"); assert.deepEqual([kept.retired, kept.versions, kept.head], [true, 4, 2]);
    assert.equal(existsSync(join(dir, "_v3.html")), true, "deleting stays soft, for the side version too");
    assert.equal((await fetch(`${base}/d/plan/doc/3`)).status, 410, "and it can't be opened any more");
  } finally {
    await svc.stop(); rmSync(root, { recursive: true, force: true }); rmSync(process.env.WICKED_BUS_DATA_DIR, { recursive: true, force: true });
    for (const [k, v] of [["WICKED_CREW_API", prior.api], ["WICKED_BUS_DATA_DIR", prior.bus]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
