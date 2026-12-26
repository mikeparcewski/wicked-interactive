import { test } from "node:test";
import assert from "node:assert/strict";
import { leftOut } from "../frontend/src/lib/exportReport.js";
import { postExport } from "../frontend/src/lib/api.js";

const remote = (ref, blocked) => ({ ref, kind: "image", remedy: "save it", ...(blocked ? { blocked } : {}) });

test("leftOut names each remote item a PDF was made without, once", () => {
  const gap = leftOut({ remote: [remote("https://a.example/hero.jpg", true), remote("https://a.example/hero.jpg", true), remote("https://b.example/x.css", true)] });
  assert.deepEqual(gap.refs, ["https://a.example/hero.jpg", "https://b.example/x.css"]);
  assert.equal(gap.text, "The PDF was made without 2 remote items");
  assert.equal(leftOut({ remote: [remote("https://a.example/hero.jpg", true)] }).text, "The PDF was made without 1 remote item");
});

test("leftOut is null when nothing was refused, including for an older service without a receipt", () => {
  assert.equal(leftOut({ remote: [remote("https://a.example/hero.jpg")] }), null);
  assert.equal(leftOut({ remote: [] }), null);
  assert.equal(leftOut(undefined), null);
});

test("postExport asks for remote content only when told to", async (t) => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({}) }; });
  t.after(() => { delete globalThis.window; });
  globalThis.window = { location: { search: "?doc=report" } };
  await postExport(2, "pdf");
  await postExport(2, "pdf", { allowRemote: true });
  assert.deepEqual(sent, [{ version: 2, format: "pdf" }, { version: 2, format: "pdf", allow_remote: true }]);
});
