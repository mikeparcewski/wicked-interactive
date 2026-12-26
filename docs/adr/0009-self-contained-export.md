---
id: wicked-interactive-adr-0009
title: "Self-contained HTML and PDF export"
status: active
date: 2026-05-26
---
# ADR-0009 — Self-contained HTML and PDF export

> **Reconstructed 2026-08-29** (AW-12 / arch-R12): this decision originally lived only as
> inline `(ADR-0009)` tags at its load-bearing code sites. This file writes it out under the
> one ADR frontmatter contract (estate ADR-011 §adr-contract); the inline tags remain in the
> code as the canonical markers of where the decision bites.

## Decision

A version exports to a **self-contained** interactive HTML — local stylesheets, scripts, images
(data-URI), and `url()` refs inlined, so the file renders and stays interactive straight from
disk — or to PDF via headless Chrome (the same primitive the absorbed prezzie pipeline used,
ADR-0020). Export is browser-triggered; the POST creates the file and returns a `download` URL.
A follow-up gate: the service announces each freshly-rendered artifact with its event.

**Amended 2026-10-10 (#287, #288):** inlining reads only files whose real path (symlinks
resolved) is inside the document folder or an operator-approved `WI_EXPORT_ASSET_ROOTS` root;
anything else is dropped from the output and reported. Remote resources are never fetched and stay
links. Every export returns a `dependencies` receipt (embedded / remote / unresolved), and
`"offline": true` refuses (422) any export that would not be fully embedded. Chrome renders the PDF
print copy from a one-file loopback http origin instead of `file://`, so the page cannot load or
navigate to local files.

**Amended 2026-12-25:** the PDF render contacts no host unless the request sets
`"allow_remote": true`. A content policy on the print copy refuses the page's own loads and reports
them for the receipt (`blocked: true`). Chrome's only proxy is the loopback server that holds the
print copy, and it forwards nothing, which covers navigations and Chrome's background requests.
`"offline": true` wins over `allow_remote`.

**Tag sites:** `src/service/export.js:1`, `src/service/server.js:132`,
`src/service/events.js:56`.
