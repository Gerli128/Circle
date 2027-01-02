# Cards command reference

All signed-in Circle members can search and compare. Cards updates as you type. Brackets below denote optional arguments. Use double quotes around multiword field values. The Help tab also lists the existing calendar, room, statistics and network questions.

| Input | Meaning |
| --- | --- |
| `target` or `/view target` | Show a profile summary. Use an exact English or Chinese name, nickname or case-sensitive student ID. Choose among duplicate results. |
| `/compare [target, target [, target]]` | Compare two or three profiles. Omit the arguments for a picker. Plain `compare` also accepts cohort questions such as `compare class 62 and class 63`. |
| `[/search] expression [sort by key [direction] [then key [direction] …]]` | Filter and order profiles. A sort can stand alone or precede the expression. Examples include `sort females by age`, `class 62 sort age` and `ascending age female`. |
| `/add [#name: value #field: value …]` | Editors and administrators can open a blank form or preview a new profile. Supply a name to create it. |
| `/edit target` | Open the profile editor with edit access. Save explicitly. |
| `/update target #field: value …` | Editors and administrators can preview one or more changes. Equivalent prefixes include `/edit target` and `#target`. Use a space before each #. Confirm to write or close to cancel. |
| `/delete target` or `/delete where expression` | Administrators can preview exact targets or explicit filters. Review each ID and confirm. Multiple profiles require a second confirmation. Example `/delete where class:62 AND year:2026`. |
| `/restore target` | Administrators can preview one Trash entry and confirm recovery. Trash exposes its display name, student ID and UUID for lookup. |

Deletion and restoration also accept a full profile UUID. Ambiguous selectors stop before preview. Restore retains related records. No permanent deletion command exists. A stale revision requires a new review. Expiry discards previews and drafts. Sign in again to check the result of a submission interrupted by expiry.

## Filter grammar

```text
expression  = conjunction (OR conjunction)*
conjunction = unary ([AND] unary)*
unary       = NOT unary | "(" expression ")" | condition
condition   = field ":" value | field value | recognized keyword | range | missing-field
```

Operators ignore case. Parentheses take priority, then NOT, AND and OR. Spaces between conditions imply AND. A leading list of country alternatives at the start of a scope shares an immediately following entry cohort. Thus `Indo OR Thai AND class of 2026` means `(Indo OR Thai) AND school year 2026`. Use `Indo OR (Thai AND year:2026)` for the other reading. An ordinary class identifier keeps the usual precedence. `Indo Thai` requires both countries, so it yields a conflict and no matches. Missing field values do not become known through negation. Try `missing birthday` or `without Chinese names`.

| Fields | Values and aliases |
| --- | --- |
| English name, Chinese name, nickname, student ID | Exact field values. `name` searches across identity fields. Chinese aliases include 英文名, 中文名 and 昵称. |
| Country, nationality, 国籍 | Indo, Indonesian, Indonesia and 印尼 match Indonesia. Thai, Thailand and 泰国 match Thailand. Other established demonyms remain available. |
| Gender, 性别, domestic | Female includes F, women and 女. Male includes M, men and 男. Domestic uses the recorded status. |
| School year, year, cohort, entry cohort, 入学年份 | Entry year, also expressed as `class of 2026`. |
| Class, 班级 | Class identifier such as 62 or K1, independent of entry year. |
| Major, 专业, track, academic track, 方向 | A bare subject matches either field. Use `track:ME` or `major:"Mechanical Engineering"` for a single field. ME, Mech and 机械工程 refer to Mechanical Engineering. EE covers Electrical and Electronic Engineering, CE Civil Engineering, CS Computer Science and DS Data Science. Bare lowercase me is a pronoun. |
| Room, floor | Room labels and numeric rooms use the existing building and inventory rules. Floors run from 1 through 6. |
| Birth year, 出生年份, birthday, 生日, age | Four-digit birth year, MM-DD or month, and completed years on the Shanghai calendar. Age requires a complete valid birth date. Examples include `age >= 20` and `age 19–22`. |
| Phone | Administrator only. |
| `custom "Column label":value` | Shared fields resolve against the current snapshot by label. Quote text with spaces. Numbers use decimal notation and dates use YYYY-MM-DD. |

