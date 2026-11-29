// preflight.js — detect required sibling tools (ADR-0016; prezzie absorbed in ADR-0020;
// wicked-brain retired into wicked-estate in ADR-0026, so garden is the one remaining sibling).
//
//   wicked-garden  → Claude Code plugin cache (a directory per plugin). Its plugin brings the
//                    wicked-estate MCP server, which now backs grounding (assist Steps 6 + 9).
// (wicked-bus is a hard npm dependency opened fail-fast at serve time — ADR-0021 — so it isn't
//  a preflight gate here; if it can't open, the service refuses to start.)
//
// The plugin-cache list is overrideable via env (`WI_PLUGIN_PATHS`) so non-default
// installations and tests can be picked up. It is a PATH-style list, so it MUST be split on
// the platform's `path.delimiter` (':' on POSIX, ';' on Windows) — NOT a hardcoded ':'. On
// Windows a single absolute path already contains a colon ("C:\Users\..."), so splitting on
// ':' would shred each entry into garbage. (Cross-platform mandate: macOS, Linux and Windows.)

import { existsSync, readdirSync } from "node:fs";
import { join, delimiter } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { recorderBrowserStatus } from "./recorder-preflight.js";
import { resolveCrewApi } from "./project.js";

const require = createRequire(import.meta.url);

// Resolve the user's home directory in a way that is overridable on EVERY platform.
//
// `os.homedir()` is the source of truth, but it does NOT honor process.env.HOME on Windows —
// there it reads USERPROFILE / the OS user profile. Tests (and any caller that needs to
// redirect home) set process.env.HOME, so we must consult the env explicitly or the seam is a
// no-op on Windows. We accept HOME or USERPROFILE so the same override works POSIX + Windows,
// and fall back to os.homedir() when neither is set (production default — unchanged on POSIX).
function resolveHome() {
  return process.env.HOME || process.env.USERPROFILE || homedir();
}

// Exported so service-level plugin-cache lookups (e.g. theme-source) reuse the same paths.
export function pluginSearchPaths() {
  // PATH-style env list → split on path.delimiter, never a literal ':' (would split "C:\..." on Windows).
  const env = (process.env.WI_PLUGIN_PATHS || "").split(delimiter).filter(Boolean);
  const home = resolveHome();
  return [
    ...env,
    // Build with path.join segment-by-segment so separators are correct on every OS.
    // BOTH layouts per root (issue #159): Claude Code installs plugins DIRECTLY under
    // `plugins/<name>` (observed live: `~/.claude/plugins/wicked-garden`), while `plugins/cache/`
    // holds MARKETPLACES (`cache/<marketplace>/…`). The old cache-only list made an installed
    // plugin undetectable, and the gate's "check again" could never succeed.
    join(home, ".claude", "plugins"),
    join(home, ".claude", "plugins", "cache"),
    join(home, "alt-configs", ".claude", "plugins"),
    join(home, "alt-configs", ".claude", "plugins", "cache"),
    join(home, ".claude-code", "plugins"),
    join(home, ".claude-code", "plugins", "cache"),
  ];
}

function inPluginCache(name) {
  for (const base of pluginSearchPaths()) {
    // Direct child: `<base>/<name>` — covers both `plugins/<name>` and legacy `cache/<name>`.
    if (existsSync(join(base, name))) return true;
    // One level deep: `<base>/<marketplace>/<name>` — marketplace-nested cache entries.
    let entries = [];
    try {
      entries = readdirSync(base, { withFileTypes: true });
    } catch {
      continue; // base absent — nothing nested to scan
    }
    for (const e of entries) {
      if (e.isDirectory() && existsSync(join(base, e.name, name))) return true;
    }
  }
  return false;
}

const DETECTORS = {
  "wicked-garden":  () => inPluginCache("wicked-garden"),
};

// The hint shown in the install gate maps each MISSING tool to its real install step
// (garden is a Claude Code plugin).
const INSTALL_CMD = {
  "wicked-garden":  "/plugin marketplace add mikeparcewski/wicked-garden\n/plugin install wicked-garden",
};

// Playwright (ADR-0018) is the demo recorder. Unlike the sibling plugins it's an npm
// dependency, so the durable signal is whether the package resolves from this project.
// (Browser binaries are a second gate — preflighted and provisioned by recorder-preflight.js,
// surfaced as `recorder` below and as the typed `recorder_browser_missing` at record time.)
// Kept OUT of `required`/`missing` so it gates only demo creation, not ordinary documents.
// The hint names the BUNDLED remedy (ADR-0028): a foreign Playwright install run from some other
// cwd fetches a different Playwright whose browsers this bridge never launches.
// `playwright-cli install --skills` is the (unrelated) agent-skills step and stays.
export const PLAYWRIGHT_INSTALL = "wicked-interactive doctor --install\nplaywright-cli install --skills";
export function playwrightInstalled() {
  try { require.resolve("playwright"); return true; } catch { return false; }
}

/**
 * Is a wicked-crew daemon answering? When it is, the garden plugin is NOT required for the
 * governed path (crew answers doc.created/feedback.processed itself — issue #159), so the
 * install gate softens to non-blocking. Uses the SAME crew-api resolution as the project
 * bridge so the two seams cannot disagree about where crew lives.
 */
export async function crewAvailable(timeoutMs = 750) {
  const configured = resolveCrewApi();
  if (!configured) return false;   // fail closed (R-L7-a): unset ⇒ not available, and nothing is dialed
  const base = configured.replace(/\/+$/, "");
  try {
    // AbortSignal.timeout (same idiom as project.js): the timer is owned by the signal, so a
    // fast failure (connection refused) leaves no dangling handle to accumulate under
    // repeated /api/preflight polling (Copilot).
    const res = await fetch(`${base}/api/v1/runs`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Async preflight for the HTTP route: the sync snapshot plus crew reachability plus the demo
 * RECORDER'S BROWSER (F-RECON-012) — `recorder` is the presence snapshot from
 * recorder-preflight.js (`ok`, `browser`, `missing[]`, `install_command`, `remedy`,
 * `auto_install`), so a skin can say "the recorder's browser is not installed" BEFORE a
 * multi-minute spec run is spent. Additive: `ok`/`missing` still describe the plugin gate only
 * (a missing browser gates demo recording, not ordinary documents). `recorderStatus` is
 * injectable so route tests never probe the developer's machine.
 */
export async function preflightWithCrew({ recorderStatus = recorderBrowserStatus } = {}) {
  const out = preflight();
  out.crew_available = await crewAvailable();
  try { out.recorder = await recorderStatus({ headless: true }); }
  catch (e) { out.recorder = { ok: false, probe_error: e.message }; }
  return out;
}

/** Snapshot the install state of every required plugin. */
export function preflight() {
  const required = {};
  for (const [name, detect] of Object.entries(DETECTORS)) {
    required[name] = { detected: detect() };
  }
  const missing = Object.keys(DETECTORS).filter((n) => !required[n].detected);
  return {
    ok: missing.length === 0,
    required,
    missing,
    install_hint: missing.length ? missing.map((n) => INSTALL_CMD[n]).join("\n\n") : null,
    // Demo-only dependency, reported alongside (not folded into `ok`/`missing`).
    playwright: { detected: playwrightInstalled(), install_hint: PLAYWRIGHT_INSTALL },
  };
}
