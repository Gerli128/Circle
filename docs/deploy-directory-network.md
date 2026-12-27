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
   Confirm the project reference and the pending migration list. From Phase 3, the pending public migrations are `20261120000400_circle_directory_network.sql`, `20261120000500_circle_daily_login.sql`, and `20261120000600_circle_daily_login_boundary.sql`. A project that already applied part of PR #4 lists only the remaining files. If the linked history differs, check the existing schema and migration history before proceeding.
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
   | `VITE_CIRCLE_DAILY_LOGIN` | `true` for daily username sign-in. Use `false` temporarily during staging or rollback. |

2. Keep Node 24, build command `npm run build`, output directory `dist` and Vercel Deployment Protection. If Supabase uses a custom domain, update the existing CSP's HTTPS and WebSocket entries in `vercel.json`.
3. Deploy the commit to the intended Vercel environment. In a staging project, sign in from two separate browsers. Create a fictional profile, edit a nickname in Table, write a note, record a connection and create a manual group. Verify those changes appear in the second browser. Check that a stale editor draft shows a conflict and that sign-out returns to the login screen. Test the existing private photo path if configured.

## Enable daily username sign-in

1. Apply the public migrations first. Obtain `circle-private-daily-verifier.sql` from the private handoff and store it outside the public checkout. Run the file once on the same Supabase project as a database administrator. In a trusted terminal, copy the host, port, database and user from the project's **Connect** panel and run:

   ```sh
   psql -X -W -v ON_ERROR_STOP=1 \
     "host=DB_HOST port=DB_PORT dbname=postgres user=DB_USER sslmode=require" \
     -f /private/path/circle-private-daily-verifier.sql
   ```

   Enter the database password at the prompt. The SQL replaces the existing private verifier. Keep this file out of Git, Vercel environment variables and public CI. Apply it separately from `supabase db push`.
2. In **Supabase → Authentication → Users**, copy the UUIDs for the two existing, confirmed accounts. Verify both users have active Circle membership and the intended roles. From the SQL Editor, list and confirm the existing mappings:

   ```sql
   select username, user_id from circle_private.daily_login_accounts order by username;
   ```

   For the initial setup, insert exactly two names. Each starts with a lowercase letter or digit and contains 3–32 lowercase letters, digits, dots, underscores or hyphens:

   ```sql
   insert into circle_private.daily_login_accounts (username, user_id)
   values
     ('first-username', 'FIRST_SUPABASE_USER_UUID'),
     ('second-username', 'SECOND_SUPABASE_USER_UUID');
   ```

   If both mappings already exist, check their UUIDs and keep those rows. The sign-in endpoint requires exactly two mappings and restricts access to their active, confirmed members.
3. In the same Vercel project and environment, set `VITE_CIRCLE_DAILY_LOGIN=true`. Confirm that `CIRCLE_ORIGIN` is the exact HTTPS origin, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` belong to the same project, and `CIRCLE_SUPABASE_ADMIN_KEY` is set as a server-side secret. Deploy the intended commit with these values. Supabase Auth holds its own JWT signing key.
4. During the cutover, enable the database gate after the verifier, mappings and build are in place:

   ```sql
   update circle_private.daily_login_settings
   set enabled = true
   where singleton
   returning enabled;
   ```

   Test both usernames and confirm that incorrect passwords and unmapped usernames are rejected. Check that direct Supabase email sign-in cannot read the directory and that an expired daily session must sign in again. With explicit approval to return to the legacy flow, set the database flag and the Vercel variable to `false`, then redeploy. Keep the previous optional gate's configuration available for that rollback.

### Session and security

The Vercel function sends the supplied credentials to a service-only Supabase RPC. PostgreSQL computes the current Shanghai date and limits each authorized account to five attempts per 15 minutes. Failed password checks and unknown usernames receive the same sign-in response. On success, the function exchanges a server-generated one-time token for a genuine Supabase Auth session. The database grants that session its existing role until midnight in Shanghai. The browser keeps the access token in memory, gets a rotated HttpOnly refresh cookie, and clears the directory at the daily deadline.

The daily password is computed from the calendar and is shared by both usernames. The username identifies the account. Anyone who learns the rule can calculate future passwords, and dates with the same day, month and weekday repeat the same value. Someone who sees past passwords may infer the rule. Rate limiting slows online guessing and can temporarily lock a known username. Protection relies on the project's existing Vercel access controls, limited account roster, and Supabase session and row-level permissions.

## Recovery

The updated backup includes nicknames, manual groups, membership, the relationship archive and username mappings. Install the private verifier SQL separately on the recovery project. If the recovered database had daily sign-in enabled, it rejects sign-in until the verifier is restored.

For a legacy archive created before this update, restore the archive with the matching Phase 3 checkout into a separate project using the original migrations and recovery procedure. Once verified, apply the remaining public migrations there. Keep the original backup and follow the existing recovery drill. [Phase 3 recovery guide](recovery.md)
