# Circle Phase 1

## Initial audit

The repository at `f0e36f0` contained the standalone HTML, Node server, SQLite storage code, README, and the source audit in the [master brief](../Circle-Codex-Master-Brief.md). It had no separate audit or existing test suite. A Node 24 smoke test verified locked data access, failed and successful daily logins, the initially empty SQLite directory, saves, stale-write rejection, and logout.

Cards, automatic field search, profile comparison, command previews, spreadsheet editing, CSV import, and Canvas networking were present in the source. The browser demo was disabled and its 12 fictional profiles, 15 links, and one note were defined in the HTML. The shared login gave each session full write access, PostgreSQL RLS and individual audit attribution were absent, and clients refreshed manually. SQLite held the entire directory as one JSON document. Sessions and throttling counters were held in memory.

## Architecture

```mermaid
flowchart LR
  A[Browser session A]
  B[Browser session B]
  UI[React and TypeScript shell with existing directory views]
  V[Vercel same-origin session endpoint]
  Auth[Supabase Auth]
  API[Supabase Data API and transactional functions]
  DB[(PostgreSQL with RLS)]
  R[Supabase Realtime revision changes]
  S[Private Supabase Storage bucket]
  Job[Daily backup job]
  Archive[(Encrypted off-site archives)]

  A --> UI
  B --> UI
  UI <-->|HttpOnly refresh cookie| V
  V <--> Auth
  UI <-->|In-memory access token| API
  API <--> DB
  UI <-->|Authorized image requests| S
  DB --> R
  R -->|Revision signal| UI
  DB --> Job
  S --> Job
  Job --> Archive
```

The React and TypeScript shell manages login, access states, account approval, synchronization, and errors. The existing Cards, Table, and Canvas renderer has been adapted into a module with delegated events. This preserves the prototype's workflows and allows production scripts to run under a content security policy that excludes inline JavaScript. The Node endpoint translates same-origin login, refresh, and logout requests into Supabase Auth calls. It can run as a single Vercel function and does not need a persistent server or the service key.

PostgreSQL remains the final authority for reads, writes, roles, gate grants, photo access, and auditing. Clients receive five-minute access tokens in browser memory. The rotated refresh token uses a Secure, HttpOnly, SameSite=Strict cookie over HTTPS and a twelve-hour browser cookie lifetime. The local loopback exception permits HTTP for testing. Session requests require the exact configured Origin and JSON. The optional daily gate scopes access to one authenticated Supabase session and expires at Shanghai midnight. It uses a server-side bcrypt hash for the permanent phrase and allows five attempts per account in fifteen minutes. Managed Supabase Auth rate limits protect password login.

Realtime broadcasts a revision number through a dedicated RLS-protected table. Clients fetch an authorized snapshot when the revision changes or the connection recovers. The fallback refresh checks access and data every fifteen seconds. Each save locks and compares the current revision, validates the entire batch, commits changes and audit entries in one transaction, and returns a new revision. Open drafts retain their original revision. A rejected save leaves the draft available for review and requires the user to reapply it to current data. The client waits for a confirmed write before changing displayed records.

## Data model

| Relation | Purpose |
| --- | --- |
| `auth.users` and `circle_members` | Individually provisioned identity, approval, role, status, and timestamps |
| `people` | Stable internal UUID, text student ID, names, cohort, class, room, country, gender, academic fields, optional birthday parts, and private photo key |
| `circle_private.person_contacts` | Administrator-only phone field |
| `person_notes` | Independent notes with person and author references and timestamps |
| `relationships` | Canonically ordered endpoints, typed connections, description, 1–5 closeness and author |
| `circle_audit` | Actor, action, record ID, timestamp, and changed field names. Note text, phone values and credentials are excluded |
| `circle_revision` | Shared revision for transactional writes and Realtime notifications |
| `circle_private.legacy_sources` and `import_batches` | Original fictional rows, legacy IDs, import fingerprint, and rollback guard |
| `circle_private.gate_*` and `revoked_sessions` | Optional daily access settings, rate limits, and scoped grants or revocations |

The [migrations](../supabase/migrations) apply schema, RLS, Storage policies, database functions, and migration tracking. Original non-UUID legacy IDs are retained verbatim in a private crosswalk. They map deterministically to internal UUIDs. Pictures use random, immutable paths owned by the uploader. Authorized reads require a current profile reference and active directory access.

## Permissions

