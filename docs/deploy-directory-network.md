# Deploy Circle’s directory and username sign-in

Use a protected Vercel Preview with a dedicated, disposable Supabase project and fictional users. Keep `VITE_CIRCLE_DAILY_LOGIN=false` and the Supabase daily login setting disabled until the target environment is ready for an explicitly approved cutover.

## Apply the forward migration

1. Verify the target project and take a private backup using the tooling for the deployed release. Keep its checksum and the approved private verifier securely available for recovery.
2. From the checkout containing the changes, inspect the migration history and dry run:

   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase migration list --linked
   supabase db push --linked --dry-run
   ```

   If migration `00600` is already applied, expect [00700](../supabase/migrations/20261120000700_circle_dynamic_daily_login_accounts.sql), [00800](../supabase/migrations/20261120000800_circle_daily_login_roster.sql), and [00900](../supabase/migrations/20261120000900_circle_session_revocation.sql). If `00800` is already applied, only `00900` is pending. A Phase 3 project also needs migrations `00400` through `00600`. Investigate any unexpected history before proceeding.
3. Run the checks below in the target project's SQL Editor. Record the existing `li-jc26` UUID privately and check it again after applying the migration. Use a maintenance window for the database and app switch. Restrict traffic until the matching app is live. If the previous release has daily login enabled, keep the legacy directory closed to traffic until `00900` establishes its session cutoff. The migration retires the old session-grant RPC and makes every existing Circle session require a fresh sign-in, including legacy email sessions.
4. After reviewing the dry run, run `supabase db push --linked` to execute the pending migration SQL and record its version. Deploy the matching Vercel build with `VITE_CIRCLE_DAILY_LOGIN=false`. For upgrades from Phase 3, pause directory edits during the database and application switch because the relationship model changes.

### SQL to verify the deployed database

Run these as a Supabase database administrator. On a project that predates migration `00500`, run the inventory queries after the daily-login tables exist. Query `sessions_valid_after` only after migration `00900`.

```sql
select username, user_id
from circle_private.daily_login_accounts
where username = 'li-jc26';

select a.username, a.user_id, m.role, m.status,
       u.email is not null and u.email_confirmed_at is not null as confirmed
from circle_private.daily_login_accounts a
join public.circle_members m on m.user_id = a.user_id
join auth.users u on u.id = a.user_id
order by a.username;

select enabled
from circle_private.daily_login_settings
where singleton;
```

After migration `00900`, verify the service-only RPC permissions. Expect `service_can_check` and `service_can_grant` to be true, both `member_can_*` values to be false, and both old grant signatures to be absent.

```sql
select
  has_function_privilege('service_role', 'public.circle_check_daily_login(text,text)', 'EXECUTE') as service_can_check,
  has_function_privilege('service_role', 'public.circle_grant_daily_session(uuid,uuid,text,timestamptz)', 'EXECUTE') as service_can_grant,
  has_function_privilege('authenticated', 'public.circle_check_daily_login(text,text)', 'EXECUTE') as member_can_check,
  has_function_privilege('authenticated', 'public.circle_grant_daily_session(uuid,uuid,text,timestamptz)', 'EXECUTE') as member_can_grant,
  to_regprocedure('public.circle_grant_daily_session(uuid,uuid,date)') as old_grant,
  to_regprocedure('public.circle_grant_daily_session(uuid,uuid,date,text)') as old_username_grant;

select enabled, sessions_valid_after from circle_private.daily_login_settings where singleton;
```

Confirm that existing mappings and roles match the pre-deploy inventory. Keep the email provider, refresh rotation, existing five-minute JWT expiry and private photo bucket. Keep public registration and anonymous and phone sign-in disabled. For a Phase 3 upgrade, also spot-check a profile, its notes, photos and the Network.

## Manage the authorized username roster

Open **Accounts** in Circle as an administrator with an unlocked session. Assign Circle membership with **Save account**, then use **Daily Login Accounts** to add, rename, or remove a username. The roster shows all Circle members, including disabled members and members with unconfirmed emails. You can remove an existing mapping for an ineligible member. Each username starts with a lowercase letter or digit and contains 3–32 lowercase letters, digits, dots, underscores or hyphens. Each user UUID can have one mapping. Circle membership and daily-login authorization are separate approvals.

Circle reads the roster through the administrator-only `circle_daily_login_roster()` RPC. An active Circle administrator with an unlocked session can call `circle_manage_daily_login_account(target_user, new_username)` with their own authenticated client. Pass the target UUID and the desired name to add or rename a mapping. Pass an explicit SQL/JSON null for `new_username` to remove the mapping. The RPC checks the administrator's current Circle role and requires a confirmed, active target for adds and renames. If daily login is enabled, the administrator needs their own working username mapping or must use a database administrator for recovery.

For bootstrap or database recovery, find the target user's UUID in **Supabase → Authentication → Users** and use the following SQL in the SQL Editor. Run only the operation you intend, replace the sample username and UUID, and confirm the returned row. Keep existing mappings, including `li-jc26`, and skip the add for any user already mapped.

**Add an eligible account.** A zero-row result means the user has no confirmed email or active membership. A duplicate username or UUID raises a uniqueness error.

```sql
insert into circle_private.daily_login_accounts (username, user_id)
select 'sample-username', m.user_id
from public.circle_members m
join auth.users u on u.id = m.user_id
where m.user_id = '00000000-0000-0000-0000-000000000001'::uuid
  and m.status = 'active'
  and u.email is not null
  and u.email_confirmed_at is not null
