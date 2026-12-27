# Interactive service and command line

[Studio workflow](using-interactive.md) · [What’s tested, and the limits](whats-tested.md) · [HTTP handlers](../src/service/server.js) · [CLI entry point](../bin/wicked-interactive.js)

Use [Studio through Crew](../README.md#how-it-runs) for normal editing. These examples are for operators finding a workspace and developers integrating with the service. They describe the source in this checkout, which includes changes after v0.17.0.

## Use Interactive without Crew

Start with your own content. For one report, use the command line. For a change inside your app, import the JavaScript module. To keep a document’s history on disk, [start the local HTTP service](#run-the-service-directly). None of these paths needs a running Crew daemon for the examples below.

Use Node.js 22.12 or newer for these examples. The [package](../package.json#L44) declares Node.js 20 or newer, but the versions of [Cheerio](../package-lock.json#L308) and [Undici](../package-lock.json#L2000) in this checkout require at least 20.18.1. In a Node project, `npm install wicked-interactive` supplies the library, command and dependencies. The shell examples assume the command is on your PATH. For a local install, use `./node_modules/.bin/wicked-interactive` from the project directory on a Mac.

### Read the command help

Put a command first. Use a space between an option and its value. The [argument parser](../bin/wicked-interactive.js#L60) consumes a following word as an option value, so put the filename before switches such as `--json`.

```sh
wicked-interactive create --help
wicked-interactive validate --help
wicked-interactive adopt --help
wicked-interactive publish --help
```

These commands print help for their own options. An [unknown command](../bin/wicked-interactive.js#L297), including bare `--help`, prints the short usage list and exits with status 1. **Avoid `serve --help`.** The [serve branch](../bin/wicked-interactive.js#L311) can start the service. Use [Run the service directly](#run-the-service-directly) for its options.

`wicked-interactive doctor --json` checks recorder readiness. Its [exit status](../bin/wicked-interactive.js#L263) follows the browser check. Review the other reported capabilities separately. `--check` is an alias for doctor. Add `--install` only when you intend to install a missing browser. A [dry run](../bin/wicked-interactive.js#L184) executes a trusted local demo specification in a browser, so choose a suitable target and sample data even when you do not save a recording.

### Make a report from a file

Save this as `desk.json`. The input provides all the words.

```json
{
  "schema_version": "1.0",
  "artifact_id": "front-desk-001",
  "created_at": "2026-12-01T09:00:00Z",
  "source_type": "file",
  "title": "At reception",
  "sections": [
    { "type": "header", "content": { "title": "At reception" } },
    { "type": "summary", "content": { "text": "Visitors check in at the desk. A host gets a message." } }
  ]
}
```

Choose a fresh output name. The command writes to the given path.

```sh
wicked-interactive create --from-file desk.json --output desk.html
wicked-interactive validate desk.html
```

Look for `"valid": true` and `"section_count": 2`. Open `desk.html` in a browser with JavaScript enabled. Its inline renderer reads the embedded `wi-data`. The [validator](../src/artifact/validate.js#L110) checks the version marker, embedded data, [schema](../src/artifact/schema.js#L20) and computed key format. It cannot check the facts, the visual layout or an arbitrary exported page. A diagram section displays its [source text](../src/artifact/renderer.js#L146).

This makes one HTML file. It creates no versioned workspace and needs no model or server. Keep the installed Node dependencies, including `wicked-bus`. The CLI loads its [service module](../bin/wicked-interactive.js#L48) on startup even for file commands. After writing the file, the CLI [tries a local bus notification](../src/artifact/create.js#L79) via `npx wicked-bus`. It includes file paths. Notification failure does not undo the file. If network isolation matters, account for `npx` package resolution separately.

### Edit text in JavaScript

Save this as `edit.mjs` in a project with the package installed and run `node edit.mjs`.

```js
import { instrument, regenerate } from 'wicked-interactive'

const page = instrument('<p>Sign the paper book.</p>')
const edit = {
  type: 'content-edit',
  selector: page.ids[0],
  before: 'Sign the paper book.',
  value: 'Check in at the desk.'
}
const result = await regenerate(page.html, { items: [edit] })
console.log(result.html)
```

The result contains `<p data-wid="slide-0-paragraph-1">Check in at the desk.</p>`. The identifier points to the paragraph. Check `result.applied`, `result.stale` and `result.rejected`. Repeating the edit on the new HTML skips it because the original text no longer matches.

For a complete example, [revise the brochure](../examples/README.md). It saves the edited HTML, retries a stale instruction and branches from the earlier version.

The [public module](../src/index.js#L4) also reads and writes feedback text and manages version metadata in memory. Your app saves the result. For a `structural-change` item, [regenerate](../src/core/regenerate.js#L133) requires an `llm` callback in its third argument. Your code supplies the callback and decides which service, if any, sees the fragment. No agent is started automatically.

## Identify the running service

1. When Crew starts, find `[crew] interactive bridge` in its terminal. It prints the requested npm version range and any accepted `WICKED_INTERACTIVE_SPEC` override. The range depends on the Crew build. Crew can use an installed executable on its PATH when the version fits the requested range. Otherwise it can resolve the package with npx.
2. Read `[crew] interactive default docs root` and the recorder browser path. Opening a project alone may leave Interactive stopped. Open an existing document in that project in Studio, or request `GET /api/v1/projects/:projectId/interactive/api/docs` through Crew with your usual access, replacing `:projectId` with the project ID. The project list request starts the service if needed. [Find the project’s actual root](#find-an-existing-workspace) before checking the version.
3. On the Mac running Crew, set `root` to that directory. The example prints only the version, process ID and port. Keep the lock file private.

```sh
root='/absolute/path/to/the/project/docs'
node --input-type=module - "$root" <<'JS'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const root = resolve(process.argv[2])
const { version, pid, port } = JSON.parse(readFileSync(join(root, '.wi-serve.json'), 'utf8'))
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid port')
const reply = await fetch('http://127.0.0.1:' + port + '/api/health', {
  redirect: 'error', signal: AbortSignal.timeout(3000)
})
if (!reply.ok) throw Error('Health check failed')
const live = await reply.json()
if (live.root !== root || live.pid !== pid || live.port !== port) {
  throw Error('This is a different process or workspace')
}
console.log({ version, pid, port })
JS
```

`GET /api/health` identifies the process and root. The [CLI writes the package version](../bin/wicked-interactive.js#L125) when the process starts. If the file is missing or stale, check the project and daemon before changing anything. `wicked-interactive doctor --json` describes the CLI you invoked, which may differ from the copy Crew started. For a source build, compare the commit too. The [v0.17.0 tag’s manifest](https://github.com/mikeparcewski/wicked-interactive/blob/v0.17.0/package.json#L3) still reads `0.16.2`. The [release workflow](releases.md#compare-a-tag-and-an-installation) sets the package version from the tag. Confirm the feature in the installed build before depending on it.

## Find an existing workspace

| How Interactive started | Where to look |
|---|---|
| Direct `serve` without `--root` | `~/wicked-interactive/docs` |
| Crew with a project’s `interactiveRoot` set | That explicit directory |
| Crew using the state home layout introduced in Crew 0.7.35 | `<crew state home>/interactive/docs` for the default project. Check `projects/<projectId>` under that directory for other projects. |

Changing the default leaves existing files in place. If the old list looks empty, first check the selected project. Point the project’s `interactiveRoot` at the old directory to keep using it. If moving documents, stop the processes that write to those roots, back up both directories, check for name collisions and preserve each whole document folder, including hidden files. Verify old and new versions, assets and recordings before removing any backup.

`wicked-interactive adopt --root "$root" --crew-api "$WICKED_CREW_API"` re-registers memberships recorded in each document’s `project.json` with a reachable Crew. Set `WICKED_CREW_API` to the intended Crew base URL first. Adoption can update membership records and the local project files. It does not move documents or invent a project assignment.

If Crew requires sign-in, `adopt` sends no sign-in token and membership requests get HTTP 401. Check that the document is in the right folder and that `project_id` in its `project.json` identifies the intended active project on this Crew. The built-in `default` project cannot accept members. A signed-in operator or administrator can restore the membership through Crew with `POST /api/v1/projects/:id/members` and `{"kind":"interactive.doc","ref":"visitor-note"}`. Substitute the project ID and document name. Check the returned member. This request leaves the local files unchanged.

## Run the service directly

Use the [package setup above](#use-interactive-without-crew) and start a separate workspace for experiments. The complete Studio setup has [additional requirements](../README.md#requirements).

```sh
wicked-interactive serve --root "$HOME/interactive-example/docs" --port 4400
```

Use the actual port printed in the banner. The service opens its `wicked-bus` database before accepting traffic and binds to loopback. It looks for a free port starting at the requested one, ordinarily 4400. Running `serve` again can reuse the healthy process for that root. `--daemon` detaches it. `--restart` stops the existing process for that directory. Check for active work first.

`--studio-origin` records the HTTP or HTTPS origin for redirects. Normally `GET /` takes you to Studio or explains where to open it. An old `?doc=` link can reopen a project-bound document. For development of the retired shell only, start a separate root with `--standalone` or `WI_STANDALONE=1`. The service looks for `frontend/dist/`. In a full source checkout with frontend dependencies, `npm run build --prefix frontend` rebuilds that shell. New features live in Studio.

Keep the direct service local. For team access use Crew’s authenticated project routes under `/api/v1/projects/:projectId/interactive/`. A directly started service needs `WICKED_CREW_API` for project binding, and it cannot bind to a Crew that requires sign-in. Starting Interactive alone does not start agents or run Crew jobs.

### Which parts need an agent

* **Interactive** can receive your HTML without a project, keep versions, apply exact edits and produce files. It needs a working [wicked-bus database](../src/service/server.js#L1586) at startup. Workspace files hold the durable contents.
* **A separate agent or Crew** supplies generated drafts and rewrites. The service can request work and receive results on [wicked-bus](../src/service/events.js#L25). The browser event route accepts a limited set of actions. A draft request alone cannot write the draft. Project membership and governed jobs require Crew.
* **Garden** is the plugin the [preflight check](../src/service/preflight.js#L74) looks for. The result reports the plugin, Crew reachability and recorder readiness separately. A missing Garden plugin can trigger a prompt in the retired builder. It does not prevent file conversion, JavaScript edits or the HTTP service from starting.
* **Studio** provides the regular editor. The development flag `--standalone` serves the retired shell. It does not attach an external agent CLI. For custom integrations, connect your application through the JavaScript module, the local HTTP API or a compatible event consumer.

### Other commands

* `create` accepts `--out` as an alias for `--output`. Use exactly one input. Alternatives are `--from-crew <session-id>` and `--from-garden <council-id>`. Missing session content can yield a warning and a “content pending” file. Read the result.
* To file the result into a Crew project, add `--project <id> --root <docs-dir>` and configure the Crew API. Check the project and root together. This creates a versioned workspace. Add `--output` if you also want the HTML report. A failed binding is an error, and a Crew that requires sign-in refuses it.
* The legacy [publish command](../src/artifact/publish.js#L112) is a placeholder. It checks for a key, can emit a published event and prints a simulated URL. It does not upload the file.

## Work with a document

The examples use the direct service. Replace the port with the one printed at startup. Use a fresh name for the sample. The second request creates a document.

```sh
base=http://127.0.0.1:4400
curl -fsS "$base/api/docs"
curl -fsS "$base/api/docs" -H 'Content-Type: application/json' \
  -d '{"name":"visitor-note","style":"doc","html":"<main><h1>Visitors</h1><p>Ask at reception.</p></main>"}'
doc="$base/d/visitor-note"
curl -fsS "$doc/api/versions"
```

A document starts at version 0. The manifest’s `head` is the working version. Use the document’s actual name returned by `POST /api/docs`. For a source draft, send `kind: "source"` with a `brief` or `source_paths`. Supported styles are `doc`, `web`, `ppt` and `brochure`. A demo uses `kind: "demo"` and a valid HTTP or HTTPS `url`. A creation event and a placeholder mean work was requested. Check for a completed version before exporting it.

A custom editor can use `artifact_kind` alongside `style` on an ordinary document. For example, `"artifact_kind":"workshop-checklist"` identifies an editor kind while `"style":"doc"` controls export layout. Use [2 to 41 lowercase letters, digits or hyphens starting with a letter](../src/service/server.js#L835). The service [rejects this field on a demo](../src/service/server.js#L1452). [Storing the name](../test/multidoc.test.js#L53) leaves installation and permission checks to the editor host.

### Save one text edit without an agent

Use the fresh `visitor-note` from above. Read `curl -fsS "$doc/doc/0"` and find `data-wid="slide-0-heading-1"` on **Visitors**. Check the actual ID and original words in your own document. If you want to follow the [event stream](../src/service/server.js#L963), open `curl -N http://127.0.0.1:4400/api/events` in a second terminal before submitting. Adjust the port and wait for `ready`.

```sh
curl -fsS "$base/api/events" -H 'Content-Type: application/json' \
  -d '{"event_type":"wicked.interactive.feedback.submitted","payload":{"document_id":"visitor-note","expect_head":0,"items":[{"selector":"slide-0-heading-1","type":"content-edit","before":"Visitors","value":"Visitor check-in"}]}}'
```

Keep the `correlation_id`. A `feedback_receipt` means the service accepted the request. Look for a matching [`wicked.interactive.feedback.processed`](../src/service/handlers.js#L83) with `landed: true`. In this fresh example, read `curl -fsS "$doc/api/versions"` again. Once the head reaches 1, `curl -fsS "$doc/doc/1"` should show **Visitor check-in**. Version 0 still reads **Visitors**.

If another edit won the race, [`wicked.interactive.status.posted`](../src/service/handlers.js#L66) can report `head_moved` after a successful submission. Read the current version before composing a new edit. If the original words no longer match, look for the selector in `stale`. An unchanged result creates no new version. After a dropped connection, check the saved document before retrying.

### Root routes

| Request | Behavior |
|---|---|
| `GET /api/docs?includeRetired=1` | Include retired names. The normal list excludes them. |
| `DELETE /api/docs/:doc` | Retire a document. Busy work can block retirement. Files stay on disk and most subsequent requests return 410. |
| `GET /api/preflight` | Inspect browser and integration readiness. |
| `GET /api/events` | Read live server-sent events. Reload the manifest after reconnecting. |
| `POST /api/events` | Send an allowed UI event as `{event_type, payload}`. Use the actual `document_id` in the payload. Acknowledgement confirms submission. Check the outcome separately. |

The [event publisher](../src/service/bus-client.js#L64) supplies a timestamp `ts` if you omit it from the HTTP payload.

For a [source attachment](../src/service/event-schemas/wicked.interactive.source.attached.json#L5), send `wicked.interactive.source.attached` with `document_id` and `added`, an array of objects with an absolute `path` on the host and an optional `note`. [Indexing starts as pending](../src/service/handlers.js#L418).

For a [review](../src/service/event-schemas/wicked.interactive.review.requested.json#L5), send `wicked.interactive.review.requested` with `document_id` and an integer `version` in the payload. Omit `version` to use the head when the service handles the request. A supplied `null` or an unknown version is [rejected with 400](../src/service/server.js#L1412). Interactive publishes a request. Obtaining verdicts requires a compatible consumer such as Crew. See [review one saved version](architecture.md#review-one-saved-version).

### Document routes

Prefix each path below with `/d/:doc`. Use the version you read as `expect_head`. If the service returns HTTP 409 with `head_moved`, reload and reconcile the changes before trying again.

| Request | Input or result |
|---|---|
| `GET /api/versions` and `GET /doc/:version` | Read the lineage and one rendered version. |
| `POST /api/fork` | Send `{"from":1,"expect_head":3}` to copy version 1 forward if 3 is still current. Use the separate restore route for cuts. |
| `GET /api/sources` | Inspect attached paths and their indexing state. Attach through the root event route above. |
| `POST /api/deck` | Supply `expect_head` and an `op` with `type` and `slide`. Use `slide-duplicate`, `slide-insert`, `slide-move` or `notes-set`. Insertion and movement take `after`, with `null` meaning first. A no-op can return `unchanged`. |
| `POST /api/deck/fit` | Optional integer `version` and `stated` slide count. Look for count discrepancies and overflow. |
| `GET /api/deck/review?version=3` | Read slide decisions for that version. Write with `POST /api/deck/decisions`. The audience and proposal routes are in the [deck handlers](../src/service/server.js#L414). |
| `GET /api/theme/learned` | Read the document’s theme. `PUT` accepts validated `tokens` and optional `apply: true` to request a visible change now. `DELETE` clears the learned theme. |

The theme source upload at `PUT /api/theme/source` accepts raw PDF, PNG, JPEG, GIF or WebP bytes up to 20 MiB with a matching Content-Type. The response names the stored file. Uploading a source alone does not apply a theme.

A `notes-set` operation uses `text` for one notes section. If the slide contains multiple sections, this checkout can refuse a single text replacement. Inspect all the notes before sending a deliberate `all_notes_text` replacement. Older versions may lack that safeguard.

## Export a version

This request exports the original `visitor-note`. To export the correction after [saving the text edit](#save-one-text-edit-without-an-agent), change `version` to 1 after checking the manifest.

```sh
curl -fsS "$doc/api/export" -H 'Content-Type: application/json' \
  -d '{"version":0,"format":"html","offline":true}'
```

Use `html`, `pdf` or `pptx`. The response includes a `download` path relative to the server origin and a `dependencies` receipt. Read `embedded`, `remote`, `unresolved` and `self_contained`. `GET /api/export` under the document lists finished files. `GET /api/export/file/:name` returns one. Files live under the document’s `exports/` directory with names such as `visitor-note_v0.html`.

* **HTML.** Local files can be embedded from the document folder and additional approved roots in `WI_EXPORT_ASSET_ROOTS`. Give absolute paths, joined with the system path separator. Relative or missing folders are ignored. Remote URLs can remain live. Dynamic code can request resources beyond what a static scan sees. Open only trusted files and test in the recipient’s environment.
* **PDF.** Provide Chrome or Chromium, or set `WI_CHROME` to the executable. In this checkout the renderer blocks remote loads by default. Remote items may be missing in the PDF. Inspect `dependencies.remote` for blocked entries. Only permit `allow_remote: true` on trusted material: the page can then reach any address this machine can, including internal ones. The [renderer at the v0.17.0 tag](https://github.com/mikeparcewski/wicked-interactive/blob/v0.17.0/src/service/export.js#L869) can fetch remote resources by default. Do not assume a newer policy on an older installation.
* **Offline.** In this checkout `offline: true` takes precedence over `allow_remote`. An incomplete dependency check can return HTTP 422 with `export_not_offline` and the receipt. Inspect it and add local copies of required resources before retrying.
* **PowerPoint.** Use a deck. A document with no slide containers becomes one slide. Editable text and speaker notes transfer. For visual fidelity, check the PDF against the browser.

## Video requests

`wicked-interactive doctor --json` reports the recorder browser, plugins and Crew reachability. `wicked-interactive --check` is the same check in human-readable form. The exit code reflects recorder readiness only. Run it in the same environment as the daemon, including `PLAYWRIGHT_BROWSERS_PATH`. `--headed` checks the full browser. `doctor --install` can provision the package’s matching Playwright browser and media tool. Both recording and `dry-run` can provision them automatically unless `WI_RECORDER_AUTO_INSTALL=0`. `WI_RECORDER_CHROME` can select an installed browser. Playwright still needs its own ffmpeg. Cutting and GIF export also need a system ffmpeg or `WI_FFMPEG`.

**If the shell check passes but Studio still asks for a browser**, compare
the `recorder.browsers_path` in the JSON with the cache used by Crew’s
editor bridge. Crew sets a separate directory under its state folder.
Restart the bridge after changing its environment, then check again.

- If `recorder.missing` includes `chromium-headless-shell`, check the browser
  revision that this installation of Playwright expects. Another revision
  in the same directory can still leave this one missing.
- If it includes `ffmpeg` after you set `WI_RECORDER_CHROME`, check for
  [Playwright’s own encoder](../src/service/recorder-preflight.js#L128)
  in the bridge cache. A working `ffmpeg` command in a terminal only
  verifies the system tool.
- Check `plugins.missing` and `crew_available` separately. For a plugin
  outside the usual cache, `WI_PLUGIN_PATHS` can include the directory
  containing `wicked-garden`. The [plugin lookup](../src/service/preflight.js#L28)
  checks those paths. Garden also runs its own browser checks when Crew
  starts a recording job.

`wicked-interactive dry-run ./demo.spec.mjs --json` executes a **trusted JavaScript spec** without recording or saving a version. The browser permits GET, HEAD and OPTIONS. A blocked write fails the step with `side_effect_blocked`. This browser check cannot isolate arbitrary JavaScript. Review the code and use fixture data. This exercises Interactive’s own recorder. The [Studio job](using-interactive.md#record-a-demo) uses Crew and Garden’s recorder with its own plan and approval steps.

Use `/d/:doc/api/demo` as the prefix below.

* `GET /status` reports recorder readiness and the most recent attempt. A failed attempt can leave a partial `_attempt-<n>.failed.webm` and thumbnails on disk. Include these files in any review of sensitive material. `GET /cut` reads the current cut. `GET /cut?version=2` reads a saved cut. The response separates the document `head`, cut revision `rev`, saved version and render. `ffmpeg.burnIn` describes a capability. `render.burnIn` reports the particular output. Check the MP4 and WebVTT even when burn-in was requested.
* `POST /takes` with `expect_head` records takes for the spec. Include an existing `chapter` ID for one chapter. To import instead, use the steps below.
* `POST /recut` accepts an ordered list of 1 to 20 operations. For example, send the following only if version 3 is current and the named take covers the interval.

```json
{
  "expect_head": 3,
  "request_id": "welcome-trim-1",
  "ops": [
    { "op": "chapter-trim", "chapter": "welcome", "inSec": 0.5, "outSec": 3 },
    { "op": "chapter-say", "chapter": "welcome", "say": "Start at reception." }
  ]
}
```

`chapter-take` selects a retained take and resets its trim. Keep at least half a second. `chapter-move`, `chapter-rename` and `chapter-drop` also work. You cannot drop the last chapter. One invalid operation rejects the whole batch. Reuse a `request_id` only for an identical retry. Check `GET /cut?request_id=welcome-trim-1` for a saved version, HTTP 202 while pending or 404 if unknown. The older form sends `rev`, `chapters` and optional `style` instead of `ops`.

* `PUT /style` takes `style` and `expect_head` or `rev`. Caption drawing depends on the palette, renderer and ffmpeg build. Missing subtitle support can leave captions in the separate file only.
* `POST /restore` takes `from` and `expect_head` or `rev`. The earlier cut must exist and its takes must still be present. Success renders a new version.
* `GET /recording/:name` serves a saved media file. Use the names in `render.mp4` and `render.vtt`. `POST /gif` accepts an integer `version`. Interactive encodes the MP4 without audio. The `say` text supplies caption words. Mix speech separately.

### Import chapter recordings

Use a fresh demo document with no cut. Stage each MP4 as raw bytes with `PUT /import/:chapter`, one upload at a time. Use unique IDs of up to 48 lowercase letters, digits and hyphens, starting with a letter or digit. Each take must last at least half a second. The service accepts up to 60 chapters. The direct [upload limit](../src/service/server.js#L34) is 1 GiB per chapter by default. The paired [Crew importer](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/src/api/recording.ts#L1118) limits each segment to 256 MiB. Send the matching IDs in order to `POST /import`.

```json
{
  "title": "At reception",
  "chapters": [
    { "id": "welcome", "title": "Welcome", "say": "Start at reception." }
  ]
}
```

For a recording that already carries the Wicked Labs introduction and graphics, this checkout accepts `"sourceStyle": "wicked-labs"` at the top level. It starts with extra cards, captions and burn-in switched off. Check the sidecar for actual cues before promising captions. The [v0.17.0 code](https://github.com/mikeparcewski/wicked-interactive/blob/v0.17.0/src/service/demo-cut.js) lacks this field. An existing cut gives HTTP 409. Inspect the [import and retry logic](../src/service/demo-cut.js#L751) before repeating a failed upload.

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
