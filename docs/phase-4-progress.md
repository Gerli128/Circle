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