## Order and limits

Without an explicit order, Cards lists ordinary filter results by name ascending. Use the English field names above for sorting, including nicknames, or `custom "Column label"`. Floor is filter-only. Room uses the table value, while room number orders the extracted numeric part. The existing upcoming birthday command orders by the next occurrence. Use `sort by birthday` for calendar MM-DD order.

The first key is primary. Use `then` for each tie-breaker, for example `sort by country then age desc then name`. Directions can precede or follow the key. Ascending is the default for text, numbers, years and dates. Use ascending/asc, descending/desc, chronological/earliest or latest. Youngest and oldest imply age ascending and descending in sorts. The existing standalone oldest and youngest questions return only the extreme birthdays. Missing sort values come last in both directions and ascending profile UUID resolves remaining ties.

The parser recognizes a bounded grammar. Use explicit field labels to distinguish class, room, cohort and subject. Quote values containing operator words or punctuation. Bare directory keywords retain live prefix matching, and exact profile lookups take priority. Bulk deletion rejects unresolved text, including free-text prefixes. Use at most 256 filter terms, operators and parentheses combined. Use one command at a time. Arbitrary translations, unrestricted prose, general arithmetic, arbitrary custom-field ranges, chained writes and bulk restore are unsupported. Conflict hints cover incompatible equalities in conjunctions. A more complex unsatisfiable expression can return zero results without a conflict hint.

## Write fields

Use name, Chinese name, student ID, nicknames, country, gender, domestic, school year, class, room, birthday, birth year, major, track or administrator-only phone. An ID on an update identifies the target. Use the editor to change IDs, clear fields, set shared fields or upload photos. `#add nickname: value` appends and `#nicknames: value, value` replaces. Plain add and update also work.

Use one note action per update. Append with `#note: text`, replace with `#replace note: ID text` or remove with `#delete note: ID`. Only authors with edit access and administrators can modify existing notes.

## Recorded connections

Use a unique student ID for each existing profile. Exact names and nicknames also work. Resolve ambiguous matches before reviewing the change. Each command requires confirmation by an editor or administrator.

| Example | Effect after confirmation |
| --- | --- |
| `/update 001 #relationship: 002 #labels: Friend` | Create one connection or add Friend to it. |
| `/update 002 #relationship: 001 #labels: Roommate, Conflict` | Add both labels to the same pair in reverse order. |
| `/update 001 #relationship: 002 #remove labels: Roommate` | Keep Friend, Conflict and the current notes. |
| `/update 001 #relationship: 002 #description: Former roommates` | Replace only the connection notes. |

Choose Friend, Acquaintance, Roommate, Partner, Ex-partner, Family or Conflict. Labels ignore case. The alias `#tags` accepts the same list. Duplicate labels, unknown types, missing removals and `#closeness` are rejected. Add and remove in separate commands or replace the selection in Network. A profile `#note` stays separate from connection notes.

In Network choose Full network → Inspect visible connections, then select the pair. Edit labels, clear notes or use Remove and confirm. Only an administrator or the original author with editing access can remove a whole connection. A connection needs at least one label when saved. Classify a legacy record only when its meaning is known. If a save conflicts, keep a copy of the draft, close it to load the latest version and review the pair again.

The type filter matches **any** checked label (OR). Reset filters clears it. Find a person and People include profiles without recorded links. Group overview uses explicit Friend records. Roommate and classmate questions still compare profile fields, independently of the recorded Roommate label. For recorded roommates, focus the person and filter by Roommate. Close, very close and casual friend questions require an explicit Friend label and the corresponding historical score. No search creates a link.
