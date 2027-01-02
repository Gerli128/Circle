export const help = `
  <article class="circle-help" aria-labelledby="help-title">
    <h1 id="help-title">Circle Help</h1>
    <nav aria-label="Help topics">
      <a href="#help-search">Search</a><a href="#help-profiles">Profiles</a><a href="#help-table">Table</a>
      <a href="#help-network">Network</a><a href="#help-access">Accounts and access</a>
    </nav>
    <section id="help-search">
      <h2>Command reference</h2>
      <p>In Cards, brackets mark optional arguments. All signed-in members can read. Type a query for live results. Press Enter to review writes. Close cancels a preview.</p>
      <ul>
        <li><code>/view target</code> or a bare target opens a summary. Use an exact English or Chinese name, nickname or case-sensitive student ID. Choose among duplicates.</li>
        <li><code>/compare [target, target [, target]]</code> compares two or three profiles. Omit targets for the picker. Plain <code>compare</code> also accepts groups below.</li>
        <li><code>[/search] filters [sort by field [direction] [then field …]]</code>. Either filters or sorting can stand alone. Use × to remove a filter when available.</li>
      </ul>
      <h3>Filters</h3>
      <p>Write <code>field:value</code> or <code>field value</code>. Quote multiword values. Fields include English name, Chinese name, nickname, student ID, country (nationality), gender, domestic, school year (entry cohort), class, track, major, room, floor, birthday (month or MM-DD), birth year and age. Phone requires administrator access. For shared fields use <code>custom "Exam score":12</code>. Use exact text, a decimal or YYYY-MM-DD according to type.</p>
      <p>Use <code>age over 20</code>, <code>age 19–22</code> or <code>missing birthday</code>. Missing values stay unknown under NOT. Parentheses bind first, then NOT, AND, OR. Adjacent filters mean AND. A leading country list joined by OR shares an immediately following school year. <code>Indo or Thai and class of 2026</code> means <code>(Indonesia OR Thailand) AND school year 2026</code>. Write <code>Indo OR (Thai AND year 2026)</code> for the other scope. <code>class 62</code> matches a class identifier.</p>
      <p>Indo, Indonesian and 印尼 mean Indonesia. Thai and 泰国 mean Thailand. Female includes women and 女, male includes men and 男. Bare subjects search major or track. ME (uppercase), Mech and 机械工程 mean Mechanical Engineering. EE means Electrical or Electronic Engineering, CE Civil Engineering, CS Computer Science and DS Data Science. Use <code>track:ME</code> or <code>major:CS</code> to restrict the field.</p>
      <h3>Sorting</h3>
      <p>Default order is name ascending. Sort on the fields above except floor. Use nicknames for the nickname column. All keys default to ascending (A–Z, low to high, earlier first). Use asc, ascending, desc or descending before or after a key. Youngest and oldest imply age. Earliest, latest and chronological apply to years and dates. Missing values come last, then profile ID breaks ties. First key wins. Try <code>sort females by age desc then name</code> or <code>ascending age class 62</code>.</p>
      <h3>Trash · administrators only</h3>
      <p><code>/delete target</code> and <code>/restore target</code> accept a unique exact target or profile UUID. Trash has only display name, student ID and UUID for lookup. Use <code>/delete where class:62 AND year:2026</code> for a filtered selection. Review every listed profile and confirm. Multiple profiles require a second confirmation. Restore from Trash at any time.</p>
      <details><summary>Calendar, room, statistics and network questions</summary>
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
      </details>
    </section>
    <section id="help-profiles">
      <h2>Add or update · editors and administrators</h2>
      <p><code>/add [#name: value #field: value …]</code> opens a form or previews creation. <code>/edit target</code> opens the form. Use <code>/update target #field: value …</code>, <code>/edit target #field: value …</code> or <code>#target #field: value …</code> to preview changes. Use Save in forms or Confirm in previews.</p>
      <p>Fields are name, Chinese name, nicknames, student ID (create or identify), room, school year, class, gender, country, domestic, birthday, birth year, major, track and administrator-only phone. Use forms for shared fields and clearing values.</p>
      <p>Open a result and choose Edit profile to update its fields or photo. Enter a birthday as MM-DD and add the birth year when known. Enter up to 20 comma-separated nicknames in the Nicknames field. Use Add note to record a separate observation. Note authors and administrators can edit or delete individual notes.</p>
      <ul>
        <li><code>/add</code> opens a blank profile. <code>/add #name: Alex #room: A-253 #nicknames: Lex, A.J.</code> starts a command preview.</li>
        <li><code>/update Alex #room: A-254 #add nickname: AJ</code> appends a nickname. <code>#nicknames: Lex, AJ</code> replaces the list. Clear the field in Edit profile to remove all nicknames.</li>
        <li><code>/update Lex #note: Plays chess</code> appends a note. Use <code>#replace note: ID New text</code> or <code>#delete note: ID</code> with the Note ID shown next to editable notes.</li>
        <li><code>/update Alex #relationship: Sam #labels: Friend, Roommate</code> adds labels. Use <code>#remove labels: Roommate</code> to remove one or <code>#description: Met in class</code> to edit connection notes. Review before confirming.</li>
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
      <p>Use Filters for relationship labels (match any), year, class, country or gender. You can hide people without visible links and show only links between groups. Use 3D to rotate, pan or zoom. The People list also lets you search by nickname or ID and focus a person.</p>
      <p>Use ＋ Connection to record Friend, Acquaintance, Roommate, Partner, Ex-partner, Family or Conflict. Choose all that apply. Open Inspect visible connections to review notes or change labels. Only the author with editing access or an administrator can confirm removal of the whole pair.</p>
      <p>Roommate and classmate searches compare profile fields. They never add links to the graph. Only explicit Friend labels count toward suggested groups. Close or casual friend queries further require a legacy score. A missing link means no connection was recorded.</p>
      <p>Use ＋ Group to name a group and choose its members. Open it in Group focus to edit or remove it. People may belong to multiple manual groups.</p>
    </section>
    <section id="help-access">
      <h2>Accounts and access</h2>
      <p>Circle uses administrator-approved Supabase accounts. Ask an administrator if you need access. When username sign-in is enabled, enter your assigned username, personal account password, and the current Shanghai day’s shared password. Some deployments use email sign-in with a separate daily prompt. Sign out when using a shared device.</p>
      <p>Viewers can search and browse. Editors can save directory changes. Administrators can manage accounts, see phone numbers, remove profiles and moderate records.</p>
    </section>
  </article>`
