# Revise a brochure in your own build

The [sample brochure](brochure.html) is a static visitor guide. Open the file in a browser to see the starting point. The link at the bottom goes back to the top. You can edit this HTML in a Node process without running Studio, Crew, a document service, a database or a model.

## Change one heading

Use Node.js 22.12 or newer and a full checkout of this repository. Run `npm ci` once at its root to install the dependencies. Save the following program as `revise.mjs` at the repository root, beside `package.json`. Node resolves the package name through its [public entry point](../package.json#L16). In a different Node project install `wicked-interactive` as a dependency and copy the sample to `examples/brochure.html`.

```js
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  instrument, serializeFeedback, parseFeedback, regenerate,
  initManifest, addVersion, fork, ancestry
} from 'wicked-interactive'

const original = readFileSync(new URL('./examples/brochure.html', import.meta.url), 'utf8')
const body = original.match(/^([\s\S]*?<body>)([\s\S]*)(<\/body>[\s\S]*)$/)
assert.ok(body, 'Expected the sample’s body tags')
const [, start, content, end] = body
const page = instrument(content)
const heading = page.ids.find(id => id.includes('-heading-'))
assert.ok(heading, 'Expected a heading in the sample')
const before = 'Welcome to the front desk.'
const value = 'Visitors, start here.'
const note = serializeFeedback({
  frontmatter: { version: 0 },
  items: [{ type: 'content-edit', selector: heading, before, value }]
})

const feedback = parseFeedback(note)
const edit = await regenerate(page.html, feedback)
assert.deepEqual(edit.applied, [heading])
assert.deepEqual(edit.rejected, [])
assert.deepEqual(edit.stale, [])
assert.ok(edit.html.includes(value))

const retry = await regenerate(edit.html, feedback)
assert.deepEqual(retry.applied, [])
assert.deepEqual(retry.stale, [heading])

const first = initManifest()
const next = addVersion(first)
const restored = fork(next.manifest, 0)
const pages = new Map([[0, page.html], [next.version, edit.html]])
pages.set(restored.version, pages.get(0))
assert.deepEqual(ancestry(restored.manifest, restored.version), [0, 2])
assert.ok(pages.get(1).includes(value))
assert.ok(pages.get(2).includes(before))

const saved = start + pages.get(1) + end
writeFileSync(new URL('./brochure-v1.html', import.meta.url), saved, { flag: 'wx' })
console.log('Saved version 1. Retry skipped. Version 2 branches from 0.')
```

Run `node revise.mjs`. Expect `Saved version 1. Retry skipped. Version 2 branches from 0.` Open `brochure-v1.html`. Its headline should read **Visitors, start here.** The original sample stays unchanged. If the output already exists, choose a fresh filename before running again.

## What your program owns

- [`instrument`](../src/core/instrument.js#L111) and [`regenerate`](../src/core/regenerate.js#L69) work with HTML fragments. The program separates the body of this known sample and puts the original document wrapper and styles back around the result. In your own app pass a fragment from your template or HTML parser.
- `instrument` assigns identifiers to reviewable blocks. This example picks the first heading from a known sample. In your app, use the identifier for the block the user selected.
- `serializeFeedback` and `parseFeedback` turn the edit into text and back. The `before` value protects that block against stale feedback. Once the words change, the same instruction no longer applies.
- `addVersion` and `fork` return new metadata. The host keeps the HTML for each version. Here the map lives only until the process exits. The program writes just version 1 to disk. To retain a workspace across restarts, [run the service](../docs/cli-and-api.md#run-the-service-directly).
- This sample starts with HTML. For a report built from structured JSON, use [create and validate](../docs/cli-and-api.md#make-a-report-from-a-file). The artifact validator expects that report format.

See [how the pieces fit](../docs/architecture.md) and [test coverage](../docs/whats-tested.md).

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
