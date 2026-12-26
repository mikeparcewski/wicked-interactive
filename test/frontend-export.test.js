import { test } from "node:test";
import assert from "node:assert/strict";
import { leftOut } from "../frontend/src/lib/exportReport.js";
import { postExport } from "../frontend/src/lib/api.js";

const remote = (ref, blocked) => ({ ref, kind: "image", remedy: "save it", ...(blocked ? { blocked } : {}) });

test("leftOut names each remote item a PDF was made without, once", () => {
  const gap = leftOut({ remote: [remote("https://a.example/hero.jpg", true), remote("https://a.example/hero.jpg", true), remote("https://b.example/x.css", true)] });
  assert.deepEqual(gap.refs, ["a.example/hero.jpg", "b.example/x.css"]);
  assert.equal(gap.text, "The PDF was made without 2 remote items");
  assert.equal(leftOut({ remote: [remote("https://a.example/hero.jpg", true)] }).text, "The PDF was made without 1 remote item");
});

test("leftOut shows a safe name: host and file, or the kind of what is not a web address", () => {
  const name = (ref, kind = "image") => leftOut({ remote: [{ ref, kind, blocked: true }] }).refs[0];
  for (const [ref, want, kind] of [
    ["https://s3cret-user:s3cret-pass@files.example:8443/s3cret-folder/chart.png?X-Signature=s3cret#s3cret", "files.example:8443/…/chart.png"],
    ["//u:s3cret@cdn.example/a.css?k=s3cret", "cdn.example/a.css"],
    ["https://u:s3cret@api.example/?key=s3cret", "api.example"],
    ["wss://live.example/feed?token=s3cret", "live.example/feed"],
    ["https://a.example/x.png;session=s3cret", "a.example/x.png"],
    ["https://a.example/x.png%3Ftoken=s3cret%23s3cret", "a.example/x.png"],
    ["data:image/png;base64,s3cret", "image"],
    ["javascript:s3cret()", "link", "link"],
    ["s3cret/x.png", "image"],
    ["https://u:s3cret@", "image"],
    ["data:s3cret", "item", "<b>s3cret</b>"],
  ]) assert.equal(name(ref, kind), want);
  const file = name(`https://cdn.example/${"a".repeat(300)}.png`);
  assert.match(file, /^cdn\.example\/a+…a+\.png$/);
  assert.ok(file.length < 80);
  const host = name(`https://${Array(5).fill("b".repeat(40)).join(".")}.example/x.png`);
  assert.match(host, /^…b.*\.example\/x\.png$/);
  assert.ok(host.length < 80);
});

test("leftOut counts the recorded items: two that read the same are still two", () => {
  const gap = leftOut({ remote: [remote("https://a.example/x.png?v=1", true), remote("https://a.example/x.png?v=2", true)] });
  assert.deepEqual(gap.refs, ["a.example/x.png (2)"]);
  assert.equal(gap.text, "The PDF was made without 2 remote items");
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
