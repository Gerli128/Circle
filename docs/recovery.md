# Circle operations runbook

## Fictional SQLite migration

```sh
npm run migrate:sqlite -- plan
npm run migrate:sqlite -- plan /private/path/fictional-circle.sqlite
npm run migrate:sqlite -- apply --demo
npm run migrate:sqlite -- apply --fictional=/private/path/fictional-circle.sqlite
```

Use one apply command on an empty migrated staging directory. The planner reads SQLite in read-only mode and reports aggregate counts and a fingerprint. It validates IDs, duplicate student IDs, and relationship references. The importer preserves exact source values, maps legacy IDs, and leaves uncertain values blank in canonical fields while keeping originals for review. It confirms imported counts and commits them atomically. A repeat of the same fingerprint returns the original batch. Photo uploads are immutable. A failed import can leave private unreferenced photos, which a retry can reuse after byte verification.

The returned batch ID can be rolled back using `npm run migrate:sqlite -- rollback BATCH_ID` if the directory revision is still the one created by that import. Rollback removes the imported business records, retains audit events, and advances the revision. Use a clean recovery project and a known backup if the directory has changed. Keep the SQLite source through verification.

## Enable the optional daily password

Bootstrap the first approved administrator with `npm run access -- bootstrap AUTH_USER_UUID`. Either provisioning an Auth user in its dashboard or using the server-side Auth admin API with protected credentials works.

To set or rotate the daily group phrase, pass it interactively to the trusted operations script:

```sh
read -rs -p 'Private group phrase (20–72 UTF-8 bytes): ' circle_phrase
printf '%s\n' "$circle_phrase" | npm run access -- gate-enable
unset circle_phrase
```

An individual approved account is still required. The second password is the phrase, a hyphen, and the current Shanghai `YYYYMMDD`. Run `npm run access -- gate-disable` to remove that requirement.

## Daily and manual backups

Install matching-major PostgreSQL client utilities including `pg_dump`, `pg_restore`, and `psql`, plus `age`, `tar`, and `rclone`. Use a restricted, encrypted working volume for temporary plaintext where available. `CIRCLE_BACKUP_WORK_DIR` selects that directory and defaults to the ignored local `backups/` directory.

1. Generate an age X25519 identity with `age-keygen -o /secure/offline/circle.agekey`. Store two recovery copies offline. Set only the public recipient (`age-keygen -y /secure/offline/circle.agekey`) on the runner.
2. Configure an independent private rclone remote with write, read, list, and retention-delete access only within the dedicated Circle backup path.
3. Run the checked-in [systemd service](../ops/circle-backup.service) and [daily timer](../ops/circle-backup.timer) on a trusted Linux host. Use a dedicated `circle-backup` service account. Install Node.js 24 on the service PATH, put a reviewed checkout at `/opt/circle`, and run `npm ci --omit=dev` there. With administrator access on the backup host, keep the following settings in a root-owned `/etc/circle/backup.env` with mode 0600:

   ```ini
   CIRCLE_DATABASE_URL=
   CIRCLE_SUPABASE_ADMIN_KEY=
   VITE_SUPABASE_URL=
   CIRCLE_BACKUP_AGE_RECIPIENT=
   CIRCLE_BACKUP_REMOTE=
   CIRCLE_BACKUP_RETENTION_DAYS=14
   ```

   Put the rclone configuration in `/etc/circle/rclone.conf` with mode 0640 and grant read access to the backup account's group. Keep these files and the age identity outside GitHub. Put the two units in `/etc/systemd/system` and reload systemd. Run `systemctl start circle-backup.service` once and check `journalctl -u circle-backup.service` for the verified archive filename. Use `systemctl enable --now circle-backup.timer` to schedule the task daily at 02:25 Shanghai time. A stopped host catches up on a missed run after it is available again.
4. Use these commands for a manual backup or publish to the configured private remote:

```sh
npm run backup -- create backups
npm run backup -- daily
```

The job uses one PostgreSQL snapshot for the directory, memberships, audit, imports, gate configuration, and Auth users and identities. It downloads the immutable photographs referenced by that snapshot. The archive contains SHA-256 integrity hashes and uses age authenticated encryption. A published archive must match its ciphertext checksum after re-download before retention is applied. Retention is based on off-site object age and defaults to fourteen days.

Sessions and refresh tokens are excluded so all restored users sign in again. Auth MFA enrollment, provider settings, SMTP, Supabase configuration outside Circle, and orphaned Storage objects are outside the archive. Reapply hosted settings from the project configuration and re-verify managed Auth enrollment before reopening access. Auth credentials and other personal records remain sensitive inside encrypted archives.

## Verify or restore

1. Download the `.tar.age` file and its sibling `.sha256` from the trusted private remote. Set `CIRCLE_BACKUP_AGE_IDENTITY_FILE` only on the offline or private recovery machine.
2. Verify the ciphertext checksum, decrypt, and verify the PostgreSQL table inventory and individual photo hashes:

```sh
npm run backup -- verify /private/path/circle-archive.tar.age
```

3. Create a separate private Supabase project and apply the same application migrations. Leave the database, Auth accounts, and photo bucket empty. Configure the three `CIRCLE_RESTORE_DATABASE_URL`, `CIRCLE_SUPABASE_RESTORE_URL`, and `CIRCLE_SUPABASE_RESTORE_ADMIN_KEY` settings. The database connection must be able to COPY into Auth tables and disable the application audit triggers temporarily. Verify those privileges on the recovery project before an incident. Keep the project in maintenance mode through restore.
4. Restore with:

```sh
npm run backup -- restore /private/path/circle-archive.tar.age
```

5. Confirm member roles and sample profile, note, relationship, and photo records with an individually approved account. Check login, audit counts, and a Realtime edit from two sessions. Switch the private application configuration only after recovery is verified and approved.

The restore verifies photo bytes after upload and loads the database in one PostgreSQL transaction with foreign keys active. Failed database loads roll back and trigger cleanup of newly uploaded photos. A failed or interrupted cleanup can leave private unreferenced objects. Inspect the isolated target before retrying. Retain the encrypted source archive and the existing application until cutover is approved.

## Phase 4.5 archive compatibility

Use the backup program matching the source schema. For example, the Phase 4.4 version at `7bfe88d89ab6c68d74924bb4519be679b2dc1b1f` writes v3 for 01100. This branch requires 01200 to create a v4 dump. The relationship table includes the new label array plus the old enum, free tags, score, author, endpoints and notes. The private archive and SQLite originals remain separate. Archived profiles and their referenced photos remain in scope.

Restore v4 only to an empty 01200 target. This version can also read v2/v3 data dumps into that schema. It derives the label array inside the restore transaction before audit triggers resume. V4 preserves the current selection exactly, including removed labels whose old tags are still present. For v1 restore with Phase 3 first. Rehearse the exact source and target versions before relying on a backup. See the [release gates](phase-4-release.md).
