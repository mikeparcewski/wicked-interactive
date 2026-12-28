# Changelog

All notable changes to `wicked-interactive`. Versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Added
- A job's result no longer goes over a change made while the job ran, when Crew says which version the job started from (`expect_head` and `if_moved: "aside"` on `draft.completed` and `edit.completed`). It is saved as a version beside the current one, made from the older version, and marked `beside` in `versions.json`. The current version stays current, and a message on the document names both. "Make this the working version" (`POST /api/fork`) works with it as with any version.
  `GET /api/health` says `landing.if_moved: ["aside"]`, so a sender can tell this service from an older one. Without the new fields, results land as before.

### Fixed
- A result that names its starting version no longer takes the number held by an edit that is still with an agent.

## [0.18.0] — 2026-12-28

Minor: a PDF export leaves remote pictures, fonts and styles out by default. Studio 0.25.0 says what is missing and
offers the export again with remote content. Before you upgrade, save open work and let document jobs finish.

### Added
- Each new version of a document records the SHA-256 checksum of its HTML file in `versions.json` (`sha256`), so another program can tell whether that file has changed since. Versions made before this release have none.
- A Wicked Labs style for demo videos, with its own artwork and fonts. `GET /api/demo/cut` lists the palettes this version supports (`supportedPalettes`). Clips imported with `sourceStyle: "wicked-labs"` keep their original dimensions when rendered without cards, an overlay or burned-in captions. Other cut renders use a 1920x1080 canvas.
- Creating a document other than a demo accepts an optional `artifact_kind` (a lowercase editor identifier, validated on create) that is stored in the manifest and returned when listing documents, separate from the export style.

### Fixed
- When another service starts the document service, the local folder picker answers only if that service allows it. Starting it yourself works as before.
- A PDF export no longer contacts any host unless the request sets `"allow_remote": true`. By default, remote images, styles, fonts and scripts are missing from the PDF, and each one the export detects is listed in `dependencies.remote` with `blocked: true`. A document that relies on them needs local copies or `allow_remote`. The `export.generated` event reports how many were left out as `remote_blocked`, and the `--standalone` UI names them and offers to export again with remote content. A PDF export with `"offline": true` is now also refused when the page asks for a host while it is being printed.
- The `--standalone` UI shows an item left out of a PDF by its host and file name only, never with a user name, password, folder, query or fragment. Data that is not a web address is shown by its kind.
- Changing the theme of a document no longer fails when Chrome cannot take one of the check's screenshots at the first try. That one error is tried once more; if it happens again, the request answers 503 `theme_check_unavailable` and no version is made.
- Saving imported speaker notes now replaces the submitted text once, including in PowerPoint. Editing several notes sections together requires an updated Studio. Earlier clients cannot overwrite the later sections. Notes with review anchors remain protected.
- Chrome uses a temporary profile for each PDF export, skips first-run prompts and requests a mock keychain on macOS. If the profile cannot be removed, the service logs a warning and preserves the print result.
- Replies to a submitted edit now carry its `correlation_id`, including when the document has moved on (`head_moved`), so a client can match each reply to its edit. `feedback_receipt: true` in the response to the submission, and in `GET /api/versions`, says this is supported. It does not mean the edit was saved, so a client still needs a timeout.
- Starting or stopping one project's document service no longer drops another project from the list. During an upgrade, the list can still include running services that use the older shared registry.

## [0.17.0] — 2026-11-25

