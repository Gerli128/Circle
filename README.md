# Circle
Private college directory with a dark, minimal interface.

## UI behaviour
- Cards starts empty with a single command bar anchored at the bottom. Results appear above it as you type. Search ignores filler words and matches recognized words or phrases in records. Multiple recognized criteria combine with AND. Birthday month names and common abbreviations work, including some minor spelling mistakes. Common major and gender aliases are supported. For example, try `ppl in novemeber`, `who takes EE`, `people in 253`, or `females taking mech eng`. Unrecognized words are ignored; if nothing is recognized, no records match. This is keyword-based logic, not an AI model. Exact names and supported relationship questions are preserved.
- Compare two or three profiles by typing `compare Mina Park, Leo Silva, Aya Mori`. Use commas, and, vs, or full names separated by spaces. Ambiguous names require a full name or unique student ID. On narrow screens scroll comparison cards horizontally.
- Press Enter or the arrow to review commands. Use `/add` to open the complete new-person form (including photo). Use `/add #name: Alex #room: 234 #country: Japan` to create a person without a form. Use `/update Alex #room: 235 #notes: Plays chess` or `#Alex #room: 235` to update a unique full name or student ID. Empty values explicitly clear fields. Notes replace existing text. Use the card editor for photos.
- Table: a collapsible Filters button contains country, school year, gender, major, class and room filters. Click Edit table to edit every text field, append rows and paste tab-separated blocks of cells from a spreadsheet. Save changes validates the entire draft and commits it together. Cancel discards the draft. Enter and Tab navigate cells. Existing rows are deleted only via profile actions. Normal browsing supports column sorting.
- Network: All people shows every person, including unconnected nodes. Focus shows the selected person and direct connections. The 3D-coordinate force layout is projected onto Canvas with a fitted camera, drag rotation, wheel/pinch zoom and node selection. The graph only visualizes manually recorded relationships. Close relationship scores shorten spring lengths, and conflict links use a longer target distance. Layout is approximate and should not be treated as evidence of friendship.
- Phone and laptop layouts are responsive. Real student data is never included in this downloadable package.

## Password mechanism
The page always starts at the login screen. The password is checked by `server.mjs`; it is not checked in HTML. Set the private environment variable `PHRASE` (at least 20 characters). Daily password = `PHRASE` + `-` + today's Shanghai date (`YYYYMMDD`). The server issues an HttpOnly cookie and expires sessions at the next Shanghai date boundary. Failed attempts are rate-limited. Do not put `PHRASE` in GitHub or the HTML.

The bundled server UI has demo mode disabled. Its optional fictional demo generates a temporary code in the browser and provides no security.

## Install and run Circle v6

Use Node.js 24.x with built-in SQLite. There are no external dependencies, package installation steps or frontend builds. From the directory containing `server.mjs`, use Bash with a fresh private phrase for local testing.

```bash
node --version
read -rs -p 'Private phrase (20+ characters): ' PHRASE
echo
export PHRASE
npm start
```

Leave `PUBLIC_ORIGIN` unset for local HTTP. The server defaults to loopback, port 3000 and a new empty `circle.db` in the working directory. Restart after editing HTML. Sessions reset on restart.

Windows PowerShell:
```powershell
$env:PHRASE = (Get-Credential -UserName Circle -Message "Enter the private base phrase").GetNetworkCredential().Password
$env:HOST = "127.0.0.1"
node server.mjs
```
Open `http://127.0.0.1:3000`. Enter the private phrase followed by `-YYYYMMDD` for the current Shanghai date.

## Hosting
This is not a GitHub Pages-only app. GitHub stores the code; deploy `server.mjs` to a Node host with persistent disk storage and HTTPS. Configure `HOST=0.0.0.0`, `PORT` (provided by host), `DB` (absolute path on persistent storage), `PHRASE` (secret setting), and `PUBLIC_ORIGIN` (exact HTTPS origin, no trailing slash). Keep the database and source CSVs private. Set secure cookies by ensuring `PUBLIC_ORIGIN` is configured for HTTPS.

## Data and safety
Use synthetic data only. Review the [Master Brief](Circle-Codex-Master-Brief.md) and obtain owner approval for mapping and migration before any real import. The spreadsheet identifier is intentionally omitted. Student IDs, room numbers, notes and social relationships are personal information. Do not publish the database, imported CSVs, or real data in a public GitHub repository. The shared daily phrase is group access, not individual identity: anyone who knows it can view and edit all records. Record only information people agree to share. There is no individual role model, audit trail or independent security audit yet.
