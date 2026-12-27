# Update the existing Circle deployment

Use the PR branch for a protected Vercel Preview and a disposable Supabase project with fictional data. The PR targets `phase-3-social-graph`. Review and merge it into the branch you intend to deploy before promoting it to production. The PR does not run a hosted migration.

## Supabase

1. Make a private backup with the currently deployed Phase 3 tooling. Keep the archive and checksum together. Note which Supabase project serves production.
2. From the checkout containing the PR, run:
   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase migration list --linked
   supabase db push --linked --dry-run
   ```
   Confirm you are looking at the intended project and that the dry run shows `20261120000400_circle_directory_network.sql` and `20261120000500_circle_daily_login.sql` after the three Phase 3 migrations. If the linked migration history differs, check the existing schema and migration history before proceeding.
3. When ready to apply the migrations, run `supabase db push --linked`. Apply them before deploying the new Vercel build. Restrict editing during the switch since the Phase 3 frontend expected the old per-type relationship model.
4. In Supabase Auth, keep public registration and anonymous and phone sign-in disabled. Keep the email provider, refresh rotation and the existing five-minute JWT expiration. Check that only the intended confirmed accounts are active in `public.circle_members`. Keep the existing access controls and private photo bucket.
5. Spot-check a profile and note, the number of people, and the Network. The social graph keeps one score per pair, taking the strongest recorded social observation and preferring a positive observation over a conflict entry. Tags are combined. The retained observation supplies the visible description. Original rows affected by consolidation, including their descriptions and historical roommate or classmate entries, are retained in the private `circle_private.relationship_archive`. The app derives roommates from room values and classmates from matching class and year values.

## Vercel

1. In the existing Vercel project, open **Settings → Environment Variables** and keep the following in each target environment. Use that environment's own Supabase project and exact application origin.

   | Variable | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | Supabase project URL |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Project publishable key |
   | `CIRCLE_SUPABASE_ADMIN_KEY` | Server-only Supabase secret or service-role key |
   | `CIRCLE_ORIGIN` | Exact HTTPS origin with no trailing slash |
   | `VITE_CIRCLE_DAILY_LOGIN` | `false` for the existing email flow |

2. Keep Node 24, build command `npm run build`, output directory `dist` and Vercel Deployment Protection. If Supabase uses a custom domain, update the existing CSP's HTTPS and WebSocket entries in `vercel.json`.
3. Deploy the commit to the intended Vercel environment. In a staging project, sign in from two separate browsers. Create a fictional profile, edit a nickname in Table, write a note, record a connection and create a manual group. Verify those changes appear in the second browser. Check that a stale editor draft shows a conflict and that sign-out returns to the login screen. Test the existing private photo path if configured.

## Enable username and daily password sign-in after approval

The migration ships with a closed verifier and the mode disabled. It needs the approved private rule. Keep the formula and any required credentials in deployment-controlled private configuration. The verifier accepts `password text` and `shanghai_day date`, and returns a boolean. The database computes the day before calling it.

Once a private verifier is approved, installed and tested in staging, associate each approved username with its existing Supabase user UUID. In the Supabase SQL Editor, substitute the two usernames and user UUIDs in this statement. Use lowercase usernames with 3–32 letters, digits, dots, underscores or hyphens and start each with a letter or digit.

```sql
insert into circle_private.daily_login_accounts (username, user_id)
values
  ('FIRST_USERNAME', 'FIRST_SUPABASE_USER_UUID'),
  ('SECOND_USERNAME', 'SECOND_SUPABASE_USER_UUID');
```

During the sign-in switch, set the Vercel variable `VITE_CIRCLE_DAILY_LOGIN=true` and redeploy with the server-only admin key configured. Then enable the database rule in the SQL Editor:

```sql
update circle_private.daily_login_settings
set enabled = true
where singleton;
```

Test both accounts, an incorrect password, public registration being closed, sign-out and a session expiring at Shanghai midnight. Verify a direct Supabase email sign-in cannot read the directory while daily login is enabled. To return to the existing sign-in flow, set the database flag and Vercel variable to `false` and redeploy. Keep any existing optional gate configured as before.

The Vercel session endpoint sends the supplied password to a service-only Supabase RPC. PostgreSQL checks the account, verifies the Shanghai-day password and limits each authorized account to five attempts per 15 minutes. After validation, the endpoint exchanges a server-generated one-time token with Supabase Auth and associates the genuine Auth session with the approved account until Shanghai midnight. Existing RLS policies check that grant. The browser keeps the access token in memory and receives a rotated refresh token in an HttpOnly cookie. A username identifies the account. Strength depends on the approved password rule and the secrecy and entropy of its inputs.

## Recovery

The updated backup includes nicknames, manual groups, membership, the relationship archive and username mappings. Private verifier configuration must be installed separately on the recovery project. If the recovered database had daily sign-in enabled, the shipped verifier rejects sign-in until the private configuration is restored.

For a legacy archive created before this update, restore the archive with the matching Phase 3 checkout into a separate project using the original migrations and recovery procedure. Once verified, apply the two new migrations there. Keep the original backup and follow the existing recovery drill. [Phase 3 recovery guide](recovery.md)