### Added
- **One route, one writer for a demo cut (studio#1140, part A).** `POST /api/demo/recut` takes `{expect_head, ops[], request_id?}`:
  at most 20 chapter ops (`chapter-move`, `-rename`, `-trim`, `-take`, `-say`), folded in order inside the document's
  queue, validated as a whole and rendered once; a bad op refuses the batch and nothing moves. A `chapter-take` resets
  that chapter's trim to the whole take and may name any take in the cut's inventory (`.mp4` included); `say` is one line
  of at most 2000 characters. A `request_id` (≤ 128 characters) is kept on the version; a replay returns that version
  and renders nothing. `GET /api/demo/cut?request_id=<id>` answers `{request_id, version}` once committed, 202
  `{request_id, pending: true}` while that recut is queued or rendering, or 404.
- **`chapter-drop`** removes a chapter from the cut; its takes stay in the inventory, so a restore brings it back. The
  last chapter can't be dropped.
- An op's refusal (400 `invalid_body`) names the op's field (`ops.<i>.outSec`) and a `reason`: `unknown`, `dropped`,
  `self`, `last_chapter`, `out_of_take`, `too_short`, `format` or `unsupported`. A trim is checked against its chapter's take as folded
  so far; an op checks only what it touches, so a recorder's long label or multi-line narration elsewhere never refuses it.
- `GET /api/demo/cut` says the document's `head` beside the cut's `version` (they differ when a page version sits over the cut).
- `expect_head` (the manifest head) guards recut, `PUT /api/demo/style`, `POST /api/demo/restore` and `POST /api/demo/takes`:
  a moved head is 409 `head_moved {head}`. The old bodies (`rev`, no `expect_head`) work unchanged.
- `GET /api/demo/cut` returns each chapter's `startSec` and `durationSec`, and the `render` entry of the version read.

### Changed
- **A cut's state is the snapshot of its newest cut version** (a manifest version with a `render` entry), committed by the
  manifest write; `demo-cut.json` stays as the marker and for older readers (written before the manifest, except on an
  old-style cut, where it follows it). A crash before
  the manifest write leaves the previous commit in force. A legacy cut with no snapshot is verified once against the
  marker's `version` and backfilled, otherwise edits answer 409 `cut_unverified`; a full "Record it again" then starts
  a verified cut, and an intact earlier version still reads back. An old-style cut (a marker, no cut version yet) gets
  its new marker only after the manifest commits, and an import that committed keeps its takes even if a later step
  fails. A restore with `expect_head` checks the head before the rev. A dropped chapter stays dropped when its chapters
  are recorded again (the new take joins the inventory).
- Every other writer refuses a demo cut with 409 `cut_document`: the head re-theme, deck ops, and the feedback, edit,
  draft and demo bus handlers (a non-retryable `status.posted`), as fork already did.

## [0.16.2] — 2026-11-12

Patch: a demo recording streams when the documents live under a dot directory (#349). Spawned by wicked-crew
0.18.14, whose interactive floor moves to `^0.16.2`.

### Fixed
- A demo's recorded video, captions and poster stream again when the documents live under a dot directory (the default ~/.wicked-crew): the recording route allows dot segments like the export route (#171).

### Changed
- **Governed floors rebuild `better-sqlite3` offline after install.** `.wicked/checks.json` now declares
  `"native_rebuild": ["better-sqlite3"]`, so a floor that installs with `--ignore-scripts` still builds the native
  addon the bus client needs, and the bus-backed tests can run there.

## [0.16.1] — 2026-11-10

Patch: the bridge listens on loopback only (#344, #346).

### Security
- **The bridge listens on loopback only** (#344). It used to bind every interface, so documents and the bridge API
  were reachable from the local network. It now binds `127.0.0.1`, plus `::1` when the host has IPv6 (a client that
  resolves `localhost` to `::1` still connects), and never `0.0.0.0` or `::`; there is no option to widen it. The
  free-port probe checks the same addresses and treats a port another process already answers on as taken.

## [0.16.0] — 2026-11-08

Minor: a demo video's cut keeps its history, so you can go back to an earlier cut and make it the working version;
forking a document that has a cut is refused (restore the cut instead). #341.

### Added
- **A demo cut keeps its history, and an earlier version can be restored.** Every render writes the cut it was made
  from beside its page (`_v<N>.cut.json`: chapters, trims, takes, style). `GET /d/:doc/api/demo/cut?version=N` reads
  that version's cut in the same shape as the head read (404 `no_snapshot` for a version rendered before this).
  `POST /d/:doc/api/demo/restore {rev, from}` renders version `from`'s cut as a new version whose parent is the head
  (the manifest entry carries `restored_from`); a moved cut is 409 `rev_moved`, a take that is gone is 409
  `take_missing`, and takes a later full re-take dropped from the list are kept.

### Changed
- **`POST /api/fork` refuses a document with a demo cut** (409 `cut_restore`): forking its storyboard page moved the
  head without the cut. Restore a cut with `POST /api/demo/restore`.

## [0.15.1] — 2026-11-06

Patch: a restyle that changes nothing is never recorded as one, checked by comparing rendered pixels (F8), and
PowerPoint export is built in Node with `pptxgenjs`, so it works on a stock install (#322); both in #338.

### Fixed
- **A restyle that changes nothing is no longer recorded as one (F8).** `PUT /d/:doc/api/theme/learned {apply: true}`
  renders the head and its re-themed copy in headless Chromium and compares their pixels (the whole page at
  1440 px wide, plus 820 and 390 px when the document has media or container queries) before it writes anything.
  The render is sealed: page scripts and the network off, local assets inlined, CSS animations settled and SVG
  animations paused, Chromium's sandbox on (`WI_RENDER_NO_SANDBOX=1` opts out where a container can't provide one),
  one render at a time, one 30 s deadline from the request's arrival. When the pixels match (a deck whose own CSS
  hard-codes every colour, as decks drafted before the theme tokens do), it writes neither a version nor the learned
  theme and answers `{written: false, version: null, unchanged: true, reason: "no_visible_change", message}`. A
  version that can't be rendered faithfully offline (a remote or missing resource, a render that differs from
  itself, too large) is `422 {code: "theme_unverifiable", error}`. With no browser, or past the deadline, the answer
  is `503 {code: "theme_check_unavailable", hint}`. Nothing is written on any of these. Tokens byte-identical to the
  head's theme still write the learned theme and answer `{version: null, unchanged: true}`, as before.
- **PowerPoint export works on a stock install (#322).** The deck is built in Node with `pptxgenjs` (4.0.1, exact
  pin) instead of the vendored python-pptx script nothing installed. Slides, titles, body text and speaker notes as
  before, plus loose card text, table rows, line breaks and preformatted lines that the old builder dropped or
  flattened, and form-field values; hidden copy, the page `<title>`, SVG titles and definitions stay off the slides
  (a hidden slide is kept blank); characters XML can't carry are removed. Every slide core/deck.js counts is
  exported, whatever wraps it. Drawn in the exported version's own theme
  (translucent colours composited) rather than always the default. The response now carries `slides`.

### Changed
- **The theme tokens win over a document's own declarations of them.** The theme block's variables sit on
  `:root:root`, so a draft that also declares `--wi-*` on `:root` still wears the theme it is given. New tokens:
  `--wi-success`, `--wi-warning`, `--wi-error`, `--wi-size-subheading`.

### Removed
- `vendor/pptx/html_to_pptx.py` and the python-pptx dependency (the `PPTX_DEP_MISSING` error is gone).

## [0.15.0] — 2026-11-03

Minor: an optional `expect_head` lets a generated draft land only on the head its run worked from, and every version
landed after version 0 records the run that made it, or null (I1, #323).

### Added
- **A generated draft lands only on the head its run worked from (`draft.completed {expect_head}`).** The head
  check runs on the document's queue, the rule `POST /api/fork` already follows. If the head moved (someone edited
  the document while the run worked), nothing lands and the service emits one new
  `wicked.interactive.draft.conflict {document_id, project_id, run_id, expect_head, actual_head}`, so a hand edit is
  never overwritten. A redelivered draft whose run already landed on that head is announced again, not reported as a
  conflict. Without `expect_head`, a draft lands on the current head as before.
- **Every version says which run made it.** `draft.completed`, `edit.completed` and `PUT /d/:doc/api/theme/learned`
  accept an optional `run_id`. Each new manifest entry (`GET /d/:doc/api/versions`) records `kind` and `run_id`,
  which is null when no run made the version (a hand edit, a fork, a person's re-theme). An entry recorded before
  this release has neither key, so a reader can tell "by hand" from "unknown". Version 0, the root a document starts
  from, carries neither key either.
- **`version.created` always carries `parent`, `kind` and `run_id`** (null for hand versions), on every path:
  feedback, deck ops, structural edits, drafts, demos, demo cuts, forks and theme applies.

### Changed
- **A malformed `expect_head` or `run_id` lands nothing.** On the bus the command answers with
  `status.posted {state: "error", code: "invalid_landing", retryable: false}` (not retried); the theme PUT answers
  400. Absent or null fields behave exactly as before.

## [0.14.1] — 2026-10-17

Patch: the over-cap upload fixes that failed the 0.14.0 release on macOS and Windows. 0.14.0 was tagged but never
published; 0.14.1 ships its changes too.

### Fixed
- **An over-cap upload gets its 413 instead of a reset connection, on every OS.** `PUT /d/:doc/api/theme/source`
  and `PUT /api/demo/import/:chapter` answered 413 (`Connection: close`) while the caller was still sending.
  Node closes the socket as soon as that answer is written, with request bytes still unread, so the close went
  out as a reset: the caller saw `ECONNRESET` (Windows) or `EPIPE` (macOS) and never read the 413. Both routes
  now drain the rest of the body first and answer once it is read. This failed the v0.14.0 release's macOS and
  Windows test legs, so 0.14.0 was tagged but never published.
- **A refused demo-import upload leaves no `.part` file.** The temp file was removed before its write stream
  had opened it, so the stream created it again afterwards. It is now removed once the stream has closed, on
  the over-cap and failure paths, before the answer is sent.

### Changed
- **PR CI runs the unit tests on macOS and Windows too (`test-os`)**, as the tag's release workflow does.

## [0.14.0] — 2026-10-17

### Changed
- **Docs say demos are captioned, not narrated.** The recorder burns in on-screen captions and title cards and renders without an audio track (`demo-cut.js` passes `-an`), so the README and CLAUDE.md now say "captioned walkthroughs (no voice-over)". The wi.* redirect page calls studio "where you direct your coding agents" instead of "the orchestrator IDE".

### Added
- **A theme learn's PDF or image can be uploaded (`PUT /d/:doc/api/theme/source`).** Studio's "Learn from
  a brand" no longer asks for a file path the operator cannot know. The file's bytes ride a raw body as
  `application/pdf` or `image/png|jpeg|gif|webp`, checked against their first bytes, at most 20 MB, one
  upload at a time per document. They land in the document's `theme/` directory beside the pages a URL
  learn grabs. The answer is `{document_id, path, format, bytes}`: the path that `theme.requested {path}`
  then names, so the learn reads the file in place as before. Nothing is served back.
- **The demo recorder can record with an installed browser (#302).** `WI_RECORDER_CHROME` names the
  browser's executable (for example the installed Google Chrome), and the recorder and the theme grab
  launch it instead of Playwright's bundled browser. The preflight then checks (and, with auto-install
  on, provisions) only Playwright's ffmpeg, which still encodes the video. A configured executable that
  does not exist is refused, and nothing is downloaded. `doctor` reports what a recording launches.
  With nothing set, the recorder behaves as before.

## [0.13.0] — 2026-10-14

### Added
- **Import a cut from takes recorded elsewhere (`PUT /api/demo/import/:chapter`, `POST /api/demo/import`).** A caller (wicked-crew, for a demo run's segments) stages each chapter's video bytes, then names the chapters: `{title?, url?, chapters: [{id, title, say?}]}`. Each staged file becomes that chapter's first take, whole (its duration read by ffmpeg), and the cut renders once, following the studio skin. Only a document without a cut accepts an import (`409 cut_exists` otherwise), and a chapter that was never staged gets `409 not_staged`.
- Video chapter takes, reordering and trimming, caption styles and sidecars, and a deck slide fit check.
- **Deck operations and stable slide ids (DES-PRESENTATION-EDITOR-001 I-D1).** A deck's top-level slides
  now carry a `data-slide-id`. It is assigned once and kept: an id derived from the slide's content when
  the slide is first seen, so the same HTML always gets the same ids. A deck's slide order is its
  document order. The positional `section-{i}` / `slide-{i}-…` anchors stay rendering details.
  `POST /d/:doc/api/deck {expect_head, op}` applies one op and makes one version, with no model:
  `slide-insert` (a copy of a layout slide's structure with its text cleared), `slide-duplicate`
  (fresh anchors, notes kept), `slide-move` and `notes-set` (speaker notes, kept as text in a hidden
  `<aside class="notes">` in the slide). `expect_head` is required. A moved head is a 409
  `head_moved` and nothing is written. A slide the version does not have is a 422 with its reason, a
  document that is not a deck is a 409 `not_a_deck`, and a move that changes nothing makes no
  version. The ops go through the feedback pipeline, so lineage, the INV-2 gate and the no-phantom-
  version rule are unchanged. The same ops are accepted as `feedback.submitted` items. That event also
  takes an optional `expect_head`: when the head has moved, the batch is refused and a `head_moved`
  status error is posted. The PowerPoint export writes each slide's notes to its notes page, never
  onto the slide.

- **A deck's review: slide approvals and the audience (DES-PRESENTATION-EDITOR-001 I-D2, the approvals
  half).** `GET /d/:doc/api/deck/review?version=` lists each slide of a version with the newest
  decision on it. `POST /d/:doc/api/deck/decisions {version, slide_id, decision, note?}` records
  `approved`, `changes_requested` or `cleared` on a slide as it reads in that version. An approval
  carries forward to a later version only while the slide's content hash is unchanged (`current:
  true`). Otherwise the review says on which version it was given, and that the slide has changed
  since. Moving a slide keeps its approval; editing its words, colours or notes does not.
  `PUT /d/:doc/api/deck/audience {version, preset, label?}` records the deck's audience
  (`exec`/`eng`/`customer`, or `custom` with its words). `POST /d/:doc/api/deck/proposal
  {base, preset, label?}` opens one audience proposal at a time (409 `proposal_open`), and
  `POST /d/:doc/api/deck/proposal/close {outcome: kept|dropped, version?}` closes it. Each write is
  announced as `wicked.interactive.slide.decided` or `wicked.interactive.audience.changed`. These are
  review records only: no run's gate reads them.

### Changed
- **The demo video follows the studio skin by default.** Video style gains `theme.palette`: `"skin"` (the default) or `"custom"`. With `"skin"`, each render reads wicked-crew's `GET /api/v1/appearance/video-palette` (the operator's Workspace → Theme) and uses its canvas, ink, accent and typeface for the title and end cards, captions and accent, instead of a fixed palette. The recorder's narration band does the same. When crew gives no answer, a neutral graphite fallback is used. `GET /api/demo/cut` reports the skin and the resolved colours. Choosing a colour or font switches the style to `"custom"`. `Archivo` joins the font list.

### Fixed
- **A legacy deck's no-op batch mints no version.** The unchanged check now compares against the base
  as the pipeline would prepare it, so slide ids added on the way are not counted as a change.
- **The PowerPoint export has the deck's slides, no more and no fewer.** The builder now reads a slide
  the way the engine does: a top-level `section`, `[data-slide]` or `.slide` (nested ones stay part of
  their slide), never a void element and never anything inside a notes aside. A blank inserted slide
  is kept. Content before the first slide is folded into it in reading order instead of becoming a
  slide of its own.

### CI
- The unit tests run with python-pptx installed (a venv), so the PowerPoint read-back tests run
  instead of skipping.

## [0.12.0] — 2026-10-10

### Security
- **Export reads only the document's own asset files** (#287, #289). Export used to resolve every
  local stylesheet, script, image and CSS `url()` with `path.resolve` and read it, so a `../` path,
  an absolute path or a symlink in a document pulled any file the bridge could read into the export.
  Each reference is now realpathed (so symlinks are judged by where they point) and embedded only
  when it sits inside the document folder or a root the operator approves with
  `WI_EXPORT_ASSET_ROOTS`. Anything else is not read. It is dropped from the output and reported.
  The rule also covers `srcset`/`imagesrcset`, `poster`, `background`, `<object data>`, SVG
  `<image href>`, icon/preload links and CSS `@import`. Chrome renders the PDF print copy from a
  one-file loopback http origin instead of `file://`, so the page cannot load or navigate to local
  files.

### Added
- **Every export returns a dependency receipt** (#288, #289). `POST /api/export` answers with
  `dependencies: { self_contained, embedded, remote, unresolved }`. Remote resources are never
  fetched, and they stay links. PPTX carries no linked resources, so its receipt is empty.
- **Strict offline export:** `POST /api/export {"offline": true}` succeeds only when every resource is
  embedded. Otherwise it answers `422 {code: "export_not_offline", dependencies}` and writes nothing.

### Changed
- The README's "self-contained / nothing to install" export line now says what ships: local assets
  embedded, remote resources still need the network. The README gains an **Exports** section and a
  **What Studio exposes** matrix showing which engine APIs have a Studio action.

## [0.11.1] — 2026-10-08

### Added
- **`serve` echoes crew's spawn token into the lockfile** (#271, wicked-crew#509). When the bridge
  starts with `WICKED_BRIDGE_SPAWN_TOKEN` in its environment, it writes the value to
  `<root>/.wi-serve.json` as `spawnToken`. crew passes a random token on every spawn and treats the
  bridge as its own when the lockfile echoes it, so it no longer needs a `ps`/PowerShell parent-pid
  walk to tell. When the variable is absent or empty, no key is written. That is the case for an
  operator's own `serve`, and crew keeps its old check for it. The token survives the studio-origin
  rewrite of the lockfile (`POST /api/studio-origin`).

## [0.11.0] — 2026-10-08

### Added
- **`GET /api/export` lists a document's finished exports** (#236, #261). It returns
  `[{version, format, name, bytes, generated_at}]` for every file in the doc's `exports/` shaped like
  a download name (`<base>_v<N>.<html|pdf|pptx>`). The PDF prep copy and unrelated files are left
  out, and a read never creates the directory. crew's `/d/:doc/api/*` proxy carries it unchanged, so
  a reloaded client can find its exports again without guessing download names.

### Fixed
- **Learning a look from a URL works on a fresh install** (#264). The theme grabber launched
  Playwright into the bridge's `PLAYWRIGHT_BROWSERS_PATH`, which only the recorder preflight ever
  filled, so every grab on a state home that had never recorded a demo failed with a raw
  `browserType.launch: Executable doesn't exist` stack. Before launching, the grabber now runs the
  recorder's preflight (`ensureRecorderBrowser`): a probe that does not launch anything, then a
  one-time provision with the bundled CLI when the browser is missing, reported as `working` status
  lines. `WI_RECORDER_AUTO_INSTALL=0` still turns provisioning off. A missing browser, a failed
  install or a failed launch comes back typed on `status.posted` and `error.raised`: `source:
  "theme"`, a stable `code`, `retryable: false` and a one-line `remedy`. A launch that finds no
  executable is no longer retried.
- **Demo recorder residuals (wicked-interactive#211, #210).** The caption is a translucent band (dark at .62 alpha, no blur, slimmer, `meta.captionPosition: "top"` to move it off a bottom-anchored UI) instead of the opaque 70 px gradient that covered what the narration described; every caption hold is capped (`CAPTION_HOLD_CAP_MS` 3 s, default `DEFAULT_HOLD_MS` 2 s — `meta.captionHoldMs` / per-step `holdMs` above the cap are clamped) so a step never freezes the clip on one frame; the poster is the FIRST step's thumbnail (its settled view, caption cleared; the clip at 2 s only when no step left one), not a fixed 2 s grab that caught a pre-hydration dashboard; and the storyboard's `<video>` carries that poster and lists the h264 mp4 first with the webm as fallback — the same shape as `/api/demo/player/:version` — so the conversion and poster the recorder produced are finally served (a recording without ffmpeg renders webm-only, as before). A failed attempt keeps its partial clip as `recordings/_attempt-<n>.failed.webm` (its step thumbnails as `_attempt-<n>.stepNN.png`) instead of leaving `page@<hash>.webm` orphans nothing references; the typed failure carries it as `attempt_video` (additive wire field on `status.posted` / `error.raised.context`) and the human line names it. Every narrated line is ANSI-free (`stripAnsi`, exported from `recorder-preflight.js`): the install CLI's dim codes used to reach the thread as literal `[2m` / `[22m`. A demo created with a brief seeds that brief as the first `conversation.jsonl` entry (as "from my content" docs already did), so `GET /d/:doc/api/conversation` restores what the user asked for. `test/recorder-smoke.mjs` now also checks the mp4 / poster / storyboard sources and the clip's static share (`freezedetect`, must be < 0.3 against an animating page).

## [0.10.0] — 2026-10-01

### Added
- **`POST /api/fork` takes an optional `expect_head`** (studio rebuild C5). When it is set and the
  manifest head is a different version, the fork answers `409 {error: "head_moved", head}` and
  creates no version. The check runs inside the per-doc queue, so a version queued ahead of the
  fork is seen. Without `expect_head` the fork behaves as before; a non-integer value is a 400.
  This lets an Undo of a touch edit refuse instead of burying a version an agent landed in between.
- **wicked-crew may answer reviews** (EP-I1). `wicked.interactive.review.completed` now has two
  allowed producers, the agent and crew (`wi-crew`). It is still not UI-emittable. Its schema gains
  optional `version` and `findings: [{wid, severity, sentence}]`. `review.requested` now requires
  `version`: `POST /api/events` stamps the doc's head when the browser leaves it out, and answers 400
  (nothing emitted) for a value that is not an integer version of the doc, `null` included.
- **Learned theme write route** (EP-I2). `PUT /d/:doc/api/theme/learned {tokens, apply}` checks the
  tokens against the theme grammar, writes `theme/learned.theme.json` and, with `apply: true`, lands
  one re-themed version of the head inside the per-doc queue, announced as
  `version.created {kind: "theme"}`. The schema's `kind` enum gains `theme`. Re-sending the same
  tokens lands nothing (`{version: null, unchanged: true}`). `DELETE` on the same path removes the
  file, so later versions stop wearing it; Undo is a fork from the parent plus that DELETE.

### Security

- **A content-edit applies its value as text, never as markup** (#247). `regenerate()` now sets the
  target's text instead of its inner HTML, so typed or pasted `<b>x</b>` or `<img onerror=…>` lands
  as escaped characters in the saved version and in every HTML export. The AC-10 stale check and the
  INV-2 wid guard are unchanged. A content-edit aimed at a raw-text element (`script`, `style`,
  `xmp`, `iframe`, `noembed`, `noframes`, `noscript`, `plaintext`, `template`), whose text
  serializes unescaped, is rejected with `content-edit-raw-text-element:<tag>`. The assist skill's
  edit-routing reference now says content edits are plain text only.
- **A style-edit must fit a declared property/value grammar** (#247, `src/core/style-grammar.js`).
  Properties outside the allowlist, functions other than `rgb/rgba/hsl/hsla/calc/min/max/clamp`
  (so `url(`, `expression(`, `image-set(`), declaration breakouts (`;`, `{`, `}`), CSS escapes and
  `!important` reject the whole item with a `style-edit-rejected:<detail>` reason; nothing is
  partially applied.
- **Learned-theme tokens must fit a per-field grammar** (EP-I2, `src/core/theme-grammar.js`).
  `themeCss` puts token values straight into CSS custom properties, and a learned theme is applied
  at every version-creation, so a value such as `red;}body{background:url(…)}` used to ride into
  every later version. Colours must be hex, numeric `rgb/rgba/hsl/hsla` or `var(--wi-…)`; fonts must
  be lists of plain family names; sizes and spacing must be `px|rem|em|pt` lengths; a shadow must be
  `none` or at most two simple shadows; `name` must be an identifier. `;`, `{`, `}`, `<`, `url(`, `\`
  and newlines are refused anywhere. The check runs at the PUT route (400, nothing written) and in
  `resolveLearnedTheme`. A file written any other way that fails the check is ignored, the doc falls
  back to its named theme, and a `status.posted` error says why. The readback then answers 404.

## [0.9.4] — 2026-09-28

### Fixed
- **Demo recordings are read-only** (wicked-crew#565, #235). A spec step that submitted a form or
  clicked Launch / Approve on the live app it recorded did that work for real. The recorder's
  browser context now aborts every request whose method is not GET/HEAD/OPTIONS, on every origin
  (service workers blocked; page → server WebSocket frames dropped), and fails the step that sent it with a typed RecorderError
  `side_effect_blocked` carrying `step` and `request: {method, url}` (query dropped). A write sent
  outside any step fails the recording too. `meta.mode` other than `"read-only"` is refused as
  `recording_spec_invalid`: nothing stands up a disposable target a demo may change.
- **`wicked-interactive dry-run <demo.spec.mjs>`** (wicked-crew#500): executes a spec headless and
  read-only with no video, trace, thumbnails, caption holds or version, and exits 1 with the typed
  error on the first failing step. `recordDemo(dir, { dryRun: true, specPath })` is the same path.
  crew runs it as a phase of the governed spec run, so an unrunnable spec fails the run instead
  of the recording.
- **A failed recording still reads `failed` after a bridge restart** (wicked-studio#278). The last
  terminal recording state (`recorded` / `failed`, with the step, reason and remedy) is written to
  `<doc>/demo-status.json` and read back by `GET /api/demo/status` when the bridge starts.

## [0.9.3] — 2026-09-14

### Fixed
- **Bus identity per served root — two bridges on one bus no longer share a cursor**
  (F-RC1-120, #227; DES-L7 §5 I1). Every bridge registered the FIXED plugin names
  `wi-service-bridge` / `wi-service-commands`; wicked-bus keys one cursor per (plugin, filter),
  so a second bridge on another docs root (a crew project partition, a second daemon) drained
  the first root's commands — and, finding no such doc under its root, **acked them silently**:
  "I asked for a demo and nothing recorded — the other project's bridge ate it." Now the plugin
  names are `wi-service-bridge@<h8>` / `wi-service-commands@<h8>`, `h8` = first 8 hex of sha256
  over the resolved root (`bridgeRootId`), so each root holds its own two cursors (`latest`
  init, live events only). Legacy rows stay inert — never polled, never deregistered (a
  still-running 0.9.2 bridge would hit WB-006). `wicked-interactive serve` prints `bus identity:
  <h8>`.
- **Frames for a doc that is not under this root are refused loudly, BEFORE the SSE fan-out**
  (#210/#278 "the thread forgets"). The bridge handler fanned every bus frame to its SSE clients
  and tried the transcript write under the wrong root (ENOENT, swallowed) before checking the
  doc; the command handler acked unknown docs with a bare `return`. Both now `refuse()` first:
  `GET /api/health` gains `plugin: {bridge, commands}` and a counter `unknown_doc_refused`, and
  one `warn` line per (handler, doc) names the type, doc and root. On any host where two roots
  share a bus, `unknown_doc_refused ≥ 1` is EXPECTED — it is the mechanism proof, not an alarm;
  each handler counts its own refusal (a foreign command is refused by both, so it counts twice).
  An own-root transcript write that fails now warns once per doc instead of staying silent, and
  `wicked-interactive create --help` no longer describes the deleted loopback default.
- **No hidden crew-API default — `WICKED_CREW_API` unset fails closed everywhere** (F-RC1-122,
  R-L7-a). Six sites defaulted to `http://127.0.0.1:7701`, so a bridge nobody pointed at a daemon
  talked to whatever sat on that port. `resolveCrewApi()` now returns `null` when unset and every
  consumer says so: `GET /api/preflight.crew_available` = `false` (nothing dialed);
  `GET /api/crew/projects` → `{available:false, projects:[], reason:"WICKED_CREW_API unset"}`;
  `POST /api/crew/projects` → **503** `no crew API configured (set WICKED_CREW_API)`;
  `POST /api/docs` with `project` → **502** with the same message and nothing created;
  `GET /api/docs/:doc/activity` skips the runs probe (`run: null`); `wicked-interactive adopt`
  without `--crew-api` → exit 1 with the message; `serve` prints `crew API: none (WICKED_CREW_API
  unset — project binding and the project picker are off)`. Crew-spawned bridges always carry the
  variable; a hand-started bridge crew adopts keeps whatever env it has — stop it and let the
  next request respawn it.
- **`install_command` and the doctor remedy carry `PLAYWRIGHT_BROWSERS_PATH`** (F-RC1-121, #228,
  R-L7-d). The variable moves where Playwright LOOKS, not only where it installs, so a bare
  `wicked-interactive doctor --install` run in a terminal filled the GLOBAL cache while a bridge
  spawned with the variable kept reporting the browser missing. When the variable is in force,
  `install_command` = `PLAYWRIGHT_BROWSERS_PATH="<path>" node "<cli>" install <browser>` and
  `remedy` = `PLAYWRIGHT_BROWSERS_PATH="<path>" wicked-interactive doctor --install` (wire,
  doctor, and the classified launch errors alike); `serve` prints `recorder browsers: <path>`.
- **Doc-name slugs never end in `-`** (#212): `slugify` cut the 64-char limit AFTER stripping
  edge hyphens, so a cut that fell on a separator shipped `…-`; it now cuts, then strips.

### Removed
- **`wicked-web` runtime dependency** (L10-10). The site chrome was pinned in the ROOT
  `package.json` although only `site/` (its own package) consumes it — every `npm install` of the
  bridge pulled the whole Astro/Vite tree (279 packages) for nothing. Removed; `site/package.json`
  keeps its own pin.

## [0.9.2] — 2026-09-13

### Fixed
- **The demo recorder preflights and provisions its browser; a missing browser is a typed,
  terminal error — never a retry loop** (F-RECON-012 BLOCKER, F-RECON-014). `npm install`
  never provisions Playwright's browser, nothing in the install chain ran `playwright install`,
  and nothing preflighted the recorder — so on a fresh machine every recording died on its first
  line (`browserType.launch: Executable doesn't exist at …/chromium_headless_shell-<rev>/…`), the
  command loop retried the deterministic failure three times in four seconds and dead-lettered
  it, the thread showed Playwright's ASCII box three times, and the studio blamed "the generation
  service". Now: (1) a launch-free **preflight** (`src/service/recorder-preflight.js`) asks the
  BUNDLED Playwright CLI what a recording needs (`install --dry-run` — headless shell **and**
  ffmpeg, which video capture requires) and checks each install location for Playwright's own
  completion marker; (2) on the first `demo.requested` the materializer **provisions** what is
  missing with that same bundled CLI (never a foreign `npx playwright`, whose version's browsers
  the bridge would not launch) — progress narrated on the thread, 10-minute cap
  (`WI_RECORDER_INSTALL_TIMEOUT_MS`), opt-out `WI_RECORDER_AUTO_INSTALL=0`; (3) every recorder
  failure is a **typed `RecorderError`** on the wire — `wicked.interactive.status.posted
  {state:"error", code, source:"recorder", retryable:false, remedy, …}` plus
  `wicked.interactive.error.raised {source:"recorder", error:<code>, context}` — with stable
  codes `recorder_browser_missing` · `recorder_browser_install_failed` · `recorder_launch_failed`
  · `recording_spec_missing` · `recording_spec_invalid` · `recording_step_failed` (names the
  step) · `recording_failed` · `recording_in_flight`, and the one-line remedy
  (`wicked-interactive doctor --install`, plus the exact `node <bundled cli> install …`); (4) the
  materializer **acks** a recording failure (one honest error per request — the same spec on
  the same machine replays the same failure) instead of throwing into the retry → dead-letter
  path; (5) **"Re-record" follows the wire**: `POST /api/events` refuses a `demo.requested`
  while one is in flight for the doc (`409 recording_in_flight`) and, with auto-install off,
  refuses it up front when the browser is missing (`503 recorder_browser_missing`) instead of a
  200 that fails seconds later; `GET /d/:doc/api/demo/status` exposes the per-doc recording
  state (`idle` · `preflight` · `installing` · `recording` · `recorded` · `failed`, with
  `error`, `step`, `progress`, `in_flight`) plus the browser snapshot; (6) `GET /api/preflight`
  carries the recorder snapshot (`recorder.ok/missing/remedy/install_command/auto_install`) so a
  skin can say so BEFORE a multi-minute spec run is spent, and `POST /api/demo/browser/install`
  provisions on demand; (7) a new CLI **`wicked-interactive doctor [--install] [--json]`**
  (alias `--check`) reports the recorder browser, the sibling install gate and crew
  reachability — exit 1 while the recorder cannot record. CI gains a `recorder-provision` job
  that runs the real path on ubuntu: doctor MISSING → `doctor --install` → READY → a real
  two-step recording.
- **Every block with visible text carries a `data-wid`** (F-RECON-004). Only the semantic tags
  (`h*`, `p`, `li`, `td`, …) were anchored, so a brochure's hero fact strip (`div > span…`),
  footer requirements block, flow badges and KPI tiles were un-pinnable: a comment pinned on the
  strip resolved to the nearest anchored block (the hero paragraph) and the design edit landed,
  with perfect anchor fidelity, on the wrong block. `instrument()` now runs a second pass that
  anchors every remaining **text block** — an element with visible text whose text is its own
  or lives in inline children — as `slide-{n}-block-{k}` (block-level tags) or
  `slide-{n}-text-{k}` (inline), skipping `aria-hidden` decoration and the new author opt-out
  `data-wi-no-anchor`. Additive: semantic ids and section anchors are unchanged (own counters),
  pre-existing ids are preserved (INV-1), re-instrumenting is a no-op. New helper
  `unanchoredTextBlocks(html)` states the invariant (empty after instrumentation).
- **No phantom versions** (F-RECON-005). A feedback batch that changed nothing — structural-only
  (the edit is the agent's to make), or deterministic edits that were all stale / rejected /
  no-ops — still landed `_v{n}.html` byte-identical to its parent and announced
  `version.created`, so the version strip, the export menu and the thread ("v3 landed") offered
  a version that changed nothing, and the real edit landed as v4. Now a version is minted only
  when the prepared bytes differ (sha-256). The unchanged batch keeps its reserved number on
  `_v{n}.md` (the handoff id crew's edit seam dedupes on — unchanged wire semantics), announces
  no `version.created`, and `feedback.processed` gains additive `landed:false` / `unchanged:true`
  / `base_version` / `feedback_file`; the follow-on `edit.completed {version:n}` resolves its base
  through the feedback file's `base_html` and lands as **v{n}** — the number the ask reserved —
  recording `feedback_file: "_v{n}.md"` on it.

## [0.9.1] — 2026-09-11

### Fixed
- **Export honours the author's page geometry — plain `<section>`s are not a slide deck**
  (F-050 / F-4R2-015). The exporter classified any document with 2+ top-level `<section>`s as a
  deck and injected `@page { size: 13.333in 7.5in }` + `100vh; overflow:hidden; break-after: page`
  onto every section — into the PDF render AND the HTML download — so a correct two-page A4
  brochure exported as 9 landscape 16:9 pages (three of them blank), and the delivered `.html`
  printed the same way from any browser. Now: (1) an author-declared `@page` is never overridden
  (only `@page` pins the paper; author `.page`/`.wi-page` wrappers or `break-after: page` are
  kept and stop the exporter from forcing one slide per page), and a doc created with `style`
  `web`/`doc`/`brochure` always exports as a document; `@page` is read from print-scoped CSS
  only — a comment, a string literal, `@media screen` or `<style media="screen">` never counts;
  (2) a deck must DECLARE itself — `[data-slide]` / `.slide` / `.wi-slide` markers at document
  level, `data-wi-kind="deck"` on a wrapper, or `style: "ppt"` — plain semantic sections never
  do; an EXPLICIT deck (`style: "ppt"` / `data-wi-kind`) that also declares `@page` keeps one
  slide per page on the author's paper; (3) the HTML export carries no print
  injection at all (document head only), and the PDF-prep copy gets page geometry only for a
  declared deck (a document gets a render-safety baseline: animations off, reveals completed,
  `print-color-adjust`); (4) `POST /api/docs` `style` is now recorded on the manifest (it was
  dropped after the `doc.created` emit) and surfaced by `GET /api/docs`; (5) the export response
  and `wicked.interactive.export.generated` carry additive `layout` (`document`|`deck`),
  `layout_source` (documented vocabulary, `LAYOUT_SOURCES`), `page_size` (measured from the
  PDF, e.g. `A4 portrait`) and `pages` so the UI can show what was produced. Behaviour change for undeclared decks: a deck built from plain
  `<section>`s now prints in its own flow — add `class="wi-slide"` (or `data-wi-kind="deck"`)
  to get 16:9 one-slide-per-page again; the skill references are updated accordingly.
- **`.codegraph/estate.db` (+ `-shm`/`-wal`) is no longer tracked** (#213). A fresh clone shipped an in-tree
  code graph that an older wicked-core adopted as the live graph and wrote into, dirtying every onboarded
  checkout; the graph is per-checkout, built by `wicked-estate index` under the daemon state home
  (wicked-core#406). The files are untracked (local copies are left on disk) and `.codegraph/` is ignored.
- **`DELETE /api/docs/:doc` outbox: `wicked.interactive.doc.retired` can no longer be lost
  forever** (#198). The tombstone write preceded the bus emit, so a failed emit (bus
  unavailable, process death in the post-write window) left the event permanently missing;
  a retry answered `already_retired` with no re-emit. Fix: an outbox marker
  (`retired-event-pending.json`) is written atomically alongside the tombstone; the service
  emits-then-clears on the happy path, and a surviving marker is drained on repeat `DELETE`
  and on boot. A repeat `DELETE` with no pending marker is byte-identical to before (same
  `already_retired` response, original `retired_at`, no `event_id`).

## [0.9.0] — 2026-09-01

### Added
- **Docs can be retired: `DELETE /api/docs/:doc`** (#189, #195). Soft tombstone honoring the
  engine's write-once lineage (INV-4/AC-22 — nothing is removed): the doc leaves the default list
  (`GET /api/docs?includeRetired=1` shows it with `retired`/`retired_at`), every per-doc surface
  answers `410 Gone` (distinct from never-existed 404), and the name stays reserved (re-create →
  409). Idempotent — a repeat DELETE answers `already_retired` with the ORIGINAL timestamp and no
  re-emit, including a concurrent repeat racing the winner's unmount. A build in flight refuses
  with reason (409 carrying the activity `{status,run}` shape). Emits
  `wicked.interactive.doc.retired` exactly once (service-owned; the UI emit bridge refuses it 403).
  Reachable through crew's proxy today; crew's governed delete route (crew#338) additionally drops
  its handoff-ledger rows.

### Changed
- The retired-doc gate skips the manifest read for mounted (live) docs — no hot-path disk I/O.

## [0.8.1] — 2026-08-24

### Added
- **Learned-theme readback: `GET /d/:docId/api/theme/learned`** (#180, #181). Serves the doc's
  learned brand tokens — `{document_id, learned_at, tokens}` — so a client can confirm that a
  "learn a theme from this URL" run actually landed, instead of inferring it from a later render.
  `learnedThemePath(docDir)` is now the single definition of where that file lives, shared by the
  writer, the version-creation apply seam, and the new route.

### Fixed
- This release closes a real gap rather than adding a nicety: wicked-studio's brand-learn readback
  (`theming/learnPoll.ts`, `learnedTheme.ts`, `brandMapper.ts`, `BrandLearn.tsx`, `ThemesMenu.tsx`,
  `ThemePage.tsx`) has shipped against this route since interactive#181 merged, while the registry
  still served 0.8.0 without it. On any machine that resolved wicked-interactive from npm, brand
  learn polled and silently never landed.

## [0.8.0] — 2026-08-19

### Changed
- **BREAKING — the standalone SPA shell is retired; the bridge is API-only** (DES-MERGE-001 slice 18, §7.13). The builder UI lives in the merged wicked-studio app. `GET /` now redirects (302) to the studio origin recorded in `<root>/.wi-serve.json`, or — with none recorded — returns a short page naming the situation and the escape hatch (never a bare 404). A `?doc=<name>` bookmark resolves to that document's studio route when the doc is project-bound. **Every `/api/*` route is unchanged**, and a parity smoke suite (`test/api-parity.test.js`) pins the surface the merged app drives.

### Added
- **`serve --standalone` (or `WI_STANDALONE=1`)** — keeps serving the retired SPA shell, for local development.
- **`serve --studio-origin <url>` and `POST /api/studio-origin`** (loopback-only) — record the origin `GET /` redirects to; wicked-crew calls the endpoint when it starts or adopts a bridge. `GET /api/studio-origin` reads it back. The origin is stored in the bridge's own `.wi-serve.json`, so there is no second writer.

## [0.7.1] — 2026-08-05

### Changed
- Dependency maintenance only (js-yaml 5, vite plugin/react 6.0.5, playwright 1.62.1). Released without a changelog entry at the time; recorded here for continuity.

## [0.7.0] — 2026-07-30

### Changed
- Dependency maintenance and evidence/acceptance-test hardening (version.created + rewind verified in the DoD gate). Released without a changelog entry at the time; recorded here for continuity.

## [0.6.0] — 2026-07-21

### Added
- **`src/artifact/` module** — self-contained artifact creation pipeline: `create.js`, `publish.js`, `validate.js`, `schema.js`, `template.js`. Provides `wicked-interactive create --from-crew <session_id> | --from-garden [<session_id>] | --from-file <path> [--output <path>]` for generating self-contained HTML artifacts from crew sessions, garden council verdicts, or raw wi-content JSON files.
- **`--from-garden <session_id>`** — renders a wicked-garden multi-model council verdict as an interactive artifact. Reads the council transcript garden persists under `~/.something-wicked/wicked-garden/projects/<slug>/wicked-jam/transcripts/<session_id>.json` (override the root with `WICKED_GARDEN_PATH`); omit the id to use the latest. Maps the verdict → recommendation, each model → a card, and the synthesis → evidence; degrades to a "content pending" stub when no transcript resolves.

### Changed
- **Replaced `--from-signal` with `--from-garden`.** wicked-signals was archived and its routing/classification role moved to wicked-garden's council, so the signal adapter (and its dead `npm install -g wicked-signals` guidance) is gone; the artifact `source_type` `signal` is now `garden`, and the artifact-created event carries `council_session_id` instead of `signal_id`.
- **`wicked.interactive.export.generated` event schema** — validates the artifact-created payload emitted after export. Required fields: `document_id`, `version`, `format` (html/pdf/pptx), `path`, `file`.
- **`wicked.interactive.export.reviewed` event schema** — validates review-decision payloads. Required fields: `document_id`, `version`, `verdict` (approved/rejected/needs_revision).
- **`--output <path>` flag** for `wicked-interactive create` — spec-canonical flag for the output path (legacy `--out` alias retained for backward compatibility).

### Fixed
- Help text for `create` subcommand now shows `--output <path>` instead of `--out <path>`.

[Unreleased]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.18.0...HEAD
[0.18.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.16.2...v0.17.0
[0.16.2]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.9.4...v0.10.0
[0.9.4]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.9.3...v0.9.4
[0.9.3]: https://github.com/mikeparcewski/wicked-interactive/compare/v0.9.2...v0.9.3
