export const help = `
  <article class="circle-help" aria-labelledby="help-title">
    <h1 id="help-title">Circle Help</h1>
    <nav aria-label="Help topics">
      <a href="#help-search">Search</a><a href="#help-profiles">Profiles</a><a href="#help-table">Table</a>
      <a href="#help-network">Network</a><a href="#help-access">Accounts and access</a>
    </nav>
    <section id="help-search">
      <h2>Search and compare</h2>
      <p>Use the search bar at the bottom of Cards. Search by name, nickname, Chinese name or student ID. Separate conditions with spaces to require all of them. Use quotes around multiword field values.</p>
      <ul>
        <li><code>Japanese students from 2025</code> or <code>country:Japan year:2025</code></li>
        <li><code>Females taking Mechanical Engineering</code> or <code>gender:female major:"Mechanical Engineering"</code></li>
        <li><code>People born in March</code>, <code>room 253</code>, <code>second floor</code>, <code>class 61</code> or <code>missing birthdays</code></li>
        <li><code>How many days until Alex's birthday?</code>, <code>birthdays in the next 30 days</code>, <code>who is the oldest</code>, <code>younger than Alex</code> or <code>age difference between Alex and Sam</code></li>
        <li><code>sort females by age</code>, <code>order Japanese students by student ID</code>, <code>count students by country</code> or <code>gender distribution of class 51</code></li>
        <li><code>roommates of Alex</code>, <code>Alex's close friends</code>, <code>mutual friends of Alex and Sam</code>, <code>people connected to both Alex and Sam</code>, <code>Alex's friendship group</code> or <code>connections between Chess Club and Suggested group 1</code></li>
      </ul>
      <p>Age comparisons use complete birth dates. Birthday countdowns use the Shanghai calendar and include today. For February 29, the next birthday is the next February 29. Floor searches infer the floor from the last three or four digits in the room, such as A-253 on floor 2.</p>
      <p>Enter <code>compare Alex and Sam</code> or <code>compare Alex, Sam and Emma</code> for side-by-side cards with differences highlighted. Enter <code>/compare</code> to choose profiles. Use a unique name or the exact student ID if a name matches several people.</p>
    </section>
    <section id="help-profiles">
      <h2>Add or update profiles</h2>
      <p>Open a result and choose Edit profile to update its fields or photo. Enter a birthday as MM-DD and add the birth year when known. Enter up to 20 comma-separated nicknames in the Nicknames field. Use Add note to record a separate observation. Note authors and administrators can edit or delete individual notes.</p>
      <ul>
        <li><code>/add</code> opens a blank profile. <code>/add #name: Alex #room: A-253 #nicknames: Lex, A.J.</code> starts a command preview.</li>
        <li><code>/update Alex #room: A-254 #add nickname: AJ</code> appends a nickname. <code>#nicknames: Lex, AJ</code> replaces the list. Clear the field in Edit profile to remove all nicknames.</li>
        <li><code>/update Lex #note: Plays chess</code> appends a note. Use <code>#replace note: ID New text</code> or <code>#delete note: ID</code> with the Note ID shown next to editable notes.</li>
        <li><code>/update Alex #relationship: Sam #closeness: 4 #tags: Chess club</code> adds or updates one pair. Add <code>#description: Optional text</code> to describe it.</li>
      </ul>
      <p>Use a space before each <code>#field: value</code>. Press Enter to review the changes. If a name matches multiple profiles, choose the intended person. Choose Confirm to save.</p>
    </section>
    <section id="help-table">
      <h2>Edit the table</h2>
      <p>In Table, open Filters to combine profile filters. Select a column heading to sort and a row to open its profile. Choose Edit table to stage changes to the visible result set, including nicknames and appended notes.</p>
      <p>Paste a block of cells from a spreadsheet starting in the first destination cell. Tab moves across the row and Enter moves down. Use ＋ Row for a new person and Save changes to apply the whole draft together. If someone else saved while you were editing, copy your changes, cancel, and reopen the current record.</p>
    </section>
    <section id="help-network">
      <h2>Explore the network</h2>
      <p>Group overview suggests clusters from recorded friendships. Each colored area is a suggestion. Full network includes every profile. Individual focus shows a person's direct records and can expand one more recorded step. Choose a second person under Mutual connections with to see their common recorded links. Group focus isolates a suggested or manual group. Select a node to open its profile.</p>
      <p>Use Filters for minimum closeness, tags, year, class, country or gender. You can hide people without visible links and show only links between groups. Use 3D to rotate, pan or zoom. The People list also lets you search by nickname or ID and focus a person.</p>
      <p>Use ＋ Connection to record one closeness per pair and optional comma-separated tags. The levels are 1 acquaintances, 2 casual friends, 3 friends, 4 close friends and 5 very close friends. Open an existing connection to edit it. The person who recorded it or an administrator can remove it.</p>
      <p>Roommates share a recorded room value. Classmates share a recorded class and school year. Their derived links have no closeness. The directory reflects the maintainers’ observations and may omit real friendships. A missing link or group assignment does not tell you whether people know one another.</p>
      <p>Use ＋ Group to name a group and choose its members. Open it in Group focus to edit or remove it. People may belong to multiple manual groups.</p>
    </section>
    <section id="help-access">
      <h2>Accounts and access</h2>
      <p>Circle uses administrator-approved Supabase accounts. Ask an administrator if you need access. When username sign-in is enabled, enter your assigned username and the current Shanghai day’s password. Some deployments use email sign-in with a separate daily prompt. Sign out when using a shared device.</p>
      <p>Viewers can search and browse. Editors can save directory changes. Administrators can manage accounts, see phone numbers, remove profiles and moderate records.</p>
    </section>
  </article>`
