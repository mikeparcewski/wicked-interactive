// exportReport.js — what a finished export left out, for the person who asked for it.

/**
 * The remote items a PDF export refused to load, or null when nothing was refused.
 * Reads the export response's dependency receipt; an older service sends none.
 * @returns {{ refs: string[], text: string } | null}
 */
export function leftOut(dependencies) {
  const refs = [...new Set((dependencies?.remote || []).filter((r) => r.blocked).map((r) => r.ref))];
  if (!refs.length) return null;
  return { refs, text: `The PDF was made without ${refs.length} remote ${refs.length === 1 ? "item" : "items"}` };
}
