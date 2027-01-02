export const help = `
  <article class="circle-help" aria-labelledby="help-title">
    <h1 id="help-title">Circle Help</h1>
    <nav aria-label="Help topics">
      <a href="#help-search">Search</a><a href="#help-profiles">Profiles</a><a href="#help-table">Table</a>
      <a href="#help-network">Network</a><a href="#help-access">Accounts and access</a>
    </nav>
    <section id="help-search">
      <h2>Search and compare</h2>
      <p>Use the search bar in Cards. Enter a name, nickname, Chinese name or exact student ID. If several profiles match, choose one from the results or enter a unique student ID. Click a search result to open the profile. Click × on an applied filter to remove it.</p>
      <h3>Profile filters</h3>
      <ul>
        <li><code>male students in class 51</code>, <code>Japanese students from 2025</code> or <code>country:Japan year:2025</code></li>
        <li><code>female students living on the second floor</code>, <code>Thai students born in March</code> or <code>students in class 61 aged over 20</code></li>
        <li><code>female students taking Computer Science</code> or <code>gender:female major:"Computer Science"</code></li>
        <li><code>people without recorded birthdays</code>, <code>people without Chinese names</code>, <code>people with no nicknames</code> or <code>people without a complete birth date</code></li>
        <li><code>Japanese OR Thai AND class 61</code> or <code>female AND NOT Japanese</code></li>
      </ul>
      <p>Space-separated filters act like AND. AND is evaluated before OR. Use NOT with one filter at a time and quotes around multiword field values. Negating a field such as country matches a different recorded value. To find missing values, use a missing-information filter.</p>
      <h3>Rooms and floors</h3>
      <ul>
        <li><code>room 201</code>, <code>second floor</code>, <code>roommates of Alex</code> or <code>sort by room number</code></li>
        <li><code>count residents in room 201</code>, <code>count residents by room</code>, <code>count residents by floor</code> or <code>unoccupied rooms on the second floor</code></li>
      </ul>
      <p>The room inventory covers 01 through 24 on floors 1 through 6. Roommate and inventory searches use the number for those rooms and ignore building prefixes. Older room labels such as A-253 are searchable and count toward floor 2. Roommate searches use the full legacy label for such rooms. The occupancy report lists rooms with no recorded residents and reports how many profiles lack an inventory room.</p>
      <h3>Birthdays and ages</h3>
      <ul>
        <li><code>how many days until Alex's birthday?</code>, <code>birthdays today</code>, <code>birthdays tomorrow</code>, <code>birthdays this week</code>, <code>birthdays this month</code>, <code>birthdays next month</code> or <code>birthdays in the next 30 days</code></li>
        <li><code>sort profiles by upcoming birthday</code>, <code>count birthdays by month</code> or <code>month with the most birthdays</code></li>
        <li><code>birthdays between 12-20 and 03-02</code> for an annual range, or <code>birthdays between 2027-12-20 and 2028-03-02</code> for calendar occurrences</li>
        <li><code>average age overall</code>, <code>average age of class 61</code>, <code>average age by class</code> or <code>average age by country</code></li>
        <li><code>students between ages 20 and 22</code>, <code>people aged 19–20</code>, <code>who is the oldest</code>, <code>oldest in class 51</code>, <code>youngest among Japanese students</code>, <code>younger than Alex</code> or <code>age difference between Alex and Sam</code></li>
      </ul>
      <p>Dates use the Asia/Shanghai calendar. Weeks run Monday through Sunday. Date ranges include both endpoints, and the next N days includes today. February 29 birthdays occur in leap years. For age, a person born on February 29 advances to the next age on March 1 in other years. Age queries use complete, valid birth dates.</p>
      <h3>Recorded relationships and groups</h3>
      <ul>
        <li><code>classmates of Alex</code>, <code>Alex's close friends</code>, <code>mutual friends of Alex and Sam</code>, <code>people connected to both Alex and Sam</code>, <code>Alex's friendship group</code> or <code>connections between Chess Club and Suggested group 1</code></li>
        <li><code>top 10 most connected people</code>, <code>people with more than 2 connections</code>, <code>people with exactly 2 connections</code>, <code>people with fewer than 2 connections</code>, <code>average number of connections</code> or <code>isolated people with no recorded connections</code></li>
        <li><code>people with the most mutual friends</code>, <code>people belonging to multiple manual groups</code>, <code>largest manual friend group</code> or <code>largest suggested community</code></li>
        <li><code>people connecting two communities</code>, <code>people connecting the most communities</code> or <code>people connecting Suggested group 1 and Suggested group 2</code></li>
      </ul>
      <p>Connection counts use distinct recorded profile pairs. Room and class matches do not create friendship records. Mutual-friend rankings show the pairs that share the most recorded friends. Community bridge searches count a person's own suggested community and the distinct suggested communities reached by direct recorded ties. Manual groups can overlap. Missing records do not establish whether people know each other.</p>
      <h3>Counts, comparisons and ordering</h3>
      <ul>
        <li><code>count students by country</code>, <code>count students by gender</code>, <code>count students by year</code>, <code>count students by class</code>, <code>count students by major</code> or <code>count students by floor</code></li>
        <li><code>how many students are from Japan</code>, <code>gender distribution of class 51</code>, <code>most common country</code> or <code>least common major</code></li>
        <li><code>compare class 51 and class 61</code> or <code>compare countries Japan and Thailand</code></li>
        <li><code>compare average ages of countries Japan and Thailand</code>, <code>compare gender distributions of class 51 and class 61</code>, <code>compare connection counts of class 51 and class 61</code> or <code>compare community membership of class 51 and class 61</code></li>
        <li><code>sort females by age</code>, <code>sort profiles by name</code> or <code>order Japanese students by student ID</code></li>
      </ul>
      <p>For side-by-side profile cards, enter <code>compare Alex and Sam</code> or <code>compare Alex, Sam and Emma</code>. Enter <code>/compare</code> to choose profiles.</p>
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
      <p>Use Filters to narrow the list. Drag headings or use Columns to reorder, resize, hide or restore fields. This browser remembers each account’s layout. Administrators can create shared text, number and date fields. Everyone can read them. Keep private numbers in Phone.</p>
      <p>Each heading you sort becomes first priority. Select it again to reverse direction. The numbered buttons remove individual sorts. Unknowns come last. Age requires a complete birth date.</p>
      <p>Choose Edit table. Arrow keys select cells. Type to replace, or double-click or press F2 to edit. Escape undoes the current edit. Enter moves down and Tab moves across, saving changes. Hold Shift to go back. Mouse edits can also be saved together. Cancel discards unsaved changes.</p>
      <p>For a batch, use ＋ Row, paste a rectangle from a spreadsheet or select rows and use Fill selected. Review the amber cells and use Save changes once. Filters use saved values, and hidden edits are included. Red marks a rejected draft. For a conflict, copy your edits, cancel, and reopen the current record.</p>
      <p>Administrators can select profiles in viewing mode and move them to Trash. Records, student IDs and related data are retained indefinitely. Restore them from Trash. Deleting a shared column permanently removes its values even for profiles in Trash.</p>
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
      <p>Circle uses administrator-approved Supabase accounts. Ask an administrator if you need access. When username sign-in is enabled, enter your assigned username, personal account password, and the current Shanghai day’s shared password. Some deployments use email sign-in with a separate daily prompt. Sign out when using a shared device.</p>
      <p>Viewers can search and browse. Editors can save directory changes. Administrators can manage accounts, see phone numbers, remove profiles and moderate records.</p>
    </section>
  </article>`
