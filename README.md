# Circle

Circle is a private college directory with Cards, Table, and Network views. Phase 1 adds individual accounts and a shared Supabase backend while keeping the existing directory layout and workflows.

## Local setup

1. Install Node.js 24, Docker, and the Supabase CLI. Run `npm ci`.
2. Start the local stack with `supabase start`. The migrations create the schema, policies, private photo bucket, and Realtime publication. Public registration is disabled.
3. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from `supabase status`. Keep any administrative values private.
4. In local Supabase Studio, create a fictional account under Authentication. Export the local database URL as `CIRCLE_DATABASE_URL`, then run `npm run access -- bootstrap AUTH_USER_UUID`. Other provisioned accounts begin without a Circle role. An administrator approves them in **Accounts**.
5. Use `npm run dev` and open `http://127.0.0.1:3000`. The fictional fixture is optional. Dry-run it with `npm run migrate:sqlite -- plan` and apply it to an empty local directory with `npm run migrate:sqlite -- apply --demo`.

`npm test` runs the unit suite. `npm run build` type-checks the React shell and builds the application. The integration and browser suites require disposable Supabase projects. The [Phase 1 test workflow](.github/workflows/phase1.yml) shows complete test setup.

## Directory workflows

- **Cards** starts empty. Search as you type by names, student IDs, rooms, birth months, and other profile fields. Use `compare Mina Park, Leo Silva, Aya Mori` with the demo data.
- **Commands** preview changes before saving. Use `/add`, `/add #name: Alex #room: 234`, `/update Alex #room: 235 #notes: Plays chess`, or `#Alex #room: 235`. The notes tag appends an independent note. To replace or delete a note, open its editor.
- **Table** supports sorting, combined filters, cell and spreadsheet paste editing, and an explicit batch save. The **Append note** column creates new notes.
- **Network** displays all profiles, including isolated ones. Focus a person to see direct relationships. The existing Canvas renderer supports rotation, zoom, and node selection.
- **Photos** are uploaded from the profile editor and resized to JPEG. Circle keeps the original student ID formatting and permits unknown values. Only administrators can see phone numbers or delete profiles.

The [architecture and completion report](docs/phase-1.md) documents permissions, deployment configuration, constraints, and verification. The [operations runbook](docs/recovery.md) covers encrypted daily backups, restoration, and legacy migration.

## Legacy prototype

Run `npm run start:legacy` with a private `PHRASE` of at least 20 characters on Node.js 24. Optionally set `DB` to the existing SQLite path. The prototype defaults to `127.0.0.1:3000`; use a different `PORT` to run it alongside Phase 1. Its password is `PHRASE` followed by a hyphen and the Shanghai date in `YYYYMMDD` format. Keep the prototype and its database private.
