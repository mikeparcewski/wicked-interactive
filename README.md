# wicked-interactive

Wicked Interactive is the editorial engine in [Wicked Labs](https://wickedlabs.ai/). When a release brief reaches “final v7”, you can inspect the earlier wording, bring it forward without deleting version 7 and export the version you choose.

You can also [edit a brochure in your own build](examples/README.md), make a single HTML report or run the local document API without Crew. These paths use your own content. They do not start a team of reviewers.

For the visual editor, open [Wicked Studio](https://github.com/mikeparcewski/wicked-studio). Make a page, memo, deck, brochure or captioned demo. [Wicked Crew](https://github.com/mikeparcewski/wicked-crew), the job engine, starts Interactive for the project. In Studio, **Review this version** asks Crew to review the displayed page for intent, wording, accessibility and layout. [Read the verdicts on that version](docs/using-interactive.md#review-and-share-one-version).

[Without Crew](docs/cli-and-api.md#use-interactive-without-crew) · [First document in Studio](#make-a-first-document) · [Editing and sharing](docs/using-interactive.md) · [CLI and HTTP API](docs/cli-and-api.md) · [What’s tested, and the limits](docs/whats-tested.md)

## How it runs

### Use your own content

Have a report in structured JSON? [Create and validate an HTML file](docs/cli-and-api.md#make-a-report-from-a-file) without a server or model. For an integration, [edit a paragraph in Node.js](docs/cli-and-api.md#edit-text-in-javascript) or [serve a versioned workspace](docs/cli-and-api.md#run-the-service-directly). The full Studio workflow below adds the browser editor, projects and agent jobs.

The npm package includes the command line, JavaScript module and local service. Open the [Interactive 0.18.0 guide index](https://github.com/mikeparcewski/wicked-interactive/blob/v0.18.0/README.md) for the linked guides and brochure files. Use a checkout matching your version when running the examples.

### Requirements

Interactive runs on macOS, Linux and Windows. For the Studio workflow, on a Mac or on Windows through WSL2, follow the [installer guide](https://github.com/mikeparcewski/wicked-installer/blob/main/docs/INSTALL.md). Install Node.js 22.12 or newer, Python 3.10 through 3.15 for Garden, uv, Git and the agent tools. The guide uses Claude Code and Codex plus GitHub CLI for repository work. Crew runs agent jobs in containers. In Rancher Desktop, enable Kubernetes and follow the guide’s check for a ready node and a positive process limit of at most 4096 per pod.

```sh
npx -y wicked-installer@latest install wicked-crew wicked-interactive
export PATH="$HOME/.local/bin:$PATH"
wicked-crew serve
```

Open [Studio on this Mac](http://127.0.0.1:7701/). Crew bundles Studio and starts Interactive when needed. Leave Crew running. Sign in two different coding agents under **Helpers** for a writer and a separate check. Providers may charge for use. To work from a repository, add it under **Repositories**.

In Claude Code you can add the plugin with `/plugin marketplace add mikeparcewski/wicked-interactive` and then `/plugin install wicked-interactive`.

If Studio does not open, check `curl -s http://127.0.0.1:7701/api/v1/health` in another terminal. Look for `"status":"ok"`. Chrome or Chromium is needed to print PDFs. For the full recording and cutting workflow, provide a browser and ffmpeg.

For a shared Mac, [turn on Crew sign in](https://github.com/mikeparcewski/wicked-crew/blob/main/docs/auth.md) and connect through HTTPS or an SSH tunnel. Anyone who can reach Crew before sign in is enabled has full rights. Everyone signed in can read the documents. Hosted agents send the material they read to their providers.

### Make a first document

1. Open a chat in Studio. Select the project and attach a source you can check, such as a short release note. Ask for a one page memo explaining the change to your team.
2. Read the brief, included sources and agents on the proposal. Choose **Create draft** (some proposals say **Make it**). Open the resulting document and read the checks for that version.
3. Change one sentence by hand and save. Interactive records a new version without asking a model.
4. Ask in chat to shorten **that memo**. If the proposal folds your edit under **Keeping your 1 edit**, expand it. Leave **Keep it** selected on the line you changed. Choose **Make the change**. A revision that loses the protected edit saves no version. Read the explanation on the card before trying again.
5. Open the version list. Inspect an earlier version, then return to the working version to export it. To export an earlier version without restoring it, use the [export API](docs/cli-and-api.md#export-a-version).

A deck made from the memo is a separate document. Compare it with the source. For a rewrite aimed at another audience, check the proposed words and speaker notes slide by slide before accepting.

## What Studio exposes

Use Studio to edit text, inspect versions, arrange slides, change speaker notes, compare audience proposals, review the work, match a public website’s appearance, export files and edit a recorded demo. Controls depend on the paired Studio and Crew builds. The [user guide](docs/using-interactive.md) explains when an approval goes stale and how to restore earlier work. The [service guide](docs/cli-and-api.md) covers precise export settings, version checks and integrations.

## Exports

| Send | What the recipient gets |
|---|---|
| HTML | A file with local assets embedded where possible. External references can still load over the network. |
| PDF | The printed layout. Use it for diagrams and designed pages. Check the page count and any omitted resources. |
| PowerPoint | Editable titles, text and speaker notes in the version’s theme. Pictures, charts and the drawn layout stay out of the PowerPoint file. |
| Video | A silent MP4. Fetch the [matching WebVTT file](docs/using-interactive.md#record-a-demo) separately through the API and check for cues. A GIF or a poster is useful for a short preview. |

Open the file before sharing it. Check [export dependencies and network behavior](docs/cli-and-api.md#export-a-version), especially if the file must work offline.

## Video chapters and re-cuts

Start a **Demo video** job in Studio against an app running on the same Mac as Crew. Review and approve its plan before recording. Show the control without submitting a change. On a read-only run a blocked write fails the named chapter. Check the recording before sharing.

Keep takes, trim a chapter, change the order or restore an earlier cut as a new version. The recorder can draw a pointer, callouts, cards and captions. Interactive renders silent video. Add a spoken track in a separate mix. See [recording, captions and cuts](docs/using-interactive.md#record-a-demo).

### Import an already styled recording

A compatible Crew recorder can supply its own introduction and graphics. [The import contract](docs/cli-and-api.md#video-requests) explains how to retain those frames without doubling the titles or captions. This capability depends on your installed version.

## Moving? The builder UI now lives in wicked-studio

Open Studio through Crew. A direct visit to the Interactive port redirects to the recorded Studio address when one exists. An old `?doc=` bookmark opens the matching project document when it can be resolved. Otherwise it opens the board. Without a Studio address the service explains how to reach the UI.

**Looking for old documents?** Compare the documents directory printed by Crew with the one you used before. A direct `serve` defaults to `~/wicked-interactive/docs`. Newer Crew installations choose a directory under the daemon’s state home and can use different directories for different projects. Changing the default does not move your files. See [finding an existing workspace](docs/cli-and-api.md#find-an-existing-workspace).

## What lives here

This repository contains the local HTTP service, the version and edit logic, theme support, export and recording tools, the command line and the event definitions. Start with the [current architecture](docs/architecture.md) or consult the [architecture decisions](docs/architecture-decisions.md) for historical context. See [package and release checks](docs/releases.md) and the separate [Astro website package](site/package.json).

## Why this repo stays live

Studio supplies the editor. Crew still launches this package as a local service. The old standalone editor is retained only for engine development. To integrate without Studio, [run the API directly](docs/cli-and-api.md#run-the-service-directly).

**Version note.** Crew 0.29.0 requests `wicked-interactive@^0.18.0` by default. These guides describe the source in this checkout. It includes changes after the [v0.17.0 tag](https://github.com/mikeparcewski/wicked-interactive/tree/v0.17.0). Check [your running version](docs/cli-and-api.md#identify-the-running-service) before relying on newer features.

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
