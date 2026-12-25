// instances.mjs — a tiny cross-instance registry so the UI can list/switch between the running
// wicked-interactive instances (ADR-0025 follow-up). Each `serve` writes its own file in
// ~/.wicked-interactive/instances/ on start and removes it on clean shutdown. The switcher
// reads the folder (filtered to live pids) to offer "open another project" and to show the current root.
// One file per instance (#345): bridges start and stop at the same time, and with one shared file each
// could drop the other's entry.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";

export const REGISTRY = join(homedir(), ".wicked-interactive", "instances");

const fileOf = (root, dir) => join(dir, `${createHash("sha256").update(root).digest("hex").slice(0, 32)}.json`);

/** Record (or refresh) this instance keyed by its root. `info` carries { port, host, pid, version }. */
export function registerInstance(root, info = {}, dir = REGISTRY) {
  const entry = { root, name: basename(root) || root, ...info, updatedAt: new Date().toISOString() };
  const file = fileOf(root, dir);
  const tmp = `${file}.${process.pid}.tmp`; // renamed into place, so a reader never sees half an entry
  try { mkdirSync(dir, { recursive: true }); writeFileSync(tmp, JSON.stringify(entry, null, 2)); renameSync(tmp, file); return true; }
  catch { // best-effort — the switcher just won't see this instance
    try { rmSync(tmp, { force: true }); } catch { /* the folder itself is unusable */ }
    return false;
  }
}

/** Remove this instance from the registry (clean shutdown). */
export function deregisterInstance(root, dir = REGISTRY) {
  try { rmSync(fileOf(root, dir)); return true; }
  catch { return false; } // already gone
}

/** All registered instances as an array. `isAlive` filters dead pids (default: no filter). */
export function listInstances({ dir = REGISTRY, isAlive } = {}) {
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); }
  catch { return []; } // nothing registered yet
  const all = names.flatMap((n) => {
    try { const e = JSON.parse(readFileSync(join(dir, n), "utf8")); return e && typeof e === "object" ? [e] : []; }
    catch { return []; } // removed since the listing, or unreadable: the others still count
  });
  return isAlive ? all.filter((i) => isAlive(i.pid)) : all;
}
