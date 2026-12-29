// fsstore.js — shared on-disk primitives for a document workspace. Kept separate so both
// workspace.js and structural.js can use them without importing each other (no cycle).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { nextVersionNumber } from "../core/versions.js";

const MANIFEST = "versions.json";

/** Atomic write: temp file + rename (so a watcher never reads a half-written file). */
export function atomicWrite(path, content) {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function loadManifest(dir) {
  return JSON.parse(readFileSync(join(dir, MANIFEST), "utf-8"));
}

export function saveManifest(dir, manifest) {
  atomicWrite(join(dir, MANIFEST), JSON.stringify(manifest, null, 2));
}

export function readVersionHtml(dir, version) {
  return readFileSync(join(dir, `_v${version}.html`), "utf-8");
}

/**
 * The next number no file holds. An edit handed to an agent holds its number by `_v{n}.md` alone until it lands
 * (F-RECON-005): another result must not take it, or that edit would start from the wrong page. `own` is the caller's file.
 */
export function freeVersionNumber(dir, manifest, own = null) {
  let n = nextVersionNumber(manifest);
  while (existsSync(join(dir, `_v${n}.html`)) || (`_v${n}.md` !== own && existsSync(join(dir, `_v${n}.md`)))) n += 1;
  return n;
}

/** sha-256 (lowercase hex) of the exact bytes a version's file holds: recorded on the version, and the "did the content
 * change" test (F-RECON-005). */
export function contentHash(html) {
  return createHash("sha256").update(String(html)).digest("hex");
}
