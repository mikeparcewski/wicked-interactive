// instances.mjs — a tiny cross-instance registry so the UI can list/switch between the running
// wicked-interactive instances (ADR-0025 follow-up). Each `serve` writes its own file in
// ~/.wicked-interactive/instances/ on start and removes it on clean shutdown. The switcher
// reads the folder (filtered to live pids) to offer "open another project" and to show the current root.
// One file per instance (#345): bridges start and stop at the same time, and with one shared file each
// could drop the other's entry.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { readLock } from "./serve-bridge.mjs";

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

const isEntry = (e) => e !== null && typeof e === "object" && typeof e.root === "string";

/** The entries bridges up to 0.17.0 keep in the one shared `instances.json` beside the folder. Read
 *  only: during an upgrade they still run, and they alone write that file. Nothing cleans it once they
 *  are gone, so an entry counts only while its root's lockfile, removed on a clean stop, names its pid:
 *  a later process that got the same pid does not bring a stopped project back. */
function sharedFileEntries(dir) {
  try { return Object.values(JSON.parse(readFileSync(join(dirname(dir), "instances.json"), "utf8")) ?? {}).filter((e) => isEntry(e) && readLock(e.root)?.pid === e.pid); }
  catch { return []; } // no older bridge ran here, or one is writing it now
}

/** All registered instances as an array. `isAlive` filters dead pids (default: no filter). */
export function listInstances({ dir = REGISTRY, isAlive } = {}) {
  let names = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch { /* nothing registered yet */ }
  const own = names.flatMap((n) => {
    try { return [JSON.parse(readFileSync(join(dir, n), "utf8"))].filter(isEntry); }
    catch { return []; } // removed since the listing, or unreadable: the others still count
  });
  // Liveness first, then one entry per root, the newest: a dead entry never hides a live one.
  const live = [...sharedFileEntries(dir), ...own].filter((i) => !isAlive || isAlive(i.pid));
  live.sort((a, b) => String(a.updatedAt ?? "").localeCompare(String(b.updatedAt ?? "")));
  return [...new Map(live.map((i) => [i.root, i])).values()];
}
