# Circle Phase 4 release runbook

**BLOCKED.** No independent encrypted production backup or recovery rehearsal has been verified. The live migration ledger and the isolation of hosted previews are unverified. This is a procedure for a separately authorized window. Neither CI nor a draft PR authorizes a production operation.

## Before the window

1. **Identify the target.** Treat `circle-preview` as production. Match the approved project reference, database host, Storage origin, region, Vercel production project and current build SHA against the operator inventory. The older project called Circle has no assumed test status. Use two new private projects for source and restore rehearsals. Development fixtures must be fictional. Keep any approved production recovery exercise separate from development, with production-grade access restrictions.
2. **Inspect the schema read-only.** Use a trusted console with output limited to versions, metadata and counts. Compare deployed migrations and function definitions with the approved source version. The expected Phase 4 starting point is 00900. Stop for gaps, manual drift, a changed daily verifier, disabled RLS, public photo access or unexpected grants. Confirm the daily login mode, membership and session cutoffs, Auth configuration, private contact table, audit triggers, ordered UUID check and unique pair constraint. Preserve the custom daily password verifier. Do not print its body or any user rows.

```sql
select version from supabase_migrations.schema_migrations order by version;
select relname, relrowsecurity from pg_class where oid in
  ('public.people'::regclass,'public.relationships'::regclass,
   'public.person_notes'::regclass,'public.circle_members'::regclass);
select count(*) as pairs, count(distinct (person_a_id,person_b_id)) as distinct_pairs,
  count(*) filter (where person_a_id >= person_b_id) as invalid_order
from public.relationships;
select count(*) as profiles, count(photo_key) as photos from public.people;
select count(*) as historical_rows from circle_private.relationship_archive;
select count(*) as private_contacts from circle_private.person_contacts;
select count(*) as notes from public.person_notes;
```

3. **Create independent recovery media.** Follow [Recovery](recovery.md) with a schema-matched checkout, matching PostgreSQL client, private work volume and verified age recipient. Keep decryption keys offline and separate. Run `npm run backup -- create backups`, copy ciphertext and checksum to independent immutable storage, then retrieve and run `npm run backup -- verify /private/path/circle-archive.tar.age`. Record checksum, source revision, UTC time, retention, custodians and location in the private operations log. Back up hosted settings, verifier provisioning material and previous web/API artifacts separately. A provider snapshot alone is insufficient.
4. **Prove restoration.** With explicit data-handling approval, check that the private recovery host, API, Auth and bucket belong to the same empty isolated target, distinct from source. Block external delivery and access. Apply matching migrations, restore the verifier securely, then run `npm run backup -- restore /private/path/circle-archive.tar.age` with matching tools. Compare source and target inventory, IDs, roles, relationships, tags, notes, private contacts, groups, Trash if present, audit, Auth identities and photo hashes without exporting personal data to logs. Exercise sign-in and RLS. Rehearse the remaining migrations and recovery, record timings and decision owner. If verification fails, stop.

## Approved change window only

5. **Restrict access.** Notify the two operators, freeze edits and scheduled writers, protect the site and API, restrict direct Supabase clients including Realtime and Storage, and drain active requests. Verify a previously signed-in client cannot read or write. If direct access cannot be restricted, stop. Repeat the verified backup after the freeze if the revision or Auth state has changed. Keep the old build available and designate a recovery owner.
6. **Apply pending migrations in ledger order.** Review the dry run against the approved target. For a historical 00600 rehearsal, apply 00700 dynamic login accounts, 00800 roster and 00900 revocation first. Never replay applied files. For production drift stop for a revised plan. Use the normal migration runner and check the ledger and aggregate counts after each transaction.

| Migration | Required behavior |
| --- | --- |
| [01000](../supabase/migrations/20261120001000_circle_inactivity.sql) | Adds private activity state and idle RPC. Preserves member and mode cutoffs, revocation and daily checks. Untouched sessions age from Auth creation. Old clients cannot report activity. |
| [01100](../supabase/migrations/20261120001100_circle_sheet.sql) | Adds custom fields, soft deletion, filtered snapshots, dependent read policies and batch writes. Retains profile IDs. Never restore the previous hard-delete RPC against this schema. |
| [01200](../supabase/migrations/20261120001200_circle_relationships.sql) | Adds validated classifications and makes the historical score nullable. Keeps ordered pairs, author, notes, raw metadata, audit and revision locking. Updates the write contract. Clients using closeness or free tags cannot save relationships. |