returning username, user_id;
```

**Rename a mapping.** Check the existing name and UUID before editing. Existing Circle session grants and the rate-limit window follow the UUID.

```sql
update circle_private.daily_login_accounts a
set username = 'sample-new-username'
from public.circle_members m, auth.users u
where a.username = 'sample-username'
  and a.user_id = '00000000-0000-0000-0000-000000000001'::uuid
  and m.user_id = a.user_id and m.status = 'active'
  and u.id = a.user_id and u.email is not null and u.email_confirmed_at is not null
returning a.username, a.user_id;
```

**Remove a mapping.** This immediately ends new daily sign-ins and revokes all existing Circle sessions for that user. An active member can use a fresh personal sign-in if the environment later returns to legacy email mode.

```sql
delete from circle_private.daily_login_accounts
where username = 'sample-username'
  and user_id = '00000000-0000-0000-0000-000000000001'::uuid
returning username, user_id;
```

## Configure Vercel Preview

Scope these variables to the intended Vercel environment or Preview branch. Use the protected Preview's exact, stable HTTPS origin and its dedicated Supabase project.

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Preview Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key for that project |
| `CIRCLE_SUPABASE_ADMIN_KEY` | Same project's server-only secret or service-role key |
| `CIRCLE_ORIGIN` | Exact HTTPS origin with no trailing slash |
| `VITE_CIRCLE_DAILY_LOGIN` | `false` during deployment and legacy login testing |

Keep Node 24, `npm run build`, output directory `dist`, and Vercel Deployment Protection. If using a custom Supabase domain, update the CSP's HTTPS and WebSocket entries in [vercel.json](../vercel.json). With both daily-login flags off, test legacy email login and the directory with fictional accounts before a Preview-only username activation. Confirm that the production environment variables and project remain untouched.

## Username sign-in and account recovery

1. The member enters their approved Circle username, personal Supabase Auth password, and the existing shared Shanghai-date password.
2. The server checks the shared password through the private verifier and resolves the normalized username to a confirmed, active account. A failed check or personal sign-in consumes an attempt in the existing per-account window.
3. The server uses Supabase Auth’s password sign-in API with the account’s registered email address. It checks that the resulting session belongs to the mapped UUID. The database rechecks the mapping, account status, session cutoff, and Shanghai date before granting Circle access. A successful grant clears the attempt window and ends at the next Shanghai midnight.
4. For a forgotten or missing personal password, verify the member’s identity and send a Supabase Auth password-recovery email to the account’s registered, verified address. Use the project’s approved recovery client and allowlist its exact redirect. The member follows the recovery link, sets their own password through Supabase Auth, signs out of the recovery session, and returns to Circle to sign in with both passwords. Rehearse this flow before cutover. If the member has lost access to that inbox, follow the administrator’s identity-verification process before changing Auth access. Keep the existing Auth UUID so the membership and username stay attached. Keep public registration disabled and credentials out of support tickets, email, application logs, and request-body captures.

Personal passwords reuse Circle’s existing Supabase Auth setup and recovery path. Passkeys would require enrollment and recovery changes. Verified email OTP would require delivery, challenge, and expiry handling. The app uses the password flow for username sign-in.

## Explicit username sign-in cutover

1. Use the approved private eight-character verifier from the private handoff. If it is already installed, the migration preserves it. If a fresh Preview or recovery project has the default rejecting verifier, install the approved SQL through a trusted terminal. Get the project host, port and user from Supabase's **Connect** panel.

   ```sh
   psql -X -W -v ON_ERROR_STOP=1 \
     "host=DB_HOST port=DB_PORT dbname=postgres user=DB_USER sslmode=verify-full sslrootcert=/private/path/approved-ca.pem" \
     -f /private/path/circle-private-daily-verifier.sql
   ```

   Keep the private SQL out of Git, Vercel environment variables, public CI and browser bundles. The automated fixture tests the verifier interface with a fictional password. Compare the installed function definition with the approved private version using a checksum computed inside a trusted database session before and after migration. Keep the definition and inputs private. Exercise approved correct and incorrect examples against an isolated, protected environment for the current Shanghai date.

   ```sql
   select encode(sha256(convert_to(pg_get_functiondef(
     'circle_private.verify_daily_password(text,date)'::regprocedure
   ), 'UTF8')), 'hex') as verifier_checksum;
   ```
2. Verify the roster and provision a personal credential for every intended user, including administrators. Rehearse with fictional accounts in protected Preview. Verify that a shared password alone, a different account’s personal password, and a direct legacy email session are denied when the daily gate is on. Test sign-in with more than two mappings, username changes, removal and re-addition, disabled and reactivated membership, refresh rejection, and Shanghai expiry. Keep Preview data and credentials isolated from production.
3. After approval for the target environment, set `VITE_CIRCLE_DAILY_LOGIN=true` and redeploy the matching build. During the cutover, run the following **only** after the verifier, roster, and matching deployment are ready:

   ```sql
   update circle_private.daily_login_settings
   set enabled = true
   where singleton
   returning enabled;
   ```

4. Confirm the deployed frontend and session endpoint agree on the login mode. During the Preview rehearsal, roll back after removing a fictional mapping. Verify that the old access token and refresh cookie are denied and that a fresh email/password sign-in succeeds for an active member.

## Roll back to legacy email login

In a maintenance window, keep traffic closed while setting `VITE_CIRCLE_DAILY_LOGIN=false` and deploying the matching legacy email UI. Run the database update as an administrator:

```sql
update circle_private.daily_login_settings
set enabled = false
where singleton and enabled
returning enabled, sessions_valid_after;
```

The mode update waits for any in-flight session grant and advances the database cutoff in the same transaction. Circle then rejects every prior Auth session, including sessions whose username or grant was deleted. A zero-row result means the mode is already off. Verify the current setting and cutoff before reopening traffic. Everyone signs in again with their personal Supabase credential and the optional legacy gate, if configured. Existing data, mapping records, and migration history are preserved. Use the app version that understands the new cutoff for rollback. Any schema rollback needs a separate forward migration and a backup-copy rehearsal.

## Security and session behavior

- The server verifies the shared password with the unchanged private verifier, then authenticates the mapped user through Supabase’s personal-password API. A service-only RPC rechecks the mapping, verified identity, and cutoff before granting Circle access. The existing validation, unique constraints, role assignments and directory RLS stay in force.
- Supabase Auth issues the individual Auth session. Circle rejects old sessions at the database boundary even if their Supabase refresh token still exists. Circle directory access and refresh through Circle end at midnight in Shanghai. Supabase's JWT and refresh-token lifetimes are managed separately. The browser receives an in-memory access token and a rotated HttpOnly refresh cookie. The verifier and service credentials stay on the server.
- Mapping removal deletes the user’s daily grants and rate-limit state and records a durable cutoff for both modes. Disabling and re-enabling membership also advances the cutoff, so old sessions stay revoked. Supabase identities and directory data survive. The browser may keep already-loaded data until its next access check. A rename keeps the UUID, current grants, and rate-limit window.
- Treat the shared password as a group gate. Each person proves ownership of their own account separately. Keep the roster limited to approved users and retain Vercel Deployment Protection for Preview.
- Five failed checks consume an account's 15-minute window. A successful session grant clears the window. Failed, unknown and throttled username submissions receive the same credential error. A known username can be deliberately locked out. Supabase's separate Auth service rate limits still apply and can throttle bursts from shared Vercel egress as usage grows.

## Recovery

The updated backup includes nicknames, manual groups, membership, the relationship archive and username mappings. Install the private verifier SQL separately on the recovery project. The archive omits Auth sessions and per-member cutoffs because restored users always authenticate again. If the archive had daily sign-in enabled, keep recovery traffic closed until the approved verifier, session controls, and matching deployment are ready.

For an archive predating the directory and network update, restore it with the matching Phase 3 checkout in a separate project, verify the restore and apply the remaining migrations there. [Phase 3 recovery guide](recovery.md)
