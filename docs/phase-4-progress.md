# Circle Phase 4 progress

| Item | Revision |
| --- | --- |
| Branch | `feature/circle-phase-4` |
| Starting `main` commit | `776e317f31b95d98de0c06b31e09d8f63f83bcb6` |
| Implementation commit | `b13b9661c9673e463682558f17050758210b7855` |
| Verified code and regression tests | `1091db12e4ee35812709388108b771fbf42f6b8e` |
| Draft pull request | [Gerli128/Circle #7](https://github.com/Gerli128/Circle/pull/7) |

## Production diagnosis

- Read-only checks on `circle-preview` found one active `administrator` and one active `editor`. Both accounts had confirmed Auth identities, daily-login username mappings, and current Auth session records. The audit log recorded 13 profile inserts and 33 profile updates attributed to the editor.
- From 2026-12-31 10:00 UTC through 2027-01-01 10:00 UTC, the save RPC logged 39 HTTP 200 responses and 12 HTTP 409 responses. PostgreSQL recorded 12 occurrences of `The directory changed` in the same window. The sampled save requests contained no HTTP 403 response. The aggregate logs do not identify the account, browser, or draft associated with each rejected request.
- `circle_apply` locks the singleton revision row, validates the current role and daily session, and compares the draft revision with the current revision. Every committed directory transaction advances that revision. The browser defers incoming snapshots while a form or table draft is open. Any intervening save could previously reject the draft, including a save to an unrelated profile.
- The baseline's passing browser suite includes a spreadsheet test that expects a draft to fail after another account edits a profile outside the draft's filter. The Phase 4 version verifies that both writes persist. [Baseline CI run](https://github.com/Gerli128/Circle/actions/runs/52771153939)
- Production function bodies for `circle_apply`, `circle_snapshot`, `circle_access`, `circle_manage_member`, `member_role`, `circle_session_current`, and `session_is_current` match the repository after normalizing whitespace. Realtime publishes the revision table. All eight public directory, account, audit, and revision tables have RLS enabled and deny direct writes from `authenticated`. The private contact and daily-login mapping tables also have RLS enabled and deny direct writes. The existing RPCs protect phone numbers and account management with administrator role checks.
- The original hosted `Circle` project already contained an Auth user and lacked the current group tables. Testing uses new local Supabase databases and fictional accounts. Production was queried read-only and received no test traffic from signed-in accounts.

## Implementation

On a `PT409` conflict, a batch containing only profile upserts can retry once after fetching a fresh authorized snapshot. Each target must still match its original snapshot row. For a new profile, its ID must still be absent. The retry uses the fresh revision, so a write arriving between the check and retry still triggers the existing conflict response. Photo saves qualify only if the rejected upload's cleanup is confirmed. Deletes, mixed transactions, same-profile changes, and uncertain outcomes keep the existing conflict protections.

A rejected edit stays open with an explanation. A confirmed save closes the draft even if the follow-up read fails. Circle waits for the committed revision or a newer snapshot before accepting another edit. There are no database migrations, role changes, RLS changes, or new privileges in this branch.

## Verification

| Check | Result |
| --- | --- |
| `npm run build` | Passed TypeScript and Vite |
| `npm test` | 28 passed, including four retry regressions |
| Chromium component, authentication, and graph tests | 21 passed, including the delayed-snapshot save regression |
| First GitHub Actions run | 7 integration tests and 28 browser tests passed, including the daily-login regression. One existing spreadsheet assertion still expected a false conflict and was updated. [First CI run](https://github.com/Gerli128/Circle/actions/runs/53120722087) |
| Full GitHub Actions rerun | Passed the build, all 28 unit tests, all 7 stack integration tests, the populated database upgrade check, and all 29 Chromium tests. [Verification run](https://github.com/Gerli128/Circle/actions/runs/53121218099) |

The isolated tests sign in to separate administrator, editor, and viewer accounts. They exercise profile forms, filtered spreadsheet edits, command entry, photos, notes, relationships, and groups. They check the administrator's private phone number and account controls, reject unauthorized viewer writes through the RPC, and preserve ownership restrictions. The daily-login browser test observes revision events over actual Supabase WebSockets in both directions, verifies the safe retry on an unrelated edit, and verifies that an overlapping edit retains the losing draft. The stack suite also issues simultaneous writes against the same revision and verifies one commit and one conflict.

GitHub Actions provisioned fresh loopback Supabase source and restore stacks. Local Chromium ran the component, authentication, and graph checks. The local Docker instance ran out of storage while preparing the database container, so the full stack results come from GitHub Actions.

## Production handoff

The existing editor membership is correct. No production account, schema, or configuration changes are required for this fix. In the administrator’s **Accounts** view, the expected settings for the friend’s account are **Role → Editor** and **Status → Active**, with their existing daily-login username assigned to that same confirmed Auth account.

Until the fix is released, copy the unsaved fields after a conflict, close or cancel the draft, reopen the latest profile, and reapply your changes. After an approved release, the remaining production check is a normal editor save and a two-account Realtime check using a change the owner authorizes. No merge or production deployment was performed.

## Task 2 · Five-minute inactivity expiration

Task 1 ends at `499f5bb99ed953900c7d6f31788233593fce305c`. The production observations and the no-migration instructions above apply to Task 1 alone. Task 2 requires a new database migration. All Task 2 database work used isolated loopback stacks in GitHub Actions. No production access, changes, merge or deployment.

| Change | Commit |
| --- | --- |
| Database predicate, session API and direct authorization tests | `f0749668fe9abd627c3aa884c179be2d581cb0d0` |
| Browser coordination, expiry and real-duration test | `ae8d7ad25355bd08de61d09a95043d9635182320` |
| Resume authorization, pending saves, lifecycle and storage tests | `77cf915a376b60f4fee0a85299dc82e0110a99c0` |
| Duplicate input handling, sustained use, Realtime replay and daily login | `83e724605015ce1047af0b28f93504c8d1480fe5` |

### Authorization and browser behavior

PostgreSQL accepts a session only while its last accepted input plus 300 seconds is strictly later than the database clock. The starting time is `auth.sessions.created_at`. Refreshing the JWT, reloading and opening another tab leave that starting time unchanged. Each Supabase session has its own private activity row, removed by cascade when Auth deletes the session. No activity rows enter directory backups. Existing mode and member cutoffs, revocation, Auth limits, membership, daily grants, Shanghai midnight, role checks and RLS still apply. The first applicable restriction wins.

The authenticated `circle_idle()` read returns the current session ID, server version and remaining milliseconds. Login and refresh require a live result. A write supplies the previous server version and a nonnegative queue delay. PostgreSQL derives user and session from the JWT, serializes reports per session, rechecks expiration after waiting, and accepts at most one update per second. It compares versions for equality and uses the database statement time minus the delay. A client cannot nominate a future activity time. Stale versions cannot overwrite a later grant. The limit applies to accepted updates. Requests still incur authorization work.

The browser listens for trusted key, input, pointer press, click, touch and wheel events. Scroll gestures qualify through wheel, keyboard, scrollbar presses or touch. Programmatic scroll events, pointer movement, key repeat, focus, polling, Realtime and refresh do not count. Reports are serialized and trailing input is coalesced. Tabs share only session-scoped timing metadata and a signed-out marker in local storage. BroadcastChannel also propagates logout. Neither credentials nor directory data are persisted there.

A timer and synchronous input and lifecycle checks enforce the last acknowledged deadline. Private UI is concealed on hide, freeze and page exit. A returning concealed page checks local time and server authorization before showing content. A failed resume check signs out. Expiry clears React session, account and directory state, removes the Realtime channel, disposes the graph, dialogs and table, revokes photo object URLs, and requests revocation using the old session's bearer token. Supabase fetches bypass the browser HTTP cache. The HttpOnly cookie may remain until refresh or cookie expiry. It cannot restore expired Circle authorization. PostgreSQL independently denies access even if no tab is running.

**Drafts are discarded.** Expiry never submits a form or saves a spreadsheet. A save already authorized before expiry may have committed. After signing in again, inspect the current record before repeating it. Late responses cannot mount an old directory or retry an old draft using a new session.

### Limits

- A browser cannot prove a human is present. Automation with valid credentials can issue reports while the session is live. The database controls time, ordering and expiration.
- Server time starts at session creation or accepted input receipt, adjusted for reported queue delay. The browser counts request transit time against the available budget. Slow or lost requests, particularly input just before expiry, can cause an earlier sign-out. Clock changes can affect local scheduling. Server authorization stays independent.
- Frozen JavaScript cannot repaint until resumed. Chromium tests simulate visibility changes, minimization through the hidden state, freezing and clock jumps. Physical sleep, OS task-switcher thumbnails and every browser's back-forward cache implementation were not tested. Previously copied data, screenshots, external downloads and already issued bearer links cannot be recalled.
- Administrator revocation takes effect on the server at the existing authorization check. A visible client learns of a change through access checks, including the 15-second fallback. Offline clients cannot learn a remote change until reconnecting. They retain the local inactivity and daily deadlines.

### Release and rollback after explicit owner approval only

1. Confirm the target and backup. Treat `circle-preview` as production. Rehearse the migration on a disposable stack at `00900`. Check that older untouched sessions fail closed and fresh daily sign-in works. Keep the last compatible application artifact.
2. During a maintenance window apply [20261120001000_circle_inactivity.sql](../supabase/migrations/20261120001000_circle_inactivity.sql) after `00900` using the normal migration workflow. Deploy the matching API and web bundle together. Older clients do not report activity, so require a reload and full sign-in. The new API needs the migration. No secret, role, Vercel or account changes are needed.
3. Check daily sign-in, cross-tab input and logout, denial of a stale read and a fresh sign-in. Check role-specific views and Realtime with approved test data only. Verify the migration ledger and monitor authentication failures.
4. Prefer a forward fix. If rollback is necessary, restrict access during recovery and revert the API and UI together while retaining the stricter database predicate. Old clients will time out five minutes from session creation or last accepted activity. For a separately approved schema reversal, invalidate all outstanding sessions first by advancing the global session cutoff, restore the exact `session_is_current` definition from `00900` with `create or replace`, then drop `public.circle_idle(timestamptz,integer)` and `circle_private.session_activity` in the same transaction. Record a compensating migration. Never replay all of `00900`, reset the database or remove existing revocation records. Verify stale-token denial before reopening. Full reversal removes inactivity protection.

### Verification

[Final implementation run](https://github.com/Gerli128/Circle/actions/runs/53252964546) verified `83e724605015ce1047af0b28f93504c8d1480fe5` on the existing draft PR. TypeScript and Vite passed. Counts below cover the full run once. The local build, 30 unit tests and 28 standalone browser checks also passed.

| Suite | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Unit | 30 | 0 | 0 |
| Populated database upgrade | 1 | 0 | 0 |
| Stack integration | 8 | 0 | 0 |
| Chromium | 37 | 0 | 0 |
| **Total** | **76** | **0** | **0** |

In the running application Chromium first observed sign-in **300.324 seconds** after the login request began. This wall-clock measurement includes request, rendering and observation overhead. The test saw automatic refresh, checked the refreshed token still had time remaining, received HTTP 403 from the snapshot RPC, reloaded and signed in again. The separate controlled-clock test checked visibility at 299,999 ms and logout at 300,000 ms.

Earlier successful runs covered the [database change](https://github.com/Gerli128/Circle/actions/runs/53252198962), [initial real-duration check](https://github.com/Gerli128/Circle/actions/runs/53252367854) and [refreshed-token and browser lifecycle checks](https://github.com/Gerli128/Circle/actions/runs/53252753851).

### Acceptance checklist

| Requirement | Evidence |
| --- | --- |
| 300 seconds and no passive renewal | Clock-controlled Chromium checks 299,999 ms and 300,000 ms. The wall-clock test keeps polling, moves the mouse and observes automatic token rotation. |
| Sustained input, last-second interaction, late input | Chromium exercises clicks, keyboard and wheel over 12 simulated minutes, shared activity at 299 seconds, and a first click after a clock jump. Unit checks include touch, repeat and untrusted events. |
| Hidden, minimized, suspended, asleep | Hidden-state and freeze/resume simulation with a six-minute jump. Physical sleep and OS minimization remain untested. |
| Refresh, close/reopen, navigation | Chromium reloads, opens another page, closes the first, and goes back and forward after expiry. The stack rejects refresh on an aged session. |
| Shared tabs and independent devices | Two tabs share input and sign-out. Separate Auth sessions for one user and separate administrator, editor and viewer contexts demonstrate isolation. Devices are represented by independent clients. |
| Direct denial and ordering | Stack tests cover a stale version, throttling, expired reports, snapshot, save, revision RLS, private photo reads, session refresh and token reuse. |
| Existing authentication | Daily username and both passwords, fresh authentication after expiry, Shanghai cutoff, revocation, removal and reactivation, legacy gate and upgrade checks. |
| Private state and drafts | Visible content disappears, photo URLs are revoked, the spreadsheet draft generates no write and the pending profile response cannot restore the UI. The daily test replays a captured revision after expiry. |
| Task 1 and other regressions | Independent sessions observe Realtime in both directions. A disjoint save retries once and a real conflict retains the losing draft while authorized. Role limits, contacts, search, comparison, notes, photos, table, graph, desktop and mobile checks remain in the suite. |
| Release safety | Existing draft PR #7, isolated stacks only. Migration, merge and release require approval. No permission changes are needed. |

## Task 3 · Spreadsheet and recoverable profiles

Continue from `70fa50a77d2fb1e21874f3618fcab83848758946` on `feature/circle-phase-4`. [Draft PR #7](https://github.com/Gerli128/Circle/pull/7) remains unmerged. All checks use fictional data. This task did not connect to hosted Supabase, change production, or deploy the application.

### Acceptance checklist

| Requirement | Implementation and evidence |
| --- | --- |
| Column order, visibility and widths | Both modes use the same header and column list. Nicknames follows Chinese name by default. Drag headers or use the move buttons, visibility checkboxes and width inputs (96–480 px) under Columns. Reset restores defaults. The Chromium test reloads the mobile layout, uses move buttons and then drags a heading on desktop. |
| Protected fields and permissions | Name stays visible. The profile UUID is internal. Hiding Student ID preserves its value. Phone stays administrator-only in the snapshot, editor and grid. Stored preferences are intersected with the current role’s keys. They contain no display labels, personal values or drafts. |
| Shared fields | Administrators define, rename or remove up to 64 columns. Values are shared with every authorized reader. Editors and administrators can edit them through the table and profile form. A confirmation warns that field deletion removes all values permanently, including in Trash. |
| Validation and identity | UUID keys survive renames. Text is one line up to 500 characters. Numbers allow an optional minus sign, 12 whole digits and up to six fractional digits. Dates use YYYY-MM-DD. Empty custom values are omitted. UI and RPC validate input. Invalid names, role violations and wrong types are exercised in the stack suite. |
| Selection, editing and focus | In Edit table, arrows navigate selected cells, F2 or double-click starts editing, typing replaces the value and Escape restores the current edit. Text editing retains caret navigation. Enter moves vertically and Tab moves between editable fields. Shift reverses both. Blue marks selection, green editing, amber pending and red rejected. The sync line reports success or rejection. |
| Clipboard and batches | Copy a cell or paste plain text and quoted TSV. Blocks can cross pages and append rows. Invalid rectangles and pastes through calculated Age are rejected. Select rows across pages or all matching rows, then fill one chosen column. Blank fill clears values. |
| Saves and recovery | Keyboard navigation saves ordinary cell edits. A row addition, rectangular paste or fill stages a batch for explicit review and one save. Mouse edits can be staged together. Filtering uses saved values. Hidden edits stay in the draft. Diffing by ID avoids writes on unchanged navigation. A conflict preserves the draft. Copy it, cancel, reopen and reapply against current data. |
| Add, delete and restore | New rows receive fresh UUIDs. Blank additions are ignored. Student IDs remain optional and globally unique, including in Trash. Administrators can confirm one or many selected profiles in viewing mode, or delete from the profile editor. Restore individual entries from Trash. No automatic purge. |
| Dependency recovery and ordinary views | Soft deletion filters the common snapshot used by search, comparison, cards, table, groups and network. RLS also hides profiles, notes, links, memberships and photo reads. Integration checks cover known-ID mutation attempts, contact and photo recovery, membership preservation during group edits, and audit visibility. |
| Sorting | Shared pure module and ID-based tests cover most-recent-first criteria, duplicate promotion, direction, removal, numeric and natural ordering, birthdays, incomplete dates and ties. The table shows priority and direction. Each sort chip removes one criterion. Clear sorting returns the table to its default name order. |
| Phase 4.1 and Realtime | Existing save path and one guarded retry remain in use. Two-session tests exercise real revision delivery, disjoint retries and rejected overlaps. Schema changes, notes, deletes and restores do not qualify for automatic retry. |
| Phase 4.2 and access | The session predicate, login modes, role model and five-minute limit remain in force. No autosave timer or persistent draft queue. Expiry discards drafts. An already authorized request can commit, but a late response cannot reopen the directory. Browser tests cover expired keyboard saves, delayed snapshots and passive polling. |
| Compatibility and mobile | Existing commands, graph, notes, private contacts, photos, comparisons and daily login stay covered by the regression suite. Touch users can scroll the grid, tap inputs, select rows, explicitly save and arrange columns without dragging. |

**Limits.** Layout storage is per user and browser origin. Clearing browser storage resets it and it does not sync across devices. Sort priority and selection last only in memory. Widths use numeric controls. Clipboard copy is single-cell, bulk editing uses paste or row fill. The grid renders 50 rows per page. The server accepts at most 1,000 changes per kind and 2 MB per transaction. Verification covers Chromium desktop and simulated mobile viewports. Physical devices and other browser engines remain untested.

### Interfaces for Phase 4.4

- [sheet.mjs](../web/src/sheet.mjs) exports `promoteSort(stack, key, direction)`, `removeSort(stack, key)` and `sortProfiles(rows, stack, kinds, today)`. A stack is a primary-first array of `{key, direction}` with `asc` or `desc`. Use the role-visible internal field key or a custom UUID. Map custom UUIDs to their types in `kinds`. Apply the authorized filter before sorting. No parser changes were made.
- For Country then Age then descending School year, the keys are `year desc, age asc, country asc`. Each promotion replaces the old entry for that key. The comparator uses natural English text and numeric segments for classes and school years, fixed-scale decimal comparison for custom numbers, canonical dates or MM-DD birthdays, and completed years on the Shanghai calendar day for Age. Missing values come last in either direction. Missing or future birth dates yield unknown age. Ascending stable UUID breaks remaining ties. The sort returns a copy.
- `profileDisposition(ids, restore = false)` returns a deduplicated `{people: [{id, operation}]}` change set with `delete` or `restore`. Resolve stable IDs, display the affected count, confirm destructive intent and submit through the normal `circle_apply(expected_revision, changes)` transaction. The RPC rechecks the member and administrator role under the revision lock. Never issue direct table deletes. The `trash` array in `circle_snapshot()` supplies administrators with ID, display name, student ID and deletion timestamp.
- Membership updates preserve archived people. Group deletion is blocked while it would erase a hidden membership. Restore those profiles first. The existing audit triggers record profile updates to `deleted_at` and custom values as changed column names. They do not store value history. A shared-field deletion cannot be undone through profile restore.

### Release and rollback after approval

1. Treat `circle-preview` as production. Confirm the target and migration ledger. Take and verify an encrypted pre-change backup using the tools matching that schema. Rehearse on disposable databases first. If Task 2 has not shipped, follow its release instructions above.
2. Apply [20261120001100_circle_sheet.sql](../supabase/migrations/20261120001100_circle_sheet.sql) after `01000` in a maintenance window. The migration adds nullable `deleted_at`, a default-empty JSONB `custom` map and private field definitions. It replaces the snapshot and write RPCs in place and narrows authenticated read policies. No new client write privileges or auth configuration are required.
3. Release the matching web, API and backup tooling. Require a reload. Old clients omit custom values and the RPC preserves them. Old clients cannot restore trash. The updated backup format (v3) includes field definitions, archived rows and their photos. Keep v3 tooling while this schema exists. Verify a restore on an empty, separate migrated stack. Check daily login, inactivity, role visibility, Realtime, duplicate IDs, layout persistence and restore with authorized test data.
4. Prefer a forward fix. For a UI rollback, return to the Task 2 bundle, retain `01100` and the new backup tooling, and suspend destructive actions. Do not restore the old hard-delete RPC or read policies over archived rows. A separately approved full reversal requires restricted access, verified exports of fields, values and trash, an explicit decision on every archived profile, and a rehearsed compensating migration. Keep the Task 2 inactivity predicate and revocation state. Never reset a populated project or blindly replay old migrations.

### Verification checkpoints


| Checkpoint | Evidence |
| --- | --- |
| Database and backup · `79d75fa14bbd938bb5554958c370d96272b609de` | [Isolated CI](https://github.com/Gerli128/Circle/actions/runs/53280910791) passed 30 unit, 1 upgrade, 8 stack and 37 Chromium tests with zero failures or skips. The real idle test measured 300.336 seconds from login request to sign-in screen. Both disposable stacks applied the new migration. |
| Shared grid · `532901278d1e3c338e2ab61451885baa72d63709` | [Grid and application tests](https://github.com/Gerli128/Circle/actions/runs/53281436399) include layout reload, keyboard selection, sorted edits, custom fields and the trash round trip. |
| Code · `1a4cf7783ddc89f7576235dae318c4480e227309` | [Full workflow](https://github.com/Gerli128/Circle/actions/runs/53281833659) adds populated upgrade dependencies, row creation and delayed keyboard saves. Local build, 34 unit and 32 standalone Chromium tests passed with zero failures or skips. A build with fictional loopback settings also passed with Vite size warnings for the main and scene bundles (both over 500 kB minified). |

The [PR checks](https://github.com/Gerli128/Circle/pull/7/checks) track the latest head including documentation. The PR description records the final commit and full run counts. The isolated workflow runs the existing 00600 upgrade through 01000 and 01100, exercises two independent Supabase stacks and includes the five-minute wall-clock test. Local browser and Actions counts overlap.

## Task 4 · Chat commands, filtering and sorting

Continues `35ed8c1cb2458ab85f24db4f16ad444867578dd9` on `feature/circle-phase-4`. [Command grammar, permissions, defaults and limits](phase-4-chat.md) · [Draft PR #7 and latest verification](https://github.com/Gerli128/Circle/pull/7) · [Branch checks](https://github.com/Gerli128/Circle/pull/7/checks)

| Checkpoint | Commit and verification |
| --- | --- |
| Nested Boolean expressions and shared profile ordering | `afd656d0b9c79574633002f2ccfc6c11d90d7fe6` · 38 local unit checks · [Actions](https://github.com/Gerli128/Circle/actions/runs/53284489521) |
| Cards integration, administrator previews, Help and stack assertions | `67c4929947272b533af56060c10544e31c9ea39f` · build, 38 local unit and 35 standalone Chromium checks · [Actions](https://github.com/Gerli128/Circle/actions/runs/53284699912) |
| Field scoping, strict bulk previews and network recovery assertions | `cde64e4197a8292a3d2f1ddb96b131490aa781f6` · loopback-configured build, 40 local unit and 35 standalone Chromium checks passed. Vite reports the existing bundle-size warnings for the scene and main bundles. |

The complete workflow runs 40 unit tests, one populated database upgrade, eight stack integration tests and 46 Chromium tests. The 35 local browser checks overlap with the full run. The PR description records the documentation head and the workflow result for that revision. The workflow uses two disposable loopback Supabase stacks and fictional accounts.

### Acceptance checklist

| Requirement | Implementation and evidence |
| --- | --- |
| Deterministic interpretation | Cards distinguishes commands, existing specialist questions and ordinary filters. Search builds field predicates and a Boolean tree, extracts an independent primary-first sort stack and renders the applied interpretation. No remote language service. |
| Boolean logic | Parentheses, NOT, explicit and implicit AND, OR, country lists with shared entry years and ordinary class precedence are exercised by ID. Two former rejection assertions now check the newly supported valid expressions. Invalid operator and quote tests remain. |
| Directory semantics | Existing snapshot keys distinguish class_name, school_year, academic_track and major. Tests cover Chinese and English names, ME versus me, country and gender aliases, room and birthday data, age and shared fields. |
| Ordering | The sheet comparator runs on matching rows. Tests check flexible placement, punctuation, priorities, numeric shared fields, missing dates, stable ties and alphanumeric classes. The legacy room number request projects numeric room values into the shared comparator. |
| Existing commands and Help | Add, update, notes, comparisons and relationship operations retain their form and transaction paths. Cards adds explicit view, search and edit forms. Help includes the grammar and collapses specialist queries. |
| Delete and restore | Administrator authorization precedes target lookup. Exact names, student IDs, UUIDs and explicit deletion filters produce a review list. Multiple targets need a second confirmation. Both actions pass profileDisposition through the existing circle_apply transaction. |
| Errors and access | Malformed filters, conflicts, unknown terms, unsupported fields, invalid sorting, ambiguous targets, permission denial and empty matches have separate feedback. Existing session-expiry and revision-conflict handling remains active. Phone requires administrator access. |
| Mutation tests | Chromium covers cancellation, viewer denial, stale rejection, multi-row confirmation and the real chat Trash round trip in Cards and Network. Stack assertions cover inactive sessions, stale revisions, role checks, hidden dependencies and recovery. |
| Regression coverage | The same workflow retains disjoint profile retries, overlapping conflicts, Realtime, five-minute inactivity, cross-tab sign-out, spreadsheet editing, custom fields, Trash and mobile layout tests. Chat browser fixtures use 390 and 1280 pixel widths. |
| Scope and release | No Phase 4.4 migration, schema, RLS, account, deployment or environment change. No production access, merge or deployment. Phase 4.2 and 4.3 migration prerequisites still apply. The network design is unchanged. |

For a separately approved rollback of Phase 4.4 alone, return to the preceding Phase 4.3 application bundle with its matching API and database. Restoring profiles remains available through Table → Trash.

## Task 5 · Recorded relationship network and release audit

**Production release blocked.** The [release and recovery runbook](phase-4-release.md) requires a verified independent encrypted backup, isolated restore, live schema comparison and explicit approval. Production was excluded from development. [Command examples](phase-4-chat.md#recorded-connections) · [Migration](../supabase/migrations/20261120001200_circle_relationships.sql) · [Draft PR and latest checks](https://github.com/Gerli128/Circle/pull/7/checks)

| Checkpoint | Evidence |
| --- | --- |
| Starting point | `7bfe88d89ab6c68d74924bb4519be679b2dc1b1f` · [previous CI](https://github.com/Gerli128/Circle/actions/runs/53285167308) |
| Database and v4 backup | `08fbfa9298f7c24b339284f9da0b99fcdc706059` · local SQL fixture and 40 unit checks. Included in the next push. |
| Graph, editor, chat and Help | `9652a1bc5abf1113d5772d871d042f15633a531f` · [workflow](https://github.com/Gerli128/Circle/actions/runs/53305623075) |
| Upgrade, concurrency, backup and browser regressions | `0372d5a8703005302c1e6f2cc0a7ca75894145f8` · [expanded workflow](https://github.com/Gerli128/Circle/actions/runs/53305800583) |

### Data semantics and migration

One stable relationship UUID identifies the sorted pair of distinct profile UUIDs. The existing check and unique constraint enforce ordering and uniqueness. Reversing the input order leaves the pair unchanged. Editing cannot move a connection to different people. A single notes field applies to the whole pair. The author identifies who entered it. No directional endpoint role exists in the current schema. Any directional observations remain in descriptions, free tags or archived source data.

01200 adds a validated array of distinct labels. The conversion reads the original tags in order and then the old enum, ignoring case and surrounding spaces. The first occurrence wins. Friend/Friends, Acquaintance/Acquaintances and Roommate/Roommates map to their singular forms. Dating maps to Partner. Partner, Ex-partner, Family and Conflict retain their meaning. Scores alone never imply a label. Conflict can represent tension, rivalry or hostility. Use optional notes for detail.

Unmatched tags, the old enum and score stay in their original columns, visible as legacy context. The migration preserves notes, authors, creation times and soft-deleted dependencies. Audit and timestamp triggers run on the backfill. A pair with no recognized label appears as Unclassified in Full network with filters reset. Review it manually before saving a classification. This display state is unavailable as a new label. The private 00400 archive and raw SQLite sources retain earlier consolidated or profile-derived rows. No historical archive is automatically replayed. The SQLite importer keeps the prior exclusion of Roommates and Classmates from active import candidates. Review those source records separately. No production records were inspected.

### Acceptance checklist

| Requirement | Implementation and verification |
| --- | --- |
| Authentication and revocation | Daily and individual credentials, failed login, refresh rotation, Shanghai deadline, stale JWT denial, independent devices, role and roster changes use the existing server predicates. Stack tests exercise direct database, API and Storage access. |
| Five-minute boundary | Activity remains per session. Browser tests cover trusted input, passive polling, multiple tabs, hidden and frozen documents, delayed responses, expired keyboard drafts and the five-minute wall-clock case in CI. |
| Profiles and concurrent writes | Create, edit, notes, private phones, photos, groups, compare, search, Realtime, disjoint retries and true conflicts remain covered. Relationship mutations retain the global revision lock. Simultaneous edits have one winner. A stale relationship draft remains visible for review and requires reopening against the latest snapshot. |
| Table and Trash | Layout and order persistence, keyboard movement, clipboard, batch validation, bulk fill, sorting, custom values, UUID targeting, role restrictions and related-record recovery remain covered. Both endpoints must be active for an edge to appear. |
| Chat | Tests cover AND/OR/NOT, parentheses, cohort precedence, nationality and major aliases, ME versus me, shared sort rules, explanations, errors, ambiguity, confirmations and administrator delete/restore. Explicit updates add or remove labels and edit notes. Ordinary searches cannot write. |
| Pair editing | All seven labels, duplicate rejection, reversed endpoints, individual removal, optional notes, confirmed whole-pair deletion and stale revisions have checks. Editors can edit connections. Only administrators and editing authors can remove an entire pair. Viewers can inspect. |
| Graph | One edge per recorded pair. Type filters use OR within the selected view. Full network includes isolates. Find a person and People search the directory independently of visible links. The shared Inspect visible connections list selects pairs in either mode. Line weight is uniform. Colors indicate the first label or a group crossing. Counts carry no strength meaning. |
| Search and groups | Only explicit Friend labels feed friendship suggestions. Shared attributes never add graph edges. Room and class lookups remain profile comparisons. Legacy scores support historical close/casual queries only. |
| Browser | Chromium covers desktop, narrow and touch viewports, 2D, WebGL2, navigation, graph updates, zoom, pan, selection, fallback and disposal. Firefox covers standalone authentication, Cards, Table, 2D and fallback. |
| Migration and recovery | Populated 00600 upgrade through 01200, mixed tags, enum-only and unknown high-score records, archived profiles, SQLite originals, v4 encrypted restore and photo verification use disposable fixtures. Historical v2/v3 archive conversion needs a separate real-version rehearsal. |
| Hosted Preview | Blocked. GitHub reported automatic Vercel builds on the feature branch. Protection and database scopes were unavailable for verification. No hosted Preview was opened or tested. A feature-branch-only rule requests suppression of subsequent automatic builds. |
| Release | Blocked. No live ledger verification, production backup, restore rehearsal, account or environment change, production migration, merge or production deployment was performed. |

### Verification record

Browser and branch safeguards checkpoint `63bec45395ee7fa6bf314a30e8bf5c8092cd58b0`. The [documentation workflow](https://github.com/Gerli128/Circle/actions/runs/53306352485) covers `8a01694665aabdd94cc1e0db0b755f22b5f12a1f`. The [draft PR](https://github.com/Gerli128/Circle/pull/7) records the final documentation SHA, Actions link and complete stack totals. Standalone tests overlap the workflow and should be counted separately.

| Local suite | Passed | Failed | Excluded |
| --- | ---: | ---: | ---: |
| TypeScript and Vite with fictional loopback settings | 1 | 0 | 0 |
| Unit | 41 | 0 | 0 |
| Chromium standalone | 37 | 0 | 0 |
| Firefox standalone | 35 | 0 | 2 |

The configured build warns about main and scene bundles above 500 kB. The first Chromium run loaded an old stale-write fixture. The updated fixture checks revision and labels and the rerun passed. Firefox creates its own synthetic clipboard data object. Two initial paste checks failed before switching the tests to populate the event's own transfer object. The same assertions passed in both engines. Firefox lacked WebGL2, so the two WebGL interaction checks ran in Chromium only. Stack-backed browser tests run in Chromium in Actions. No WebKit or physical device run.