7. **Reconcile before opening.** Repeat the counts. Any missing pair, note or person is a stop condition. Compare mapped labels with the replayed baseline before users edit. Review counts only in shared logs. An unclassified connection is valid historical data. Never guess a category.

```sql
select count(*) filter (where cardinality(classifications)=0) as needs_review,
  count(*) filter (where classifications <>
    circle_private.relationship_labels(tags || array[relationship_type::text])) as unexpected
from public.relationships;
select count(*) as hidden_pairs from public.relationships r
join public.people a on a.id=r.person_a_id join public.people b on b.id=r.person_b_id
where a.deleted_at is not null or b.deleted_at is not null;
```

8. **Switch compatible components together.** Deploy the approved web and session API artifact at the verified SHA and replace backup workers with v4 tooling. Verify production origin, daily mode and public key scopes privately. Purge cached HTML and session responses, require a hard reload, and invalidate previous sessions using the approved global cutoff procedure (advance daily_login_settings.sessions_valid_after, never move it backward). Check stale JWT, refresh, RPC and photo denial before allowing fresh logins.
9. **Smoke test under restricted access.** Use approved test records only. Administrator verifies phone visibility, audit and roster. Editor creates and edits a profile, appends a note, saves a custom field, checks Realtime and confirms a stale pair edit is rejected. Verify separate labels and notes, both graph modes, removal of one label and confirmed whole-pair deletion. Move a connected test profile to Trash, verify dependent rows and photos disappear, restore and compare UUID, labels, notes, groups and photo. Viewer cannot write or read contacts. Verify independent device sessions, cross-tab activity and logout, daily and personal password rejection, Shanghai midnight cutoff in rehearsal, five real idle minutes, revocation and expired direct API/database denial. Do not adjust the production clock or account roles for tests.
10. **Reopen gradually.** Obtain operator sign-off, restore normal routing and scheduled backups. Monitor aggregate login, 401/403/409, RPC, Storage, Realtime and application errors through the first idle cycle and Shanghai rollover. Check the first independent v4 backup and restore. Keep credentials, profiles and request bodies out of diagnostics.

## Recovery decision

If an individual transaction fails, keep access closed, verify rollback and ledger state, and correct the cause before continuing. For any authorization failure, missing data, unexpected writes or incompatible client, reimpose the freeze immediately. Capture an encrypted incident snapshot. Prefer a reviewed forward correction preserving cutoffs, audit and Trash. Never point an old writer at 01200 or drop classifications to roll back a UI.

For full reversal, obtain explicit approval for the recovery point and reconcile every post-backup edit using a privately reviewed delta. Restore the proven pre-change archive to a fresh restricted project with its original migrations, verifier, hosted Auth settings, role mappings, photo policies and matching web/API/backup versions. Compare counts and hashes, require reauthentication, repeat denial and smoke checks, then switch routing only after approval. Keep the failed project isolated for investigation. Never reset a populated target.

## Protected fictional Preview

The repository integration reported automatic branch builds. Their protection and database scope could not be verified. Do not sign in to them. The branch-specific Git deployment rule in vercel.json requests suppression of subsequent automatic builds for this branch. It does not remove earlier deployments.

For a later approved Preview, use a separate Vercel project with deployment protection enabled before building and a new disposable Supabase project. Apply through 01200, disable public signup, provision only fictional members, and verify the daily verifier using fictional secrets. Inspect inherited, Preview and branch overrides for every variable. Match VITE_SUPABASE_URL and the publishable key to that same disposable project. Set CIRCLE_ORIGIN to the exact protected origin and match VITE_CIRCLE_DAILY_LOGIN to the isolated database. Keep database credentials, administrative keys and backup material out of browser builds. Verify no production fallback or production domain alias. Use an explicit non-production Preview build, verify anonymous denial and inspect actual browser requests for only the approved host. Run the smoke matrix, then retire the fictional project and credentials. Stop if any scope or destination is unclear.
