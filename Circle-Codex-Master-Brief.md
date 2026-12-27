# Circle — Codex Master Development Brief

## 1. Mission

Continue the existing Circle college people-directory project. Do not restart from scratch or assume previous feature claims are correct. First inspect the repository, run it, and establish what actually works. Preserve the established visual direction unless a change is justified.

Circle is a private, shared directory for a college community. It contains personal student information, so privacy, access control, data integrity, and safe migration are core requirements—not optional polish.

## 2. Product and design direction

- Dark, restrained, ChatGPT-inspired interface: near-black background, charcoal surfaces, subtle borders, muted text, restrained pale-green accent.
- Responsive on phones, tablets, and laptops.
- Avoid dashboard clutter and unnecessary top-level buttons.
- Main Cards view should be intentionally empty until the user searches.
- A single command/search bar is the primary interaction. On mobile and desktop it should remain anchored at the bottom while results appear above it.
- Keep navigation for Cards, Table, and Network, but keep each view focused.

## 3. Cards and search behaviour

Search is keyword/field matching, not sentence understanding. Filler words should not be required. Recognized terms combine as AND conditions.

Examples:
- `ppl in november` → people whose birthday month is November.
- `who takes EE` → people whose track/major matches EE.
- `people in 253` → people whose room is 253.
- `female mech eng` → records matching female and Mechanical Engineering.
- `Japan 2026` → records matching country Japan and school year 2026.

Requirements:
- Update results as the user types.
- Search across appropriate profile fields, with field-aware parsing for months, rooms, gender, country, year, major/track, class, student ID, and names.
- Multiple recognized criteria must narrow results together.
- Do not silently treat an unrecognized query as “all people”; explain when no supported term was recognized.
- Preserve exact-name search and supported relationship queries.
- Search should tolerate common month-name misspellings, but avoid fuzzy matching that produces unsafe false positives for IDs or names.
- Clicking a result opens the full profile card.
- Results should be a compact, scrollable list; opening one person should not make the whole interface cluttered.

## 4. Command bar: add and update

Do not add separate Add Person buttons to the main Cards view. Use commands in the same bar.

Supported patterns should include:
- `/add` → open a complete new-person form.
- `/add #name: Alex #room: 234 #country: Japan` → create a record with supplied fields.
- `/update Alex #room: 235 #notes: Plays chess` → update a uniquely identified person.
- `#Alex #room: 235` → optional shorthand update, only if unambiguous.

Requirements:
- Preview parsed changes and ask for confirmation before writing.
- Resolve people by unique student ID first where supplied; otherwise require a unique full name. Never update multiple ambiguous matches.
- Clearly distinguish append-to-notes from replace-notes; default should be append, with explicit syntax for replacement or clearing.
- Validate field names and values; show errors for unsupported fields.
- Log who changed what and when once user accounts/roles are implemented.

## 5. Profile data model

Use a normalized relational model rather than one unstructured JSON blob if practical. Suggested entities:

### people
- id (internal UUID; stable and never reused)
- student_id (string, preserve leading zeros)
- english_name
- chinese_name
- country
- domestic_status (nullable / unknown allowed)
- gender (nullable / unknown allowed; preserve source value)
- birthday_month_day (nullable; do not invent birth year)
- birth_year (nullable; keep uncertain values in source notes until reviewed)
- school_year / cohort
- class
- room (string; preserve building/room formatting)
- major
- track
- phone (restricted field; consider whether it is necessary to expose)
- photo_url or private storage object key
- source_tab and source_row for traceability
- created_at, updated_at

### person_notes
- id, person_id, note_text, created_by, created_at, updated_at
- Notes are separate from core profile fields.
- Support append/edit/delete and note-level permissions.

### relationships
- id, person_a_id, person_b_id, relationship_type, closeness (1–5), directionality if relevant, description/notes, created_by, created_at, updated_at
- Types currently envisioned: Friends, Dating, Roommates, Classmates, Family, Conflict, Acquaintances.
- Treat relationship data as sensitive and user-entered, not inferred facts.
- Support editing and deleting links; avoid duplicate inverse edges for undirected relations.

### audit_log
- actor, action, entity type/id, before/after or safe diff, timestamp.
- Do not log passwords, tokens, or unnecessary sensitive note content.

## 6. Table view

- Keep a spreadsheet-style table with sorting and inline editing.
- Consolidate filters into one `Filters` button that opens a collapsible panel.
- Filters should cover country, school year, gender, major/track, class, and room; show active filter count and provide clear-all.
- Support multi-cell paste from spreadsheet/Excel (tab-separated rows and columns).
- Validate a complete batch before saving; show row-level errors and allow correction.
- Provide explicit Save and Cancel; do not silently persist every cell keystroke.
- Preserve student IDs as strings, not numbers.
- Consider pagination/virtualization for a large directory.

