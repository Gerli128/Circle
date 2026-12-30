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
- A selected photo is previewed as a centered 200 × 200 crop. The original file stays in the browser. Save transmits the resized JPEG.

## Private photo rollback

Previously, the browser uploaded a new immutable object before calling `circle_apply`. A rejected write left the upload behind because the bucket permits member inserts and referenced reads, with no client delete policy.

Photo saves now go through the same-origin `/api/rpc/circle_apply` handler. It verifies the bearer token with Supabase Auth and generates a random path under that user's UUID. It overwrites any supplied photo key, uploads without upsert and calls the existing revision-checked RPC as the member. Other edits retain the original direct RPC path. A successful transaction attaches the object to the requested profile. A later snapshot refresh failure never triggers deletion.

On a confirmed database rejection, the handler reads the authorized snapshot and checks every profile for the key. Only a successful upload from this request, with a confirmed rejection and no references, is eligible for deletion. The key stays private to the handler until commit. There is no endpoint for deleting a caller-selected object. Only the compensating Storage removal uses the server-only `CIRCLE_SUPABASE_ADMIN_KEY`. Supply this through the server process environment, including for local development. Never use a VITE prefix. The session endpoint, schema, RLS, Storage policies, dependencies and audit functions are unchanged.

If deletion or the reference check fails, the original write error remains visible with a cleanup warning. A missing server credential also prevents cleanup. A process interruption, an unconfirmed upload or an uncertain transaction outcome can leave an unreferenced private object. Losing the browser connection does not initiate removal. There is no durable retry queue. Retired photos are retained. Any future cleanup of old objects requires an operator-approved retention policy and fresh checks for references and in-flight writes.

## Table performance

Headless Chromium 156.0.8078.79 on the Cloud workspace. Medians in milliseconds from three fresh pages per size, comparing `eeb3ef7` with the refined grid. Reproduce with `CIRCLE_TEST_CHROMIUM=/usr/bin/chromium node scripts/benchmark-table.mjs`. The script uses fictional snapshots and measures client work through forced layout. It excludes network, database latency and final paint. Save includes validation, diff creation, an in-memory commit of 100 changed rows and rendering the returned snapshot.

| Action | 500 before | 500 after | 1,000 before | 1,000 after |
| --- | ---: | ---: | ---: | ---: |
| Open Table | 528.5 | 141.6 | 673.7 | 143.0 |
| Filter to half by country | 92.4 | 35.5 | 155.4 | 40.9 |
| Sort all by room | 202.8 | 56.3 | 265.1 | 41.6 |
| Enter edit mode | 524.8 | 89.5 | 935.4 | 80.2 |
| Edit one ID | 18.2 | 4.0 | 36.6 | 2.1 |
| Reject duplicate ID | 10.2 | 6.9 | 11.1 | 29.0 |
| Paste 100 rows × 3 columns | 460.4 | 73.5 | 638.0 | 71.4 |
| Save batch | 721.2 | 89.0 | 900.8 | 124.0 |

Rebuilding 7,000 or 14,000 inputs on paste caused visible stalls. The grid now renders 50 rows at a time (700 editor inputs), reuses a numeric collator and avoids a second render after committing. Sorting, filtering, paste and validation still operate over the complete applicable data. Keyboard navigation and paste cross pages. The 102-row regression checks an off-page duplicate, a new row, failed Save, retained edits and Cancel. Filtered-out rows remain in the uniqueness check and outside the write set.

At 1,000 rows, duplicate rejection was slower in this sample (22.6–56.2 ms after the change). Full validation still scans every row. At 500 and 1,000 rows the median retained JavaScript heap after forced collection was 1.11 and 1.25 MiB after Save, then 1.15 and 1.29 MiB after three edit/cancel cycles. This short check does not measure native DOM memory or rule out long-term leaks. Whole-directory snapshots, conservative revision conflicts and the existing RPC limits of 1,000 changes per kind and 2,000,000 bytes still apply.

## Regression coverage

- Unit tests exercise fresh upload and commit, stale rollback, failed deletion, upload collision, uncertain outcome, failed reference checks and another profile referencing the object.
- The real Chromium workflows use loopback Supabase, fictional accounts and the actual session, Storage, Realtime and transaction paths. They inspect stored keys and rows after a rejected replacement, check the original private photo, and exercise note append, author edit, another editor's denial and administrator deletion.
- Comparison covers duplicate names, exact IDs, two and three people, known differences and unknown values. Spreadsheet checks include sorting, filtering, paste, two invalid rows, correction, a committed batch, a concurrent rejection, retained drafts and hidden records. Teardown removes test profiles, photos and users.
- Separate isolated Chromium fixtures exercise mobile and desktop layouts, simulated failures and page boundaries. The database tests also check direct unauthorized note writes and member Storage deletion.

## Acceptance verification

The [first stack run](https://github.com/Gerli128/Circle/actions/runs/52097002008) passed all six integration tests and 14 of 15 browser tests. A delayed Realtime snapshot overwrote a stale-save error with a generic notice. The editor now preserves the rejection while the draft is open. An isolated regression deliberately delivers a snapshot after the error. The two-session browser test verifies the fix against Supabase.

[Full verification on 2d36f24](https://github.com/Gerli128/Circle/actions/runs/52097449762) ran the following commands with fictional fixtures on fresh source and restore stacks.

| Command | Result |
| --- | --- |
| `npm ci` | Passed with the existing lockfile |
| `npm run build` | TypeScript and Vite passed |
| `npm test` | 11 passed, 0 failed |
| `npm run test:integration` | 6 passed, 0 failed |
| `npm run test:browser` | 15 passed, 0 failed, including 3 real backend workflows and 12 isolated tests |

Local verification also passed the clean install, a build with fictional Supabase settings, all 11 unit tests and all 12 isolated Chromium tests. The configured build contained the photo endpoint and excluded a server-only credential marker. The local Docker VFS driver exhausted the workspace quota extracting PostgreSQL, so the two-stack tests ran in GitHub Actions. The workflow warns about action runtime versions. No workflow, database or dependency changes were made.

**Phase 2 is ready for functional acceptance** within the measured scope. The remaining risks are interrupted photo operations, heavy full-snapshot workloads, and directory-wide conflicts. Production readiness, deployment and graph work are outside this review.
