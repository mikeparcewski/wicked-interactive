# How Interactive saves a document

[Use the editor](using-interactive.md) · [CLI and API](cli-and-api.md) · [Build and release](releases.md) · [What’s tested](whats-tested.md)

Suppose you change the check-in directions on a visitor page. You can
replace one sentence in your own application, keep a history on disk or
ask a team to review the saved page. Choose the smallest interface that
covers the job.

| Your goal | Entry point | Who does the rest |
|---|---|---|
| Apply exact text edits in a build | [JavaScript exports](../src/index.js#L4) | Your program supplies the HTML, checks the results and saves them. Try the [brochure](../examples/README.md). |
| Produce one report from structured data | [Create and validate](cli-and-api.md#make-a-report-from-a-file) | The CLI writes the file. It also tries to [notify the local bus](../src/artifact/create.js#L79). |
| Keep a local version history | [Run the service](cli-and-api.md#run-the-service-directly) | Interactive manages the documents directory and opens [wicked-bus](../src/service/bus-client.js#L43). A direct client can supply HTML without a Crew project. |
| Edit with a team | [Studio](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/api/interactive.ts#L254) | Crew connects the project to Interactive and runs jobs with the configured agents. Studio displays the editor and the results. |

The JavaScript module has no UI. It can apply a matching text change
without a model. For a structural rewrite, the caller must provide a
[callback](../src/core/regenerate.js#L133). In the service, a separate
consumer can act on a request. Sending the request tells you nothing yet
about the result.

## Follow a change on disk

[Service startup](../src/service/server.js#L1584) loads the root, opens
the bus, subscribes to events and listens on loopback. The ordinary
[service landing page](../src/service/server.js#L1579) directs people to
Studio. For a client, use the [document routes](cli-and-api.md#document-routes)
under [`/d/:doc`](../src/service/server.js#L1017).

1. Read [`GET /api/versions`](../src/service/server.js#L331) for the
   document’s `head` and history. `GET /doc` reads the head. Use
   `GET /doc/:version` with the number 2 to keep showing that version
   even if the head advances.
2. [Feedback](../src/service/workspace.js#L61) records a base and reserves
   a number in `_vN.md`. A receipt confirms submission. Look in the
   manifest to see whether a new HTML version exists.
3. Interactive [applies exact edits](../src/service/workspace.js#L104),
   reports rejected or stale edits and prepares fragments for structural
   changes. If the prepared HTML is [unchanged](../src/service/workspace.js#L125),
   the batch adds no version. A [mixed batch](../test/structural.test.js#L87)
   can save the text changes first and a later rewrite separately.
4. When the content changes, Interactive writes `_vN.html` and
   [updates the manifest](../src/service/workspace.js#L132). It writes
   individual files through [temporary files and rename](../src/service/fsstore.js#L10).
   Read `versions.json` for parent relationships. A gap in the numbers
   can be a [stale edit](../test/workspace.test.js#L75).

To make page version 2 current again, submit `from: 2` to
[`POST /api/fork`](../src/service/server.js#L353) with the `expect_head`
you just read. Interactive [copies version 2](../src/service/workspace.js#L153)
to a new number with 2 as its parent. Later work is still available.
On [`409 head_moved`](../test/queue-fork.test.js#L101), read the intervening
work before deciding whether to retry. For a video cut use
[`POST /api/demo/restore`](../src/service/server.js#L298).

## Review one saved version

1. In Studio, **Review this version** sends [the document and displayed
   version](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/board/checksPanel.ts#L92)
   to the project’s [events endpoint](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/api/interactive.ts#L591).
2. Interactive [checks the number](../src/service/server.js#L1409) against
   the document history. An omitted version means the head at request
   time. A supplied `null` or unknown version gets a 400. Interactive
   [looks up the project](../src/service/server.js#L1426) on disk and
   returns the event and correlation IDs on successful submission.
3. Crew handles [review requests](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/src/interactive/review-events.ts#L179).
   Its default set covers intent, accessibility, copy and quality. These
   are roles. Check which agents and providers actually contributed.
4. Studio [reads results for the requested version](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/api/docChecks.ts#L66).
   The panel [looks for a verdict from each role](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/board/checksPanel.ts#L84)
   on that version. Review a later edit separately. A verdict can report
   a problem or a check that could not run.

For a slide deck, [decisions about individual slides](../src/service/deck-review.js#L75)
are separate. The service [compares the saved slide and its history](../src/service/deck-review.js#L70).
An approval can follow [a moved slide](../test/deck-review.test.js#L88).
Review it again after changing its words, notes or theme.

## Export the version you reviewed

Pass that version to [the export route](../src/service/server.js#L445).
Inspect the downloaded file and its dependency information. [Format,
offline settings and available tools](cli-and-api.md#export-a-version)
determine what recipients can see.

The [decision record](architecture-decisions.md) explains earlier design
choices. For the installed behavior, [identify the running build](cli-and-api.md#identify-the-running-service)
and check [differences between builds](whats-tested.md#differences-between-builds).

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
