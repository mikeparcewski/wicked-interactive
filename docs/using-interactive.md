# Use Interactive in Studio

[Set up the Mac](../README.md#requirements) · [Use your own code without Crew](cli-and-api.md#use-interactive-without-crew) · [Service and export settings](cli-and-api.md) · [What’s tested, and the limits](whats-tested.md)

Studio is the editor. Crew runs the jobs and routes them to agents. Interactive saves versions, makes the files you send and keeps a recording’s takes and cuts. The controls below depend on which Studio, Crew and Interactive versions run together. If a control is missing, [check the service for this project](cli-and-api.md#identify-the-running-service).

## Make a memo someone can check

Suppose the front desk is retiring its paper visitor book. Pick the project in Studio and give the chat the release note or the completed job that describes the change. Try this request.

> Write a one page memo for reception. Explain how to check in a visitor, who gets the message and what to do if the screen fails. Flag anything the release note leaves out.

1. Check the source, destination and assigned agents on the proposal. Choose **Create draft** (some proposals say **Make it**). Open the result and read the checks for that version.
2. Compare a figure with the line it cites. A new claim such as “6 desks” needs evidence. For a URL, the source check looks for the address in the project. Open the link yourself to check the destination. A citation can still be wrong.
3. If a first draft fails a required check, read the reason. A first draft can also arrive with a check unavailable or unverified. Resolve that gap before relying on the claim.
4. In the Page or Document editor, select an editable sentence and press **Enter**. Change the text and press **Enter** again to save. Clicking away cancels the edit. A change makes a new version without a model call. Wait for confirmation. If it is missing, check the version list before repeating the save.

A hosted agent may send the brief and material it reads to its provider. Only add sources that the selected agents may see. Check the contents of attachments and exported files before sharing them.

## Keep a correction on the next revision

Ask in chat to shorten **this memo**. If the proposal folds your edit under **Keeping your 1 edit**, expand it. Leave **Keep it** selected on that line. Choose **Make the change**. Crew checks the text on the same identified element. Check the placement too. Moving that element can still preserve its words. If the revision loses that edit or the required revision check cannot run, the card explains why and no revision is saved. Read the reason before choosing **Try again**. To let the agent replace a particular edit, choose **Let this change it** for that edit.

This choice applies to a chat revision of the same document. When you turn the memo into a deck, rewrite for a different audience, change a theme or restore an earlier version, read the result again. A new document has its own history. Direct API calls do not get Crew’s chat revision checks.

Edits take turns. There are no shared cursors. If someone else saves while a change is in flight, inspect the newer version. Copy out any unsaved local text first. Reapply your correction to the latest version. A conflict can prevent an older draft from landing.

## Review and share one version

After a page edit, save it and check the displayed version. Expand the editor, open **Checks** and choose **Review this version**. Studio asks Crew to review that saved version. Four roles describe the questions to ask. They can share a provider.

| Studio label | A question about the visitor guide |
|---|---|
| Intent | Can reception staff tell what to do when the screen fails? |
| Copy | Does the wording make it clear who gets the message? |
| Accessibility | Can readers follow the headings and understand where each link leads? |
| Quality | Do instructions overlap or disappear in the page layout? |

**Read the verdicts.** Studio counts the review as complete when each role has a verdict on that version. **Changes asked for** and **Could not run** still need attention. Look at the recorded author and reviewer before relying on independence. An earlier review keeps its version. If the four results already exist, Studio can reuse them. After 15 minutes with missing results, use **Read again** to check later. The [request path](architecture.md#review-one-saved-version) explains which parts require Crew.
* **Read earlier work.** Choose a numbered version to inspect it. Select **Back to the working version** to leave it alone. Share the link to a specific version when a teammate needs to see exactly what you saw. They need access to the same Crew installation and project.
* **Restore deliberately.** Choose **Make this the working version** beside an earlier version to copy it forward. If version 5 is current and you restore version 2, you get a new version with the older contents. Recheck any fixes made in versions 3 through 5. Those versions remain in the history.
* **Send a file.** Return to the working version before exporting. In **Export**, choose **Web page** for HTML or **PDF** for the layout. For a deck, **PowerPoint** gives you editable text and notes. Choose **Download** when the file is ready. Check the page count and missing images. HTML may fetch remote resources when opened. PDF networking differs by version. See [export settings](cli-and-api.md#export-a-version).

Removing a document through the service retires it. The normal list hides it, the name remains reserved and files remain on the Mac. Retirement does not erase sensitive data or recall a file someone has already downloaded.

## Prepare a deck for a second audience

1. Ask for a deck from the memo. Check that the fallback procedure and its source came through. Arrange the slides and edit the speaker notes. Present it in the browser to check the fit. Run through the notes with the presenter.
2. In **Review**, choose **Approve** on a slide or choose **Ask for changes**, enter a note and choose **Save**. A move preserves its approval. Changing the words or notes makes the decision stale. Review the design again after changing the theme. Check the slide count and any overflow before exporting. An approval is a review record. It does not restrict export.
3. Under the audience, choose **Set it** or **Change it**. Select a preset or describe the readers. To save only the audience, choose **Just record it**. To start a rewrite, choose the length and whether to **Keep the slides I approved as they are**, then choose **Rewrite it for them**. If every slide is approved and kept, there is nothing to rewrite.
4. Choose **Compare** once the proposal arrives. Read the changes to the slides and speaker notes. Studio counts unchanged slides separately. **Keep it** accepts the proposal. **Drop it** returns to the earlier deck when possible. Check the latest version if a rewrite was still running or another edit arrived.

To match a public website, use the theme tools to provide its address. This opens the public page. A learned theme belongs to this document and can apply to its later versions. Restoring older content may leave the learned theme in place for the next edit. It can miss the look if the page is unavailable, the rules are invalid or existing styles win. Check the contrast and actual layout on screen. Keep a PDF when the drawings matter. PowerPoint carries editable words and notes.

## Record a demo

1. Start the app on the same Mac as Crew with sample data. Open **New job** and choose **Demo video**. Enter the running app’s loopback URL, who will watch and what to show. Avoid private names, live accounts and forms that submit a change.
2. Review the recording plan. Request a revised plan to change titles, captions or pointers. If presenter notes are available, choose **Edit the script** and then **Save the script** after an edit. These notes add no audio. Approve the plan when ready. Crew uses Garden’s recorder for the job. It can draw the pointer, callouts, title cards and captions.
3. In a read-only run, a blocked write fails the named chapter. Remove the action or prepare the state in advance. Use a test app that never changes real data on a read. A separate option in compatible builds records in a throwaway Studio with explicit consent to make changes there. Use fixture data for that option.
4. Review the stills and play the whole take. Check which reviewers may see the images. For a Crew app whose data must stay out of the model, Crew can route the recording to human review and withhold the stills from the agent. If a chapter shows the wrong action, **Record it again** sends a note back to the planner. Approve the new plan to record another take of every chapter.
5. After the job finishes, choose **Edit the cut** to make an editable copy. In **Options → Chapters**, move, rename or trim a chapter. If **Take** appears, pick a take before trimming. A different take resets the trim. Where cut chat is available, ask to drop a chapter or supply new caption words. Review the proposal and choose **Change the video**. For WebVTT cues from the chapter words, turn on **Captions** under **Options → Captions**. Leave **Burn into video** off to avoid adding those words to the picture. Text already in the recording stays there. Restoring an earlier cut renders a new version from the retained takes.
6. Choose **Export → Video**, then **Download** for the silent MP4. For the matching WebVTT file, use the [video API](cli-and-api.md#video-requests). Under `/d/:doc/api/demo`, request `GET /cut?version=N` with the exported version number and fetch the file named in `render.vtt` with `GET /recording/:name`. Check for cues and for captions already drawn into the picture before adding another layer. Mix spoken audio separately after the timing is final.

For browser checks, ffmpeg, a failed take or an already styled recording, see [video requests](cli-and-api.md#video-requests).

## Share the Mac

Enable [Crew sign in](https://github.com/mikeparcewski/wicked-crew/blob/main/docs/auth.md) before giving anyone access. Until then, anyone who can reach Crew has full rights. Use HTTPS or an SSH tunnel for remote access. Keep Interactive’s own service on loopback.

Everyone signed in can read the documents and their versions. Give observers read access. An operator can edit and start jobs. A human administrator can manage access and open host terminals. Review the host settings before granting operator access. The operator can still run work on that Mac. Use a separate installation when readers need different document visibility.

**Checked on this release** means we ran it on the build you install. **Tested** means automated tests run it. **Not tried yet** means it’s built and we haven’t run it in this setup. **Beta** means it works with known rough edges.