## 7. Network view

Goal: explore manually recorded social groups and relationships across the college.

- Implement a genuine interactive 3D graph (e.g. Three.js/WebGL) if performance and accessibility allow; current source's canvas projection is only a 3D-coordinate simulation, not a full WebGL scene.
- All people view must display every person, including isolated/unconnected people.
- Focus view shows a selected person and relevant connections.
- Force-directed clustering: close relationships should generally pull nodes closer; conflicts should not be visually interpreted as closeness. Consider edge type and strength in the layout.
- Relationship type colours and closeness/strength should be legible and explained in a legend.
- Controls: rotate, pan, zoom, fit-all, reset, filter by relationship type, search/highlight a person, isolate group, toggle labels, and open profile on node selection.
- Mobile touch controls and performance with several hundred nodes are required.
- Do not present graph proximity as objective evidence of friendship. It visualizes manually entered data only.
- Add clear empty states when no relationships have been entered.

## 8. Authentication, authorization, and security

Current prototype uses a shared daily password formula:

`daily_password = PHRASE + "-" + YYYYMMDD`

The date is Asia/Shanghai. The permanent phrase must be a server-side environment secret (20+ characters), never committed to Git or shipped in frontend HTML. The server should expire sessions at the next Shanghai date boundary.

Important limitations of the current implementation:
- A shared daily phrase is group access, not individual identity.
- Everyone with the phrase can currently edit all records.
- Session storage is in-memory and may be lost on server restart.
- The SQLite database needs persistent disk storage and backup strategy.
- There is no individual role model or complete audit trail yet.

Recommended production direction:
- Prefer individual accounts (e.g. Supabase Auth) with roles: viewer, editor, administrator.
- Keep daily group password only as an optional additional gate if the owner still wants it; do not treat it as sufficient security.
- Protect all database operations with server-side authorization and row-level security where applicable.
- Use HTTPS, secure HttpOnly cookies, CSRF/origin protection, rate limiting, password hashing/managed auth, secret management, backups, and recovery testing.
- Ensure no real student records, exported CSVs, photos, secrets, or production database are committed to GitHub.
- Decide whether users have consented to storing and sharing each category of personal data, especially phone numbers, room numbers, photos, and relationship/conflict notes.

## 9. Google Sheets source: `Ppl list`

Spreadsheet title: `Ppl list`
Spreadsheet ID: [redacted for public repository]
Known tabs from metadata: `2026`, `2025`, `Sheet4`, and hidden `Sheet1`.
Only the 2025 and 2026 tabs have been inspected enough to define an initial mapping. Do not assume `Sheet4` or hidden `Sheet1` are irrelevant; inspect them before deciding whether to import.

### 2026 tab
Observed header row is row 2. Initial columns:
- B: Country
- C: Domestic??
- D: Chinese Name
- E: Name
- F: Sex
- G: Birthday
- H: Year
- I: Student ID
- J: Class
- K: Room
- L: Random info
- M: Track
- N: Phone Number
- O/P: additional columns labelled `Column 1` and `Column 2` in the observed header; inspect meaning before mapping.

### 2025 tab
Observed header row is row 2. Initial columns:
- B: Country
- C: Domestic??
- D: Chinese Name
- E: English Name
- F: Sex
- G: Birthday
- H: Year
- I: Student ID
- J: Major
- K: Class
- L: Room
- M: Notes
- N: Phone Number

### Import rules
- Re-read the complete live tabs at migration time; earlier inspection was only partial samples/ranges and must not be treated as a complete dataset.
- Inspect `Sheet4` and hidden `Sheet1` to determine whether they contain relevant records or auxiliary data. Do not import blindly.
- Preserve the source tab and row number for every imported record.
- Preserve IDs, room numbers, phone numbers and dates as strings where formatting matters.
- Normalize header differences (Name vs English Name; Track vs Major; Random info vs Notes) into a canonical schema, but retain original raw values for audit/reconciliation.
- Treat `Domestic??` as an uncertain source header; preserve the value and do not infer its meaning beyond the observed yes/no values.
- Birthday values appear as month-day strings such as `-08-01`; some are blank or malformed/uncertain (e.g. `10?`, `200?-11-21`). Do not fabricate missing year/month/day. Store parseable month/day separately and retain raw birthday text.
- School year values vary and may be blank. Keep source value as text.
- Some profile fields are blank. Blank is unknown, not false and not permission to infer.
- `Random info`/`Notes` are source notes, not necessarily verified facts. Import into a clearly labelled existing/source notes area, preserving provenance.
- Phone numbers and relationship notes are especially sensitive; restrict visibility and do not expose in public demo data.

