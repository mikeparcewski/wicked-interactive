# What’s tested, and the limits

[Use Interactive in Studio](using-interactive.md) · [Identify the running service](cli-and-api.md#identify-the-running-service) · [Export settings](cli-and-api.md#export-a-version)

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.

These links describe the source in this checkout. They establish coverage only. No release pass is claimed here. Paired Studio, Crew and Garden links point to specific source revisions. Test doubles, fixtures and optional browser or media checks do not establish which features are installed on your Mac.

## Before relying on a result

| What to verify | Status | What to do |
|---|---|---|
| A clean Mac install with your agents, shared sign in and real provider calls | Not tried yet | Record the exact versions. Check a first job and a second user’s access with sample data. |
| Your actual document exported in the recipient’s browser and presentation software | Not tried yet | Compare page breaks, fonts, diagrams, missing resources and presenter notes. PowerPoint carries text and notes. Use PDF for the drawn layout. |
| A full recording from plan through review, recut and playback on the receiving device | Not tried yet | Watch the MP4 with its matching WebVTT. Check the [silent encoder](../src/service/demo-cut.js#L555). Add speech in a separate mix. |
| Captions and card text drawn into the picture across different browsers and ffmpeg builds | Not tried yet | Check the rendered file and [per-version fields](../src/service/demo-cut.js#L617). A requested overlay can be unavailable. Imported graphics may already include text. |

## What runs without Crew

The [two-section report](cli-and-api.md#make-a-report-from-a-file) was created and validated from source at `3edcca5` with Node.js 26.15.0 and locally available dependencies. Both commands exited successfully with network access and child processes blocked. The validator returned `valid: true` and a section count of two. An unknown section type failed creation and validation. Adding `--project` without a Crew API failed and left no project document.

The [JavaScript example](cli-and-api.md#edit-text-in-javascript) also changed a paragraph without a model. These were source examples. The local `js-yaml` version was 5.6.0. The lock file specifies 5.6.1. A clean package install, browser rendering, delivery of the optional bus event, a running service and successful Crew project registration still need separate checks.

| Behavior | Status | Automated tests |
|---|---|---|
| Give reviewable blocks stable identifiers and apply an exact text change. | Tested | [Block IDs](../test/instrument.test.js#L5) · [Keep IDs](../test/instrument.test.js#L24) · [Text edit](../test/regenerate.test.js#L11) |
| Skip an edit when the original words have changed. Reject a structural rewrite without a model callback. | Tested | [Stale text](../test/regenerate.test.js#L47) · [Missing callback](../test/regenerate.test.js#L102) |
| Serialize and read feedback. Fork a version without removing the prior lineage. | Tested | [Feedback round trip](../test/feedback-schema.test.js#L88) · [Fork](../test/versions.test.js#L28) |
| Complete the full brochure example in a new host project, including the file write and the stale retry. | Not tried yet | [Public imports](../src/index.js#L4) · [Stale check](../src/core/regenerate.js#L93) · [Branch](../src/core/versions.js#L161) |
| Report a missing Garden plugin. Skip the Crew connection check when no address is configured. | Tested | [Missing plugin](../test/preflight.test.js#L46) · [Unset Crew address](../test/preflight.test.js#L255) |
| Create a local HTML document and fork it with no Crew project. Refuse a project binding without Crew. | Tested | [Unbound document](../test/project-binding.test.js#L78) · [Missing Crew API](../test/project-binding.test.js#L266) |
| Restrict which producers can submit events. Recognize Crew as a source of agent results. | Tested | [Producer rules](../test/events.test.js#L32) · [Crew events](../test/events.test.js#L48) |
| Map a local Garden council record into report sections. Return pending content for an unknown record. | Tested | [Council record](../test/from-garden.test.js#L47) · [Missing record](../test/from-garden.test.js#L78) |

## Differences between builds

The PDF network default, checks for visible theme changes, editing multiple notes sections and preserving already styled imports vary across versions. In particular, v0.17.0 can fetch resources while printing a PDF. [Check the running build](cli-and-api.md#identify-the-running-service) before assuming the defaults below.

## Start the service and find your work

| Behavior | Status | Automated tests |
|---|---|---|
| Discover Studio from the service port. Handle a missing Studio address and old document links. | Tested | [No configured address](../test/shell-retirement.test.js#L44) · [Redirect](../test/shell-retirement.test.js#L58) · [Old bookmarks](../test/shell-retirement.test.js#L69) |
| Serve the old shell only in development mode. | Tested | [Standalone flag](../test/shell-retirement.test.js#L134) · [Environment setting](../test/shell-retirement.test.js#L146) |
| Use Studio’s document capabilities without serving the retired shell. | Tested | [API coverage](../test/api-parity.test.js#L51) |
| Bind listeners only to loopback. The second test needs a suitable network interface. | Tested | [Listening addresses](../test/loopback-bind.test.js#L79) · [Other interfaces](../test/loopback-bind.test.js#L91) |
| Keep a command for one documents directory out of a different one. | Tested | [Two service roots](../test/bridge-two-roots.test.js#L143) |
| Register an existing project and fail the creation if Crew cannot be reached. | Tested | [Project membership](../test/project-binding.test.js#L145) · [Unavailable Crew](../test/project-binding.test.js#L122) |
| Re-register stored memberships. Reject adoption without a configured Crew API. | Tested | [Adoption](../test/project-binding.test.js#L234) · [Missing API](../test/project-binding.test.js#L289) |
| Resolve default and project-specific directories in the paired Crew build. | Tested | [Default root](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-bridge-root.test.ts#L55) · [Project directory](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-bridge-root.test.ts#L105) · [Explicit root](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-bridge-root.test.ts#L120) |
| Check Crew’s requested package range against the installed executable. | Tested | [Range override](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-bridge-spec.test.ts#L61) · [Executable selection](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-bridge-spec.test.ts#L153) |

## Make a change and share a version

| Behavior | Status | Automated tests |
|---|---|---|
| Start at version 0, advance the current version and preserve the earlier manifest. | Tested | [Initial version](../test/versions.test.js#L5) · [Sequence](../test/versions.test.js#L13) · [Earlier manifest](../test/versions.test.js#L21) |
| Keep a custom editor identifier separate from the document’s export style. Reject an invalid identifier. | Tested | [Create, list and read](../test/multidoc.test.js#L53) |
| Acknowledge a submitted text edit, report the saved version and flag a later request against the old head. | Tested | [Receipt and conflict](../test/bridge.test.js#L104) · [Stale text](../test/workspace.test.js#L75) |
| Record the requested style at creation. Use it for a page, memo, brochure or slide deck export. | Tested | [Stored style](../test/export.test.js#L485) · [Print layout](../test/export.test.js#L303) |
| Record hand edits separately from agent work. Treat markup typed in a text edit as literal text. | Tested | [Edit provenance](../test/landing-contract.test.js#L244) · [Literal text](../test/edit-safety.test.js#L19) |
| Refuse a draft when another edit arrived first, including a queued hand edit. | Tested | [Conflict event](../test/landing-contract.test.js#L56) · [Queued edit](../test/landing-contract.test.js#L337) |
| Copy an older version forward. Reject a stale restore without creating a version. | Tested | [Copy forward](../test/queue-fork.test.js#L26) · [Stale request](../test/queue-fork.test.js#L101) |
| Open a linked version and tell earlier work from the current editor in Studio. | Tested | [Earlier version](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/linkedVersion.artifacts.test.tsx#L45) · [Current version](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/linkedVersion.artifacts.test.tsx#L53) |
| Retire a document while preserving files and reserving its name. Refuse retirement during a build. | Tested | [Retained history](../test/doc-retire.test.js#L119) · [Retired name](../test/doc-retire.test.js#L186) · [Active build](../test/doc-retire.test.js#L247) |
| Store an attached source and its indexing status. Restrict which events the UI can submit. | Tested | [Source update](../test/handlers.test.js#L190) · [Allowed UI events](../test/events.test.js#L92) |
| Tie a review to a version. Label older results and a failed read in the paired Studio build. | Tested | [Review fields](../test/events.test.js#L75) · [Older verdict](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/checksPanel.test.ts#L32) · [Read failure](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/checksPanel.test.ts#L45) |
| [Carry the selected version](../src/service/server.js#L1409) on a review request. If omitted, use the current version. | Tested | [Review request](../test/bridge.test.js#L278) |
| [Match all four reviewer roles](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/src/board/checksPanel.ts#L84) to the version on screen and keep a response to an earlier request separate in the paired Studio client. | Tested | [Client test](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/editorHostPhonePageReview.g13-g21.test.tsx#L66) · [Version change](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/editorHostPhonePageReview.g13-g21.test.tsx#L123) |
| Obtain four verdicts for a page edit from your own Crew service and configured agents. | Not tried yet | [Request](../src/service/server.js#L1431) · [Review roles](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/src/interactive/review-events.ts#L91) |
| Check a first draft separately from a revision. Crew rejects a failed check and can disclose an unavailable first check. | Tested | [Failed first check](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-draft-events.test.ts#L977) · [Unavailable first check](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/interactive-draft-events.test.ts#L1147) |
| In a chat revision, preserve the selected correction or refuse the draft. A different audience or format is separate work. | Tested | [Protected text](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/chat-refine-a5.test.ts#L110) · [Unavailable check](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/chat-refine-a5.test.ts#L399) · [Same document](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/chat-refine-a5.test.ts#L802) |
| Keep a hand-edited title and release only the correction the writer allowed to change. A theme change adds no protected edit. | Tested | [Kept title](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_keep_check.py#L53) · [Release one change](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_keep_check.py#L65) · [Theme change](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_keep_check.py#L138) |
| Flag an uncited number. Check a URL against repository text and compare citations to lines. These checks do not establish factual accuracy. | Tested | [Uncited figure](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_claims_scan.py#L65) · [Repository URL](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_claims_scan.py#L143) · [Wrong line](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/draft/test_claims_scan.py#L216) |

## Prepare and review a deck

| Behavior | Status | Automated tests |
|---|---|---|
| Duplicate a slide with notes or insert a blank slide using an existing layout. | Tested | [Duplicate](../test/deck.test.js#L105) · [Insert](../test/deck.test.js#L130) |
| Edit plain-text notes. Require a current head for deck operations. | Tested | [Speaker notes](../test/deck.test.js#L150) · [Deck request](../test/deck.test.js#L251) |
| Carry a slide approval through a move. Revisit it when words, notes or theme change. | Tested | [Approval after a move](../test/deck-review.test.js#L88) · [Theme change](../test/deck-review.test.js#L195) |
| Allow one audience proposal at a time. Compare slide by slide in Studio and record a kept proposal. | Tested | [Keep and drop](../test/deck-review.test.js#L132) · [Compare](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/deckReview.test.tsx#L174) |
| Check overflow at presentation size and compare the stated slide count with the actual count. | Tested | [Slide dimensions](../test/deck-fit.test.js#L37) · [Count and overflow](../test/deck-fit.test.js#L53) |
| Enter presentation mode, move to the next slide and leave with Escape in the Studio test host. | Tested | [Presentation controls](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/wickedDeckPlugin.test.ts#L227) |
| Read a learned theme from the document and clear it for subsequent versions. | Tested | [Stored theme](../test/theme-readback.test.js#L70) · [Clear theme](../test/theme-readback.test.js#L196) |
| Reject internal hostnames for a public website. Accept a local PDF or image as a theme source. | Tested | [Website restrictions](../test/theme-grab.test.js#L200) · [Local PDF](../test/handlers.test.js#L233) · [Local image](../test/handlers.test.js#L253) |
| Avoid recording an invisible restyle. Report a missing browser or unverifiable rendering. | Tested | [No visible change](../test/theme-effect.test.js#L71) · [Missing browser](../test/theme-effect.test.js#L92) · [Cannot verify](../test/theme-effect.test.js#L107) |
| Distinguish fixed slide colours from a deck using theme values. Requires the browser fixture. | Tested | [Fixed colours](../test/theme-effect.test.js#L262) · [Visible restyle](../test/theme-effect.test.js#L268) |

## Export a file

| Behavior | Status | Automated tests |
|---|---|---|
| Name a file for its document and version. Embed local styles, scripts and images. Leave remote addresses intact in HTML. | Tested | [File name](../test/export.test.js#L84) · [Embedded assets](../test/export.test.js#L32) · [Remote URLs](../test/export.test.js#L47) |
| Refuse local assets outside allowed folders. Allow a specifically approved root. | Tested | [File boundary](../test/export.test.js#L698) · [Approved root](../test/export.test.js#L726) |
| List remote dependencies. Refuse incomplete strict offline requests with HTTP 422. | Tested | [Dependency receipt](../test/export.test.js#L756) · [Strict offline](../test/export.test.js#L881) |
| Print an A4 brochure and one slide per 16:9 PDF page. Requires Chrome or Chromium. | Tested | [Brochure](../test/export.test.js#L616) · [Deck](../test/export.test.js#L651) |
| In this checkout, block remote PDF loads by default and honour an explicit exception unless offline mode wins. Requires Chrome or Chromium. | Tested | [Blocked items](../test/export.test.js#L944) · [Explicit opt-in](../test/export.test.js#L970) |
| Keep the previous PDF when strict offline rendering detects a network request. Requires Chrome or Chromium. | Tested | [Previous PDF](../test/export.test.js#L1041) |
| Write editable slide text and speaker notes in order. Omit scripts, styles and hidden body text. | Tested | [PowerPoint contents](../test/pptx.test.js#L33) · [Hidden elements](../test/pptx.test.js#L74) · [Slide order](../test/deck.test.js#L364) |
| Check a PowerPoint export with no slide containers. The fallback produces one slide. | Tested | [Single-slide fallback](../test/pptx.test.js#L69) |
| Preserve two notes sections, including after an explicit whole-field edit in this checkout. | Tested | [Two notes sections](../test/pptx.test.js#L79) · [Edit both sections](../test/deck.test.js#L284) |

## Record and cut a demo

| Behavior | Status | Automated tests |
|---|---|---|
| Resolve a configured browser and still check for Playwright’s ffmpeg. | Tested | [Browser path](../test/recorder-installed-browser.test.js#L28) · [Media dependency](../test/recorder-installed-browser.test.js#L33) |
| Handle disabled automatic installation, enabled installation and an installation failure in test doubles. | Tested | [Disabled](../test/recorder-preflight.test.js#L126) · [Enabled](../test/recorder-preflight.test.js#L154) · [Failure](../test/recorder-preflight.test.js#L183) |
| Save script edits before approval in Studio. Show review findings and linked stills. | Tested | [Edited plan](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/recordingGateActions.test.tsx#L90) · [Review sheets](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/recordingGateActions.test.tsx#L230) |
| Limit the Crew demo to the same machine. Use human review for a Crew app whose data cannot go to a model. | Tested | [Loopback app](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/demo-routes.test.ts#L161) · [Human review](https://github.com/mikeparcewski/wicked-crew/blob/228ad3aa92963341661adb55bc453d9ddaadcf66/packages/crew/tests/demo-routes.test.ts#L169) |
| Draw cards and annotations and record a chapter using the approved design. These Garden tests need the recorder environment. | Tested | [Cards and annotations](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/demo/test_labs_video.py#L197) · [Recorded chapter](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/demo/test_labs_video.py#L277) |
| In Garden’s recorder, fail a blocked write with the request named. The disposable fixture has a separate, limited exception. | Tested | [Fixture exception](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/demo/test_readonly_recorder.py#L39) · [Request details](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/demo/test_readonly_recorder.py#L111) · [Submit attempt](https://github.com/mikeparcewski/wicked-garden/blob/c16246b3f6732e5181dda1b8a24218166d2f3c7f/tests/demo/test_readonly_recorder.py#L241) |
| Rehearse without a recording or a new version. Identify a blocked browser request during rehearsal. | Tested | [Dry run](../test/demo-readonly.test.js#L102) · [Blocked POST](../test/demo-readonly.test.js#L120) |
| Fail a recording on a blocked write. A failed attempt may leave media on disk without a saved version. | Tested | [Blocked recording](../test/demo-readonly.test.js#L147) · [Failed attempt](../test/demo-readonly.test.js#L246) |
| Select a take before trimming. Apply moves in order and reject the entire batch on an invalid edit. | Tested | [Ordered changes](../test/demo-cut-ops.test.js#L53) · [Invalid middle edit](../test/demo-cut-ops.test.js#L80) |
| Recover a pending request and return the original version on a retry. Reject stale cuts. | Tested | [Pending request](../test/demo-cut-ops.test.js#L510) · [Replay](../test/demo-cut-ops.test.js#L125) · [Stale cut](../test/demo-cut-ops.test.js#L144) |
| Show the requested cut and new version in Studio. Handle an older Crew without cut cards. | Tested | [Cut proposal](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/chatArtifacts.cut.test.tsx#L143) · [Older Crew](https://github.com/mikeparcewski/wicked-studio/blob/2e7bb94b12902d7577bc9437d2154ec672f303a7/tests/chatArtifacts.cut.test.tsx#L186) |
| Fit long caption cues inside their stitched chapter and treat author text as literal. | Tested | [WebVTT and ASS timing](../test/demo-cut.test.js#L101) · [Literal caption text](../test/demo-cut.test.js#L126) |
| Stage an import, create a single cut and keep staged inputs available after a failed import. | Tested | [Stage](../test/demo-import.test.js#L36) · [Import once](../test/demo-import.test.js#L45) · [Retry](../test/demo-import.test.js#L123) |
| Keep supplied Wicked Labs graphics across trim and restore in this checkout. | Tested | [Already styled input](../test/demo-import.test.js#L65) |
| Restore an earlier cut as a new version. Report a missing take and refuse an ordinary document fork. | Tested | [Restored cut](../test/demo-cut-history.test.js#L50) · [Missing take](../test/demo-cut-history.test.js#L71) · [Restore route](../test/demo-cut-history.test.js#L99) |
| Use ffmpeg to check trimmed duration, chapter order, GIF output and light and dark title cards. These tests require media tools. | Tested | [Rendered cut](../test/demo-cut.test.js#L328) · [Title cards](../test/video-skin.test.js#L107) |
| Preserve a prior cut when encoding or the local overlay renderer fails. | Tested | [Encoding failure](../test/demo-cut.test.js#L163) · [Overlay failure](../test/video-skin.test.js#L143) |

## Check an exact release

In a complete development checkout with its declared dependencies, `npm test` runs the [Node test suite](../package.json). Record the commit or package version, operating system, browser, media tools and skipped tests. Several tests need a local browser or ffmpeg. The Crew, Studio and Garden tests run in their respective repositories.

For a release record, also run the end-to-end flows at the top of this page. Include any disabled checks and the versions of the paired services. Review an unsupported number, a stale edit, a rejected write and a restored cut as well as the successful cases.

[Back to the README](../README.md)