| Action | Viewer | Editor | Administrator |
| --- | --- | --- | --- |
| Browse profiles, notes, links and referenced pictures | Yes | Yes | Yes |
| Create and update profiles, table cells and relationships | | Yes | Yes |
| Add notes | | Yes | Yes |
| Modify or remove notes | | Own | Any |
| Remove relationships | | Own | Any |
| Delete profiles and their dependent records | | | Yes |
| Read or update phone numbers | | | Yes |
| Approve accounts, change roles or status, view audit history | | | Yes |

Provision accounts through Supabase Auth with self-registration disabled. An account with valid credentials starts without data access until an administrator approves it. The first administrator is bootstrapped with a restricted database connection. Operations that restore existing audit history or migrate fictional data use a trusted database operator instead of a directory role.

## Private external setup

| Setting | Location |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL in Vercel and operations |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable or legacy anon key in Vercel |
| `CIRCLE_ORIGIN` | Exact HTTPS application origin in Vercel and the workflows that use the application |
| `CIRCLE_DATABASE_URL` | Private migration, access bootstrap and backup environment. Use the direct connection or session pooler with `sslmode=verify-full` |
| `CIRCLE_SUPABASE_ADMIN_KEY` | Private operations or backup environment. Supabase secret key or service-role key used for Storage operations |
| `CIRCLE_BACKUP_AGE_RECIPIENT` | Public age recipient for backup encryption |
| `CIRCLE_BACKUP_REMOTE`, `RCLONE_CONFIG` | Dedicated off-site rclone remote and private host configuration |
| `CIRCLE_BACKUP_RETENTION_DAYS` | Optional retention window in days with a minimum of 14 |
| `CIRCLE_BACKUP_AGE_IDENTITY_FILE` | Offline administrator recovery environment only |
| `CIRCLE_RESTORE_DATABASE_URL`, `CIRCLE_SUPABASE_RESTORE_URL`, `CIRCLE_SUPABASE_RESTORE_ADMIN_KEY` | Private connection details for a fresh recovery project |

Apply the migrations to an isolated Supabase project. Enable the email provider and disable public registration globally. Disable anonymous and phone sign-in. Set JWT expiry to 300 seconds, minimum password length to 12, and enable refresh token rotation. Set the Auth site URL and redirect allowlist to the exact approved application origin. Provision accounts individually with confirmed email addresses and securely shared initial credentials. Apply Vercel project access controls before bringing any users or data into a hosted environment. The included Vercel CSP allows the standard Supabase project domain. If you use a custom Supabase host, update its HTTP and WebSocket origins in the CSP.

## Verification

- The production build and all four unit tests passed. The production dependency audit reported zero known vulnerabilities.
- The Chromium test passed with two editors and a viewer. It exercised approved sign-in, live profile and note creation, private photo uploads and rendering, relationships, stale table editing, viewer restrictions, refresh, and logout.
- All six integration tests passed against local PostgreSQL 17, Supabase Auth, PostgREST, Supabase Realtime, and Supabase Storage. They included restoring an encrypted backup into a fresh database with its own Auth and Storage services and signing in with a restored account. Retention and ciphertext verification ran against a local rclone alias. The standard Supabase CLI image exceeded the Cloud Docker disk quota, so the local services were run separately.
- The demo migration correctly created 12 profiles, 15 relationships, and one note, preserved source IDs and rows, rejected duplicates, and rolled back the imported batch.

## Completion and remaining risks

- Implemented directory storage and validation, role approval and revocation, audit capture, private photographs, the optional Shanghai gate, transactional edits, Realtime sync, and fictional demo migration.
- Implemented a daily encrypted backup timer, local manual backup and verification, guarded recovery to a clean project, and migration rollback. See the [operations runbook](recovery.md).
- The Canvas renderer is carried forward. A large-directory load test and a record-level conflict merge remain future work. The current directory-wide revision is conservative and can reject simultaneous writes to unrelated profiles.
- The browser CSV import entry is disabled in Phase 1. The prototype and its SQLite file format remain available. The real spreadsheet was neither accessed nor imported.
- Hosted Supabase and Vercel configuration, remote backup credentials, production retention execution, and hosted restore drills remain pending. Configure account recovery and consent/retention rules before collecting real data. Hosted Auth MFA and SMTP are independent of Circle's tested backup scope.
- Immutable retired or failed-upload photos stay private and are excluded from new backups if unreferenced. Set an owner-approved purge schedule before storing real photos.
