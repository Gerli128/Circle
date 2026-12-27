# Circle Phase 2

## Audit before changes

Reviewed Phase 1 at 1b08b7a against brief sections 2–7 and the Phase 2 roadmap. The React session shell loads a role-specific snapshot into the directory. The adapter diffs staged edits and submits one revision-checked transaction through circle_apply. The legacy prototype is separate.

| Area | Baseline finding |
| --- | --- |
| Working in Phase 1 | Empty Cards, live search, anchored bar, compact results and modal profiles. Staged grid, sort, filters and paste. Separate notes, permission checks, photo cropping and private upload. |
| Partial | Search AND logic and month correction existed. Table validation stopped at the first error. Commands previewed changes but student ID tags could be interpreted as assignments. |
| Defects | Punctuation could match everyone. Broad token matching mixed field meanings. Comparison allowed partial identities. Malformed or unauthorized commands could reach preview. |
| Missing | Track filter, row diagnostics across a batch, crop preview, note attribution and explicit single-note commands, exact picker and difference highlighting. |
| Out of scope | Network layout and relationship editing already exist. No graph development, deployment, import or release changes. |

## Using the changes

- Search with `room 253 Japan`, `birthday November`, `student id 001` or `major:"Mechanical Engineering" year:2026`. Use quotes around multi-word values after a field label. An unknown query is distinguished from known criteria with zero results.
- Type `compare` for the picker or `compare 001, 002, 003`. Known values that differ are highlighted. A dash means unknown. Open any profile directly.
- Use `/update #id: 001 #room: 235` to target an exact string ID. Change IDs or clear profile fields in Edit profile. Commands require a nonempty value and confirmation.
- `#notes: Plays chess` appends. For one existing note use `/update 001 #replace note: NOTE_ID New text` or `/update 001 #delete note: NOTE_ID`. Expand Note ID under an editable note to get its identifier. Existing author and administrator rules apply. Other members are identified by a short account ID because the directory snapshot does not include their email addresses.
- Filtering and sorting carry into Edit table. Paste a spreadsheet block at the starting cell. Correct all listed row errors before Save. On a stale revision, preserve a copy of desired edits before cancelling and reapplying them to the current directory.
- The photo preview shows the centered 200-pixel square crop. The existing private bucket and authenticated download flow remain in use. A rejected transaction after upload can leave an unattached private object.

## Verification and limits

Run `node --test tests/unit/validation.test.mjs` and `npm run test:browser -- core.spec.mjs` independently. The new Chromium tests mount the real directory with fictional snapshots and a rejecting save callback. Set CIRCLE_SCREENSHOTS to an output directory for captures. The existing integration and multi-browser tests still require the two disposable Supabase projects described in the workflow.

No schema changes or dependencies. The grid renders the selected rows without virtualization. Measure with representative fictional data before increasing the 1,000-changes-per-kind RPC limit or adding pagination.
