# Check an Interactive build

[Use the service](cli-and-api.md) · [Architecture](architecture.md) · [What’s tested](whats-tested.md) · [Website build](../.github/workflows/pages.yml)

## Compare a tag and an installation

This checkout declares [Interactive 0.18.0](../package.json#L3). Run `wicked-interactive doctor --json` to identify the CLI on your path.

Crew can start a different copy of Interactive from the command on your
PATH. [Match the documents root, process and port](cli-and-api.md#identify-the-running-service)
before diagnosing a missing control or an unexpected export. Record the
Studio and Crew versions too if you used the editor. For a source build,
record the commit.

A Git tag can contain an earlier manifest version. For example, at
[`v0.17.0`](https://github.com/mikeparcewski/wicked-interactive/blob/v0.17.0/package.json#L3)
the checked-in version was `0.16.2`. The [release workflow](../.github/workflows/release.yml#L40)
calls a pinned workflow that [sets the package version from the tag](https://github.com/mikeparcewski/wicked-ci/blob/962fb42eaab2d80801614da427ab609f58758dcb/.github/workflows/node-release.yml#L120)
before publishing and [requests a follow-up change](https://github.com/mikeparcewski/wicked-ci/blob/962fb42eaab2d80801614da427ab609f58758dcb/.github/workflows/node-release.yml#L224)
to synchronize the repository. Later changes can keep that package
number until the next release.

A `v*` tag starts publication. Once the npm job succeeds, the pinned
workflow requests a public GitHub release with generated notes, publishes
a second package as `@mikeparcewski/wicked-interactive` on GitHub Packages
and checks for a version change to propose on `main`. Check each result
separately. If a later step fails, npm can already have the new version.
The release step has no draft hold.

The plugin catalog in `.claude-plugin/marketplace.json` points at the
checkout. Check the revision of the catalog your users actually installed.
The separate Pages workflow builds `site/dist/` from a push to `main` or a
manual run. A website update leaves the installed service and editor alone.

For example, [the tagged PDF renderer](https://github.com/mikeparcewski/wicked-interactive/blob/v0.17.0/src/service/export.js#L869)
can load remote resources. [The renderer in this checkout](../src/service/export.js#L1032)
blocks them by default. If you need an offline PDF, [check the export
settings](cli-and-api.md#export-a-version) and inspect the result before sharing.

## Inspect the package

The [package manifest](../package.json#L15) declares the JavaScript entry
point, the `wicked-interactive` executable and the files to ship. Expect
`bin/`, `src/`, `frontend/dist/` and the plugin manifests under
`.claude-plugin/`. For the [brochure example](../examples/README.md),
guides, skills, tests and site sources, use a repository checkout.

Use npm and Node.js 26 to match [CI](../.github/workflows/ci.yml#L29).
The [package](../package.json#L43) declares Node.js 20 or later. The lock
file’s [browser test dependency](../package-lock.json#L1554) requires
22.12 or later. In a clean checkout run the following from the root.

```sh
npm ci
npm run check:version
npm test
npm pack --dry-run --ignore-scripts
```

Read the file list and any test skips. The [version check](../.github/scripts/check-version.mjs#L7)
compares the package, plugin and marketplace fields. It also checks
`GITHUB_REF` if that variable identifies a release tag. Use this check
for inspection. The [version hook](../package.json#L33) changes and
stages files when the package version changes.

## What the workflows exercise

- [Packaged service](../.github/workflows/ci.yml#L49). CI installs a
  tarball in a fresh project, starts a local service and checks
  `GET /api/docs` and `GET /`. The root can [redirect to Studio](../src/service/server.js#L1579)
  or explain where to find it. This check needs no working Studio session.
- [Browser acceptance](../.github/workflows/ci.yml#L98). With Chrome or
  Chromium available, `node test/e2e.mjs` uses the checked-in
  [development shell](../frontend/dist/index.html), [starts it explicitly](../test/e2e.mjs#L29)
  and [simulates an agent](../test/e2e.mjs#L42). Set `WI_CHROME` to the
  browser executable if needed. A [missing browser](../test/e2e.mjs#L24)
  exits with status 2. To rebuild the retired shell first, install its
  dependencies with `npm ci --prefix frontend` and run
  [`npm run acceptance`](../package.json#L31). That rebuild can change
  tracked files. Verify the current Studio editor separately.
- [Layout and themes](../.github/workflows/ci.yml#L110). Dedicated
  browser checks require real rendering. [Recording setup](../.github/workflows/ci.yml#L140)
  uses an isolated Playwright cache. Some video tests also need ffmpeg.
  Its [Linux installation step](../.github/workflows/ci.yml#L36) can
  fail while the remaining checks continue.

To share a document, [export a version](cli-and-api.md#export-a-version).
The CLI’s legacy [`publish` command](../src/artifact/publish.js#L113)
prints a simulated URL and can emit a local event. It does not upload
the file.

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
