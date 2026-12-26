```
           _      _            _       _       _                      _   _           
 __      _(_) ___| | _____  __| |     (_)_ __ | |_ ___ _ __ __ _  ___| |_(_)_   _____ 
 \ \ /\ / / |/ __| |/ / _ \/ _` |_____| | '_ \| __/ _ \ '__/ _` |/ __| __| \ \ / / _ \
  \ V  V /| | (__|   <  __/ (_| |_____| | | | | ||  __/ | | (_| | (__| |_| |\ V /  __/
   \_/\_/ |_|\___|_|\_\___|\__,_|     |_|_| |_|\__\___|_|  \__,_|\___|\__|_| \_/ \___|
```

> The wicked family's **document engine**. One local service owns document storage with write-once version lineage and forking, renders and exports HTML / PDF / native PowerPoint / video, records captioned demo walkthroughs (on-screen captions and title cards, no voice-over), and learns themes from your existing brand pages. [wicked-crew](https://github.com/mikeparcewski/wicked-crew) spawns it as a local bridge and reverse-proxies its API; [wicked-studio](https://github.com/mikeparcewski/wicked-studio) is where you point, edit, rewind, fork, and export. You depend on it — you don't visit it.

## What lives here

The builder **UI** moved to wicked-studio (see [Moving?](#moving-the-builder-ui-now-lives-in-wicked-studio) below). The **engine** did not move — this repo is its sole implementation:

- 📦 **Documents & lineage** — every change is a write-once saved version; rewind to any of them, or fork a version and chase two ideas at once without losing either.
- 📤 **Exports** — single-file HTML with the document's local assets embedded, PDF, native editable PowerPoint (`src/service/pptx.js`, built in Node: one slide per slide with its title, text and speaker notes, in the version's theme), and video. The recipient needs no wicked install, but remote fonts, scripts, stylesheets and images stay links to the network unless you export in strict offline mode — every export tells you which ones (see [Exports](#exports)).
- 🎬 **Demo recording** — captioned walkthroughs of a live app (on-screen captions, no voice-over) with chapter thumbnails (`src/service/demo.js`): mp4, poster, GIF.
- 🎨 **Theme learning** — an SSRF-hardened theme-grab over pages you already ship, plus the learned-theme readback (`GET /d/:docId/api/theme/learned`, v0.8.1) that studio's brand tooling polls, and its write side (`PUT`/`DELETE` on the same path): every token is checked against a per-field grammar before it can reach the CSS. A re-theme (`apply: true`) is recorded only when it changes how the version renders (a sealed, sandboxed headless-Chromium pixel comparison): a document whose own CSS fixes every colour and font (drafted before the `var(--wi-…)` theme tokens) is refused with `reason: "no_visible_change"`, never recorded as a restyle.
- 🔌 **One HTTP API + one bus vocabulary** — the `/api/*` surface and the `wicked.interactive.*` event types (ADR-0019) that the studio UI and supervising agents both speak.

<p align="center">
  <img src="https://raw.githubusercontent.com/mikeparcewski/wicked-interactive/main/assets/wicked-interactive-demo.gif" alt="The builder loop this engine powers: describe a page in chat, watch it build live, point at text to change it, and rewind any version" width="100%">
</p>

*The loop in the demo — describe, point, fix, rewind — is powered by this engine; the surface you drive it from is wicked-studio.*

## How it runs

You normally never start this service yourself:

1. **Through crew — the supported path.** `npx wicked-crew serve` (studio's UI is bundled) spawns this package from npm as a local bridge (`wicked-interactive@^0.15.0` — crew's `INTERACTIVE_DEFAULT_RANGE`, overridable with `WICKED_INTERACTIVE_SPEC`; one bridge per project docs root) and reverse-proxies its entire HTTP surface at `/api/v1/projects/:projectId/interactive/*` on crew's own origin — pure transport, SSE streamed unbuffered both ways. The studio client only ever talks to crew.
2. **Directly, as an API.** `npx wicked-interactive serve --root ~/wicked-interactive/docs` runs the API-only service on a dynamic port (ADR-0022/0025). `GET /` redirects to the recorded studio origin; there is no bundled UI on the supported path.
3. **The dev escape hatch.** `wicked-interactive serve --standalone` (or `WI_STANDALONE=1`) serves the retired SPA shell for local development of the engine itself — not the supported UI.

**Recording demos needs a browser that `npm install` does not provide.** The recorder drives Playwright's bundled headless Chromium (+ ffmpeg for video); on a fresh machine it is provisioned automatically on the first recording (a one-time ~100 MB download, progress on the document thread; opt out with `WI_RECORDER_AUTO_INSTALL=0`). To check or provision it yourself: `npx wicked-interactive doctor` (exit 1 while it cannot record) / `npx wicked-interactive doctor --install`. A recording that cannot run answers with a typed error (`recorder_browser_missing`, `recording_step_failed`, …) carrying the one-line remedy — it is never retried into a dead letter (ADR-0028).

The package also ships a CLI for artifact work — `wicked-interactive create | publish | validate | adopt` (+ `doctor`) — and Claude Code skills (`serve`, `assist`) that put an agent session into the supervising loop the feedback cycle needs (ADR-0010). The plugin install is two steps:

```
/plugin marketplace add mikeparcewski/wicked-interactive
/plugin install wicked-interactive
```

## Exports

`POST /api/export {"version": N, "format": "html" | "pdf" | "pptx"}` writes the file under the
document's `exports/` folder and answers with a `download` URL. What it embeds, and what it does not:

- **Local assets are embedded, from the document only.** Stylesheets, scripts, images and media
  (`src`, `srcset`, `poster`, `<object data>`, SVG `<image href>`, icon/preload links), CSS `url()`
  and `@import` become inline text or `data:` URIs. A reference is read only when its real path,
  after symlinks are resolved, is inside the document's own folder or inside a folder the operator
  approved with `WI_EXPORT_ASSET_ROOTS` (absolute paths, separated like `PATH`). A `../` escape, an
  absolute path elsewhere, a symlink pointing out, a missing file or a `file:` URL is not read: it
  is dropped from the output and reported.
- **Remote resources are not embedded.** An HTML export keeps `http(s):` and protocol-relative
  references as authored, so the exported file still needs the network for them. Writing an HTML or
  PPTX file contacts no host.
- **A PDF export contacts no host unless you ask.** By default the PDF is printed without remote
  images, styles, fonts, scripts or frames, and Chrome's own background requests are refused too.
  Each remote reference in the receipt then has `blocked: true`. Entries of kind `runtime` are URLs
  the page asked for while it was being printed. Add `"allow_remote": true` to load remote content.
  Use it only for a document you trust: its page can then reach any address this machine can,
  including internal ones. `"offline": true` wins when both are set. The `export.generated` event
  carries the number of blocked items as `remote_blocked`. The `--standalone` UI names the blocked
  items after an export and offers to export again with remote content.
- **Every export returns a dependency receipt** in `dependencies`:
  `{ self_contained, embedded: [{ref, kind}], remote: [{ref, kind, remedy, blocked?}], unresolved: [{ref, kind, reason, remedy}] }`.
  `self_contained` is true only when nothing is remote or unresolved. PPTX is built natively
  from the markup and carries no linked resources, so its receipt is always empty. It needs no
  Python: the deck's top-level slides become slides (titles, paragraphs, list items, table rows and
  loose card text; `aside[data-notes-for]` becomes the speaker notes), in the exported version's theme.
- **Strict offline mode:** add `"offline": true`. The export succeeds only when every resource is
  embedded; otherwise it answers `422 {code: "export_not_offline", dependencies}` listing each
  remote or unresolved resource, and creates or replaces no export. A PDF is also refused when the
  page asks for a host while it is being printed.
- The PDF renderer opens its print copy from a one-file loopback `http://127.0.0.1` origin, never
  from `file://`, so neither a resource nor a navigation in the page can reach local files.

For an HTML export, or a PDF made with `allow_remote`, the receipt covers what the markup and CSS
reference. It cannot see a URL that a script builds at runtime, a CSS `image-set()` string, or markup
inside an `<iframe srcdoc>`. A default PDF export refuses those as well, and names the ones Chrome
reports before it finishes printing, up to 200.

## Video chapters and re-cuts

Demo chapters can keep multiple takes, be reordered or trimmed, and use styled captions with
title and end cards. Each render creates a new version with MP4, WebVTT and ASS files, so
version history preserves earlier cuts. These routes are under each document's `/d/:doc` mount:

- `GET /api/demo/cut` — read chapters, takes, style, revision and ffmpeg capabilities.
- `POST /api/demo/takes` — record and render; optional `{chapter}` replaces one chapter's take.
- `POST /api/demo/recut` — send `{rev, chapters, style?}` to reorder, rename, select takes or trim.
- `PUT /api/demo/style` — send `{rev, style}` to change cards and captions and render.
- `POST /api/deck/fit` — send `{version?, stated?}` to check slide overflow and counts at 1920×1080.

Re-cut and style requests require the current `rev`; stale edits return `409 rev_moved`.
Recording takes and rendering require ffmpeg. The default Studio palette and custom colors use
libass for burned-in text where available. Every render writes a WebVTT file.

To use the bundled **Wicked Labs** treatment for one video, read its current revision and send
the style change to `PUT /api/demo/style`. The example assumes revision 3.

```json
{
  "rev": 3,
  "style": {
    "theme": {
      "palette": "wicked-labs",
      "titleCard": { "title": "Plan a workshop visit", "subtitle": "A guide for first-time visitors" },
      "endCard": { "title": "Ready for Saturday" }
    },
    "captions": { "on": true, "burnIn": true, "position": "bottom" }
  }
}
```

The Labs skin draws its cards, chapter numbers and progress locally. Chapter `say` text sits
outside the recording in a top or bottom band. Turn off `burnIn` to leave space for player
captions, or turn off `on` to omit chapter narration. The MP4 has no audio track.

The preset uses the recorder's Chromium, bundled Wicked Sans fonts and local artwork.
It can burn text on ffmpeg builds without libass. On the cut read, `ffmpeg.burnIn` reports
the libass capability and `render.burnIn` describes the saved MP4. If the browser, assets
or text layout prevent rendering, the API returns `video_skin_unavailable` with a hint
and keeps the previous version. Set `theme.palette` back to `skin` for Studio colors or
`custom` to choose your own.

### Import an already styled recording

Crew can mark a native recording that already contains its Wicked Labs graphics by
sending `"sourceStyle": "wicked-labs"` on `POST /api/demo/import` after staging the
segments. If the recorder supplied an introduction, include it as the first chapter.
Interactive keeps the supplied framing and turns off extra cards and captions. The
editor retains the chapter words for later use. The original appearance stays in
`sourceStyle` across trims and restores. Select a video skin or enable cards and
captions to add new effects. Ordinary imports keep their usual defaults.

## What Studio exposes

Every engine capability is reachable over this API. Not every one has a Studio action yet.
Checked against wicked-studio and wicked-crew `main` (2026-11-04):

| Capability | Engine API | Studio action |
|---|---|---|
| Create a document | `POST /api/docs` | Yes |
| Browse documents and versions | `GET /api/docs`, `GET /d/:doc/api/versions` | Yes |
| Point-and-edit / feedback | `wicked.interactive.feedback.submitted` | Yes |
| Chat on the document thread | `wicked.interactive.chat.posted` | Yes |
| Fork / rewind a version | `POST /d/:doc/api/fork` | Yes |
| Retire a document | `DELETE /api/docs/:doc` | Yes |
| Export HTML / PDF / PPTX | `POST /d/:doc/api/export` | Yes |
| List and download exports | `GET /d/:doc/api/export`, `GET /d/:doc/api/export/file/:name` | Yes |
| Export dependency receipt + strict offline | `dependencies`, `"offline": true` on export | No (API only) |
| Load remote content in a PDF | `"allow_remote": true` on export | No (API only) |
| Learn a theme from a page | `wicked.interactive.theme.requested` | Yes |
| Read the learned theme | `GET /d/:doc/api/theme/learned` | Yes |
| Edit / clear the learned theme | `PUT` / `DELETE /d/:doc/api/theme/learned` | No (API only) |
| Attach / list reference sources | `POST` / `GET /d/:doc/api/sources` | No (client wrapper, no UI action) |
| Record a demo through this bridge | `wicked.interactive.demo.requested`, `/api/demo/*` | No (Studio records demos through crew's governed `demo` run instead) |
| Analyze / review a document | `wicked.interactive.review.requested` | No (API only; Studio shows `review.completed` verdicts on the thread) |
| Make a document from a chat | crew creates it through its proxy (`POST /api/docs` with `chat_id` + `proposal_id`), then a governed draft lands it (`draft.completed {run_id, expect_head}`) | Yes: a studio chat's proposal card, then Go (create only; refine, theme and demo proposals are not live yet) |
| Land a draft only on the head its run worked from | `draft.completed {expect_head}`; a moved head lands nothing and emits `wicked.interactive.draft.conflict` | Automatic: crew sends `expect_head` with a chat proposal's draft (no Studio action) |
| Which run made a version | `kind` + `run_id` on `GET /d/:doc/api/versions` entries and `version.created` | No (API only) |

## Moving? The builder UI now lives in wicked-studio

If you used the standalone builder UI — the page this service served at `http://localhost:<port>/` —
here's what changed and where things went.

**The UI moved, the documents didn't.** Everything you've made stays exactly where it was (your
docs root, versions and all). The builder is now a mode inside the merged **wicked-studio** app,
which is where you point, comment, rewind, fork, export and record from. Nothing was dropped in the
move: the [merge design](https://github.com/mikeparcewski/wicked-studio)'s parity ledger had to be
green before this landed. That ledger covers the old shell's actions; engine APIs that never had a
button still have none (see [What Studio exposes](#what-studio-exposes)).

**This service is API-only now.** It still runs, still owns your documents, and still answers every
`/api/*` route — it just doesn't serve a UI:

- `GET /` **redirects** to the studio origin recorded in `<docs-root>/.wi-serve.json`. wicked-crew
  records that origin when it starts or adopts this bridge; you can also record it yourself with
  `POST /api/studio-origin {"origin":"http://localhost:4200"}` or start the service with
  `--studio-origin <url>`.
- With no origin recorded, `GET /` returns a short page saying so — never a blank 404.
- A `?doc=<name>` bookmark still works: a document that belongs to a project lands on that
  document in studio; anything else lands on the board.

**Want the old shell back?** It's still in the box, for local development:

```bash
wicked-interactive serve --root ~/wicked-interactive/docs --standalone   # or WI_STANDALONE=1
```

That serves the retired SPA exactly as before. It is a development escape hatch, not the
supported path — the merged app is where the UI is maintained.

**Some capabilities have no button in studio yet** (see [What Studio exposes](#what-studio-exposes)),
notably *analyze / review* (the reviewer pass over a document). It remains fully reachable over the API — `POST /api/events` with
`wicked.interactive.review.requested` — and the affordance for it belongs to the studio side.

## Why this repo stays live

Asked and answered (twice — 2026-08-24 parity audit, re-verified 2026-08-29; the full record is
ADR-0027 in [`docs/architecture-decisions.md`](docs/architecture-decisions.md)): the UI merge did
**not** move the engine, so this repo cannot be archived. crew resolves `wicked-interactive` (its
`INTERACTIVE_DEFAULT_RANGE`, `^0.15.0` today) from the public npm registry at runtime — archiving would strand a live dependency, deprecating
would announce a migration that never happened, and unpublishing would kill every route under
crew's interactive proxy. The repo stays live, reworded to the engine story it now is.

## Requirements

- Node.js ≥ 20.0.0 (for the wicked-bus peer)
- [wicked-bus](https://github.com/mikeparcewski/wicked-bus) ≥ 2.3.0 — the event backbone the service, studio UI, and agents all share (`npm i -g wicked-bus`); auto-installed on first run if not already present
- macOS, Linux, or Windows
- For the agent-supervised loop: [Claude Code](https://claude.com/claude-code) ≥ 1.0 (the plugin surface)

---

MIT licensed — see [LICENSE](LICENSE). Part of the [wicked-*](https://wickedagile.com) family of local-first, AI-native developer tools — the foundation document engine beneath wicked-crew and wicked-studio.
