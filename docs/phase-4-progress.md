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