### Identity and duplicate handling
- Student ID is the strongest matching key, but validate uniqueness across tabs before merging.
- Do not merge by name alone. Names may be duplicated, transliterated differently, or missing.
- If a person appears in both tabs with different IDs, keep separate pending manual review.
- If the same ID appears in both tabs, create a proposed merge report showing field conflicts; do not silently overwrite non-empty values.
- Keep original tab/row and raw row snapshots for rollback.
- Generate an import report: rows read, records created, proposed duplicates, conflicts, invalid values, skipped rows, and fields needing review.

## 10. Import/migration workflow

1. Inspect the current repo and run existing tests before changing anything.
2. Read the complete 2025 and 2026 tabs from Google Sheets using a connected Google Sheets/Drive integration, or export them securely as CSV. Inspect `Sheet4` and hidden `Sheet1` first.
3. Create a versioned migration script; do not hard-code private spreadsheet contents in source files.
4. Build a staging import that writes to a temporary/staging database or generates a dry-run report.
5. Validate counts, student ID uniqueness, field mappings, date parsing, and source-row traceability.
6. Review proposed duplicate merges and conflicts with the owner.
7. Back up the target database before production import.
8. Import only after explicit approval; verify counts and sample records against source.
9. Keep a rollback plan and never modify the original Google Sheet unless separately requested.

## 11. Current source package audit

The supplied `Circle-source-v6.zip` contains:
- `index.html`
- `server.mjs`
- `package.json`
- `README.md`
- `.gitignore`

Observed from source:
- Frontend is a single HTML file with inline CSS and JavaScript, not yet React/TypeScript.
- Backend is Node.js using the built-in HTTP server and `node:sqlite`.
- `package.json` expects Node 24.x and has a `start` script.
- Server stores the whole directory as JSON in a single SQLite row with a revision counter (optimistic conflict check).
- Server validates records as string-valued fields and links, but current data model is not normalized.
- The server requires `PHRASE` (20+ chars) and calculates the date in `Asia/Shanghai`.
- The README says the production package does not contain real student data.
- Existing source is a prototype; conduct a security and correctness review before public deployment.

Do not claim production readiness without testing. In particular, verify cookie/session behavior behind the chosen proxy/host, persistent storage, restart behavior, CSRF protections, session expiry, rate limiting, and backup/restore.

## 12. Development roadmap

### Phase 0 — audit and reproduce
- Inspect every source file and Git history.
- Run locally on the required Node version.
- Confirm actual current functionality and document defects.
- Add automated unit and browser tests.

### Phase 1 — data model and migration
- Design canonical schema and migrations.
- Securely inspect all spreadsheet tabs and complete data.
- Produce dry-run import report and resolve duplicates/conflicts.
- Import only after owner approval.

### Phase 2 — core product
- Refine responsive Cards command bar and search semantics.
- Add profile detail/editor, notes, photos and safe command parsing.
- Complete spreadsheet-style table editing, filters, bulk paste and validation.
- Implement compare two or three profiles.

### Phase 3 — social graph
- Implement actual 3D graph, all-persons view, clustering, relationship filters and mobile interactions.
- Ensure isolated nodes are included in All people.
- Provide clear visual semantics and avoid implying inferred relationships.

### Phase 4 — security and deployment
- Implement individual auth and roles, optional daily phrase gate, secure storage, backups and audit trail.
- Deploy backend and frontend with persistent database storage and HTTPS.
- Configure secrets only in host environment settings.
- Run security, privacy, accessibility, responsive and load tests.

### Phase 5 — release
- Verify public URL opens at login, not directly into records.
- Test viewer/editor/admin permissions.
- Verify data export, backup and restore.
- Document admin procedures, data retention, user consent and incident response.

## 13. Working rules for Codex

- Do not rewrite the project before auditing it.
- Do not invent missing spreadsheet values or silently merge records.
- Do not upload real student data or secrets to GitHub.
- Do not change the source spreadsheet.
- Ask before destructive database operations, production imports, schema changes that lose data, or public deployment.
- Use small commits with descriptive messages.
- Run tests after each meaningful change and report exactly what passed, failed, or remains untested.
- Preserve a working branch and use pull requests/review before production deployment.
- When uncertain, explain the uncertainty and ask one focused question.

## 14. Immediate first task for Codex

Start with a read-only audit of the repository and a local reproduction. Then report:
1. Exact current architecture and how to run it.
2. Feature-by-feature status: working, partial, broken, or not implemented.
3. Security/privacy risks and blockers.
4. Required environment variables and hosting requirements.
5. A proposed canonical database schema.
6. A safe, dry-run Google Sheets migration plan using the exact `Ppl list` spreadsheet and its tabs.

Do not import or expose any real student data until the owner reviews the mapping and explicitly approves the migration.
