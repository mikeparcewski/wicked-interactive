// exportReport.js — what a finished export left out, for the person who asked for it.

/** `text` with its middle left out when it is longer than `max`: the start and the ending stay. */
const middleOut = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 13)}…${text.slice(-12)}`);

/**
 * A blocked item's name as it may be shown: a web address as its host and file name, anything else (embedded data, a
 * relative path) as its kind. An address can carry a password, a signed query or a token in a folder name, so none of
 * those is ever part of the name.
 */
function blockedName(ref, kind) {
  const word = /^[a-z][a-z -]{0,23}$/i.test(kind ?? "") ? kind : "item";
  let url;
  try { url = new URL(ref.startsWith("//") ? `https:${ref}` : ref); } catch { return word; }
  if (!/^(https?|wss?):$/.test(url.protocol) || !url.host) return word;
  const host = url.host.length > 48 ? `…${url.host.slice(-47)}` : url.host;
  const folders = url.pathname.split("/").slice(1);
  // Parameters after ";" and an encoded "?" or "#" are no part of the file's name either.
  const file = middleOut(folders.pop().split(/;|%3b|%3f|%23/i)[0], 48);
  return `${host}${folders.length ? "/…" : ""}${file ? `/${file}` : ""}`;
}

/**
 * The remote items a PDF export refused to load, or null when nothing was refused.
 * Reads the export response's dependency receipt; an older service sends none.
 * `refs` are names safe to show, a name several items share once with their number; `text` counts the items.
 * @returns {{ refs: string[], text: string } | null}
 */
export function leftOut(dependencies) {
  const items = new Map((dependencies?.remote || []).filter((r) => r.blocked).map((r) => [r.ref, blockedName(r.ref, r.kind)]));
  if (!items.size) return null;
  const shared = new Map();
  for (const name of items.values()) shared.set(name, (shared.get(name) ?? 0) + 1);
  const refs = [...shared].map(([name, n]) => (n === 1 ? name : `${name} (${n})`));
  return { refs, text: `The PDF was made without ${items.size} remote ${items.size === 1 ? "item" : "items"}` };
}
