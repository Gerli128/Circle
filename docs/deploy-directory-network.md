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

   If migration `00600` is already applied, expect [00700](../supabase/migrations/20261120000700_circle_dynamic_daily_login_accounts.sql) and [00800](../supabase/migrations/20261120000800_circle_daily_login_roster.sql). If `00700` is already applied, only `00800` is pending. A Phase 3 project also needs migrations `00400` through `00600`. Investigate any unexpected history before proceeding.
3. Run the checks below in the target project's SQL Editor. Record the existing `li-jc26` UUID privately and check it again after applying the migration. For an existing daily-login deployment, use a maintenance window with daily login disabled at both layers while swapping the database and Vercel versions. The migration replaces the three-argument session-grant RPC with a four-argument RPC.
4. After reviewing the dry run, run `supabase db push --linked` to execute the pending migration SQL and record its version. Deploy the matching Vercel build with `VITE_CIRCLE_DAILY_LOGIN=false`. For upgrades from Phase 3, pause directory edits during the database and application switch because the relationship model changes.

### SQL to verify the deployed database

Run these as a Supabase database administrator. On a project that predates migration `00500`, run the first block after the initial migrations create the daily-login tables.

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

After migration `00700`, verify the service-only RPC permissions. Expect `service_can_check` and `service_can_grant` to be true, both `member_can_*` values to be false, and `old_grant` to be null.

```sql
select
  has_function_privilege('service_role', 'public.circle_check_daily_login(text,text)', 'EXECUTE') as service_can_check,
  has_function_privilege('service_role', 'public.circle_grant_daily_session(uuid,uuid,date,text)', 'EXECUTE') as service_can_grant,
  has_function_privilege('authenticated', 'public.circle_check_daily_login(text,text)', 'EXECUTE') as member_can_check,
  has_function_privilege('authenticated', 'public.circle_grant_daily_session(uuid,uuid,date,text)', 'EXECUTE') as member_can_grant,
  to_regprocedure('public.circle_grant_daily_session(uuid,uuid,date)') as old_grant;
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

**Remove a mapping.** This immediately ends new daily sign-ins and existing Circle daily session grants for that user.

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

## Explicit username sign-in cutover

1. Use the approved private eight-character verifier from the private handoff. If it is already installed, the migration preserves it. If a fresh Preview or recovery project has the default rejecting verifier, install the approved SQL through a trusted terminal. Get the project host, port and user from Supabase's **Connect** panel.

   ```sh
   psql -X -W -v ON_ERROR_STOP=1 \
     "host=DB_HOST port=DB_PORT dbname=postgres user=DB_USER sslmode=require" \
     -f /private/path/circle-private-daily-verifier.sql
   ```

   Keep the private SQL out of Git, Vercel environment variables, public CI and browser bundles. The automated fixture tests the verifier interface with a fictional password. Verify the installed formula privately using approved correct and incorrect examples for the current Shanghai date.
2. Verify that the roster contains the intended active, confirmed users and that a Circle administrator can sign in. Test with a third fictional account in Preview and verify the first two users still sign in. Keep Preview data and credentials isolated from production.
3. After approval for the target environment, set `VITE_CIRCLE_DAILY_LOGIN=true` and redeploy the matching build. During the cutover, run the following **only** after the verifier, roster, and matching deployment are ready:

   ```sql
   update circle_private.daily_login_settings
   set enabled = true
   where singleton
   returning enabled;
   ```

4. Verify correct and incorrect logins, an active member without a mapping, administrator changes to a fictional mapping, Shanghai expiry, and a removed user's new login and old session. Confirm a direct Supabase email session cannot read the directory while the daily gate is enabled.

## Roll back to legacy email login

During a maintenance window, set `VITE_CIRCLE_DAILY_LOGIN=false` and redeploy the legacy email flow. Disable the database gate in the same window:

```sql
begin;

insert into circle_private.revoked_sessions (session_id)
select session_id from circle_private.daily_login_sessions
on conflict do nothing;

update circle_private.daily_login_settings
set enabled = false
where singleton
returning enabled;

commit;
```

The revocation step keeps tracked daily sessions from inheriting directory access under the legacy gate after rollback. Review active Auth sessions separately if incident response requires revoking sessions whose daily grants were already removed. Verify email sign-in and the existing optional legacy gate. Rollback leaves roster mappings and migration history in place. The prior application can also serve email login with the flag explicitly off. Keep a schema rollback, if ever needed, in a separate forward migration reviewed together with its matching server version and tested against a backup copy.

## Security and session behavior

- The server verifies the normalized username and the existing daily password against the private roster and verifier. The service-only grant rechecks that the same username still maps to the same confirmed, active user and matches a genuine Supabase session. The existing validation, unique constraints, role assignments and directory RLS stay in force.
- The Vercel server exchanges a Supabase-generated one-time token for an Auth session. Circle directory access and refresh through Circle end at midnight in Shanghai. Supabase's JWT and refresh-token lifetimes are managed separately. The browser receives an in-memory access token and a rotated HttpOnly refresh cookie. The verifier, one-time login token and service credentials stay on the server.
- Mapping removal deletes the user's Circle daily grants and rate-limit state through existing foreign keys. The Supabase Auth identity and session records survive. Re-adding a mapping requires a new daily sign-in for Circle access. Deactivating membership blocks new daily logins and current Circle access immediately. Reactivating it can restore access on an unexpired grant if the mapping stayed in place. A rename keeps existing grants and rate-limit state and requires the new username for the next sign-in.
- The original shared eight-character password and its Shanghai calendar dependency apply to every authorized username. A person who learns the password can try it with any known authorized username that day, including an administrator's. A person who learns the formula can compute future values. Keep the roster limited to approved users and retain Vercel Deployment Protection.
- Five failed checks consume an account's 15-minute window. A successful session grant clears the window. Failed, unknown and throttled username submissions receive the same credential error. A known username can be deliberately locked out. Supabase's separate Auth service rate limits still apply and can throttle bursts from shared Vercel egress as usage grows.

## Recovery

The updated backup includes nicknames, manual groups, membership, the relationship archive and username mappings. Install the private verifier SQL separately on the recovery project. If the recovered database had daily sign-in enabled, it rejects sign-in until the verifier is restored.

For an archive predating the directory and network update, restore it with the matching Phase 3 checkout in a separate project, verify the restore and apply the remaining migrations there. [Phase 3 recovery guide](recovery.md)
