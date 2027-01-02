import test from 'node:test'
import assert from 'node:assert/strict'
import { structuredSearch } from '../../web/src/search.mjs'
import { profileSearch } from '../../web/src/search-profiles.mjs'
import { roomInventory, roomNumber, floorFromRoom } from '../../web/src/search-rooms.mjs'
import { derivedConnections } from '../../web/src/social.mjs'
import { shanghaiDay } from '../../web/src/search-dates.mjs'

const people = [
  { id: 'a', name: 'Cypress Moon', cn: '小月', sid: '007-A', nicknames: 'Cy, C.M.', gender: 'male', country: 'Japan',
    year: '2025', group: '51', major: 'Mechanical Engineering', room: 'A-201', birthday: '03-02', birthYear: '2003' },
  { id: 'b', name: 'Harbor Reed', sid: '008', nicknames: 'Cy', gender: 'female', country: 'Thailand',
    year: '2026', group: '61', major: 'Computer Science', room: 'B-201', birthday: '03-03', birthYear: '2002' },
  { id: 'c', name: 'Maple Cloud', sid: '009', gender: '女', country: 'Japan',
    year: '2025', group: '51', major: 'CS', room: '224', birthday: '02-29', birthYear: '2004' },
  { id: 'd', name: 'Willow Star', gender: 'female', country: 'Thailand', year: '2025', group: '61',
    major: 'Civil Engineering', room: '101', birthday: '03-30' },
  { id: 'e', name: 'Indigo Shore', country: 'United States', group: '61', room: '624', birthday: '12-31', birthYear: '2005' },
  { id: 'f', name: 'Pine Vale', country: 'United States', room: 'A-253', birthday: '01-01', birthYear: '2006' },
  { id: 'g', name: 'Rowan Bell', group: '201', room: '201 / 202' },
  { id: 'h', name: 'Alder Brook', year: '2028', birthday: '04-01', birthYear: '2028' },
]
const link = (a, b, level = 5, tags = []) => ({ a, b, legacyLevel: level, tags: tags.includes('Conflict') ? tags : ['Friend', ...tags] })
const links = [
  link('a', 'b', 5, ['Chess', 'Study']), link('b', 'a', 4, ['Travel']),
  link('a', 'c'), link('b', 'c'), link('d', 'e'), link('d', 'f'), link('e', 'f'),
  link('c', 'd', 2), link('h', 'c', 1, ['Conflict']),
  ...derivedConnections(people, 'Classmates'),
]
const groups = [
  { id: 'study', name: 'Study Club', members: ['a', 'b', 'c', 'd'] },
  { id: 'chess', name: 'Chess Club', members: ['b', 'd'] },
]
const now = new Date('2025-03-01T17:00:00Z')
const search = (query, overrides = {}) => structuredSearch(query, { people, links, groups, now, ...overrides })
const profile = query => profileSearch(query, people, shanghaiDay(now))
const ids = rows => rows.map(row => row.id)
const results = query => {
  const filter = profile(query)
  assert.ok(!filter.message, filter.message)
  return ids(people.filter(filter.test))
}

test('profile filters require matching fields and combine natural variants', () => {
  const examples = [
    ['Male students in class 51.', ['a']],
    ['Japanese students from 2025', ['a', 'c']],
    ['country:Japan year:2025', ['a', 'c']],
    ['Female students living on the second floor', ['b', 'c']],
    ['Thai students born in March', ['b', 'd']],
    ['Students in class 61 aged over 20', ['b']],
    ['Students between ages 20 and 22', ['a', 'b', 'c']],
    ['people aged 19–20', ['e', 'f']],
    ['People without recorded birthdays', ['g']],
    ['People without Chinese names', ['b', 'c', 'd', 'e', 'f', 'g', 'h']],
    ['People with no nicknames', ['c', 'd', 'e', 'f', 'g', 'h']],
    ['People without a complete birth date', ['d', 'g', 'h']],
    ['country:"United States" AND class 61', ['e']],
    ['Female students taking Computer Science', ['b', 'c']],
    ['gender:female major:"Computer Science"', ['b', 'c']],
    ['nationality:Japanese AND school year:2025', ['a', 'c']],
    ['class 999', []],
    ['gender:male major:"Fictional Studies"', []],
  ]
  for (const [query, expected] of examples) assert.deepEqual(results(query), expected, query)
})

test('boolean clauses honor AND before OR, scope negation and allow filters to be removed', () => {
  assert.deepEqual(results('Japanese OR Thai AND class 61'), ['a', 'b', 'c', 'd'])
  assert.deepEqual(results('female AND NOT Japanese'), ['b', 'd'])
  assert.deepEqual(results('male OR NOT Japan'), ['a', 'b', 'd', 'e', 'f'])
  assert.deepEqual(results('NOT missing birthdays'), ['a', 'b', 'c', 'd', 'e', 'f', 'h'])
  assert.deepEqual(results('NOT room 201'), ['c', 'd', 'e', 'f'])
  assert.deepEqual(results('major:"Fictional Art and Design" OR class 51'), ['a', 'c'])
  const engineering = profileSearch('Electrical and Electronics Engineering', [
    { id: 'fixture', major: 'Electrical Engineering' },
  ])
  assert.ok(engineering.test({ id: 'fixture' }))
  const chips = profile('female AND NOT Japanese OR class 201').chips
  assert.deepEqual(results(chips.find(chip => chip.label === 'NOT Japan').query), ['b', 'c', 'd', 'g'])
  assert.deepEqual(results(chips.find(chip => chip.label === 'OR Class 201').query), ['b', 'd'])
  assert.deepEqual(results('NOT female Thai'), [])
  assert.deepEqual(results('(male OR female) AND Japanese'), ['a','c'])
  for (const query of ['female OR', 'AND male', 'male NOT', 'female AND AND male',
    'country:"Japan', 'female AND unknownword'])
    assert.ok(profile(query).message, query)
})

test('room and floor queries preserve legacy room lookup and use a fixed inventory for occupancy', () => {
  assert.equal(roomInventory.length, 144)
  assert.equal(new Set(roomInventory).size, 144)
  assert.deepEqual(roomInventory.slice(0, 25), [...Array.from({ length: 24 }, (_, index) => 101 + index), 201])
  assert.equal(roomInventory.at(-1), 624)
  assert.equal(roomNumber('A-201'), 201)
  assert.equal(roomNumber('B-201b'), 201)
  assert.equal(floorFromRoom('Dorm 9 / 253b'), 2)
  assert.equal(roomNumber('1011'), null)
  assert.equal(roomNumber('201 / 202'), null)
  assert.deepEqual(results('room 201'), ['a', 'b'])
  assert.deepEqual(results('room A-201'), ['a', 'b'])
  assert.deepEqual(results('room 253'), ['f'])
  assert.deepEqual(results('second floor'), ['a', 'b', 'c', 'f'])
  assert.match(profile('201').message, /room and a class/)
  for (const query of ['room 625', 'room 100', 'room -201', 'floor 0', 'floor 7', 'seventh floor'])
    assert.ok(profile(query).message, query)
  assert.deepEqual(ids(search('roommates of 007-A').people), ['b'])
  assert.deepEqual(ids(search('classmates of Cypress Moon').people), ['c'])
  assert.match(search('roommates of Rowan Bell').message, /unambiguous room/)
  assert.deepEqual(ids(search('sort by room number').people), ['d', 'a', 'b', 'c', 'f', 'e', 'g', 'h'])
  assert.deepEqual(ids(search('count residents in room 201').people), ['a', 'b'])
  assert.equal(search('count residents by room').counts[1].value, 2)
  assert.deepEqual(search('count residents by floor').counts.map(row => row.label), ['1', '2', '6', 'Not recorded'])
  const report = search('unoccupied rooms on the second floor')
  assert.match(report.message, /22 rooms without recorded residents.*3 profiles/)
  assert.equal(report.table.rows[0][1].split(', ')[0], '202')
  assert.ok(!report.table.rows[0][1].split(', ').includes('224'))
  assert.match(search('unoccupied rooms', { people: [] }).message, /^144 rooms without recorded residents/)
})

test('Shanghai birthday periods include calendar boundaries and preserve leap-day occurrences', () => {
  assert.deepEqual(ids(search('birthdays today').people), ['a'])
  assert.deepEqual(ids(search('birthdays tomorrow').people), ['b'])
  assert.deepEqual(ids(search('Who has a birthday tomorrow?').people), ['b'])
  assert.deepEqual(ids(search('people with birthdays this month').people), ['a', 'b', 'd'])
  assert.deepEqual(ids(search('birthdays this week').people), ['a'])
  assert.deepEqual(ids(search('birthdays this week', { now: new Date('2025-03-02T16:00:00Z') }).people), ['b'])
  assert.deepEqual(ids(search('birthdays this month').people), ['a', 'b', 'd'])
  assert.deepEqual(ids(search('birthdays next month').people), ['h'])
  assert.deepEqual(ids(search('birthdays in the next 1 day').people), ['a', 'b'])
  assert.deepEqual(ids(search('birthdays in the next 0 days').people), ['a'])
  assert.deepEqual(ids(search('birthdays in the next 0 days', { now: new Date('2025-03-01T15:59:59Z') }).people), [])
  assert.deepEqual(ids(search('birthdays next month', { now: new Date('2025-12-01T00:00:00Z') }).people), ['f'])
  assert.deepEqual(ids(search('birthdays today', { now: new Date('2028-02-28T16:00:00Z') }).people), ['c'])
  assert.deepEqual(ids(search('birthdays today', { now: new Date('2027-02-28T16:00:00Z') }).people), [])
  assert.match(search("When is 009's birthday?").message, /1094 days/)
  assert.match(search('birthdays in the next 367 days').message, /0–366/)
  assert.match(search('birthdays in the next -1 day').message, /0–366/)
})

test('birthday ranges, distribution, sorting and complete-date ages', () => {
  assert.deepEqual(ids(search('birthdays between 12-20 and 03-02').people), ['e', 'f', 'c', 'a'])
  assert.deepEqual(ids(search('birthdays between 2027-12-20 and 2028-03-02').people), ['e', 'f', 'c', 'a'])
  assert.deepEqual(ids(search('birthdays between 2026-12-20 and 2027-03-02').people), ['e', 'f', 'a'])
  assert.match(search('birthdays between 02-30 and 03-15').message, /valid/)
  assert.match(search('birthdays between 2028-03-02 and 2028-02-29').message, /chronological/)
  assert.equal(search('count birthdays by month').counts.find(row => row.label === 'February').value, 1)
  assert.equal(search('birthday distribution').counts.at(-1).label, 'Not recorded')
  assert.deepEqual(search('month with the most birthdays').counts, [{ label: 'March', value: 3 }])
  assert.deepEqual(ids(search('sort profiles by upcoming birthday').people), ['a', 'b', 'd', 'h', 'e', 'f', 'c', 'g'])
  assert.deepEqual(ids(search('sort class 51 by upcoming birthday').people), ['a', 'c'])
  assert.deepEqual(ids(search('oldest in class 51').people), ['a'])
  assert.deepEqual(ids(search('youngest among Japanese students').people), ['c'])
  assert.match(search('average age overall').message, /years/)
  assert.match(search('average age of class 61').message, /20.5 years · 2 of 3/)
  assert.deepEqual(search('average age by class').table.rows.map(row => row[0]), ['51', '61', 'Not recorded'])
  assert.deepEqual(search('average age by country').table.rows[0], ['Japan', '21.5', 2])
  assert.match(search('average age of class 999').message, /No complete birth dates/)
  assert.equal(search('oldest in class 51').chips[0].query, 'oldest')
  assert.match(profile('age 30–18').message, /ascending/)
  assert.match(profile('age -2').message, /nonnegative/)
  assert.match(profile('age 20.5').message, /whole age/)
})

test('recorded degrees, mutual friendships, manual groups and suggested communities are distinct', () => {
  assert.deepEqual(ids(search('top 10 most connected people').people), ['c', 'd', 'a', 'b', 'e', 'f', 'h'])
  assert.deepEqual(ids(search('people with more than 2 connections').people), ['c', 'd'])
  assert.deepEqual(ids(search('people with exactly 2 connections').people), ['a', 'b', 'e', 'f'])
  assert.deepEqual(ids(search('people with fewer than 2 connections').people), ['h', 'g'])
  assert.deepEqual(ids(search('isolated people with no recorded connections').people), ['g'])
  assert.match(search('average number of connections').message, /2.0 across 8 profiles/)
  assert.ok(search('people with the most mutual friends').table.rows.every(row => row[2] === 1))
  assert.deepEqual(ids(search('people belonging to multiple manual groups').people), ['b', 'd'])
  assert.deepEqual(search('largest manual friend group').groups.map(group => group.name), ['Study Club'])
  assert.deepEqual(search('largest suggested community').groups.map(group => group.members), [['a', 'b', 'c'], ['d', 'e', 'f']])
  assert.deepEqual(ids(search('people connecting two communities').people), ['c', 'd'])
  assert.deepEqual(ids(search('people connecting the most communities').people), ['c', 'd'])
  assert.deepEqual(ids(search('people connecting Suggested group 1 and Suggested group 2').people), ['c', 'd'])
  assert.match(search('people with exactly -1 connections').message, /nonnegative/)
  assert.match(search('top 0 most connected people').message, /1 through 100/)
  assert.deepEqual(search('people with exactly 1 connection', { links: derivedConnections(people, 'Classmates') }).people, [])
})

test('counts and comparisons present known data and include meaningful empty results', () => {
  for (const [dimension, label] of [['country', 'Country'], ['gender', 'Gender'], ['year', 'School year'],
    ['class', 'Class'], ['major', 'Major'], ['floor', 'Floor']]) {
    const result = search('count students by ' + dimension)
    assert.match(result.message, new RegExp(label))
    assert.equal(result.counts.reduce((sum, row) => sum + row.value, 0), 8)
  }
  assert.deepEqual(search('gender distribution of class 51').counts.map(row => row.label), ['female', 'male'])
  assert.deepEqual(search('most common country').counts.map(row => row.label), ['Japan', 'Thailand', 'United States'])
  assert.deepEqual(search('least common major').counts.map(row => row.label), ['Civil Engineering', 'Mechanical Engineering'])
  assert.deepEqual(ids(search('how many students are from Japan').people), ['a', 'c'])
  assert.deepEqual(ids(search('how many students are from 2025').people), ['a', 'c', 'd'])
  assert.deepEqual(search('count students by country in class 999').counts, [])
  const compared = search('compare class 51 and class 61').table
  assert.deepEqual(compared.headers, ['Measure', 'Class 51', 'Class 61'])
  assert.deepEqual(compared.rows[0], ['Profiles', 2, 3])
  assert.deepEqual(compared.rows.find(row => row[0] === 'Distinct recorded connections involving these profiles'), [
    'Distinct recorded connections involving these profiles', 5, 6,
  ])
  assert.deepEqual(search('compare countries Japan and Thailand').table.rows[0], ['Profiles', 2, 2])
  assert.deepEqual(search('compare average ages of countries Japan and Thailand').table.rows[1], ['Average age (years)', '21.5', '22.0'])
  assert.ok(search('compare gender distributions of class 51 and class 61').table.rows[1][1].includes('%'))
  assert.ok(search('compare connection counts of class 51 and class 61').table.rows[1][0].includes('recorded connections'))
  assert.deepEqual(search('compare community membership of class 51 and class 61').table.rows[1], [
    'Profiles in at least one manual group', 2, 2,
  ])
  assert.deepEqual(search('compare countries "Bosnia and Herzegovina" and Japan').table.rows[0], ['Profiles', 0, 2])
  assert.match(search('compare class 51 and country Japan').message, /two classes or two countries/)
})

test('name and nickname collisions offer profile choices and unsupported requests explain the problem', () => {
  assert.equal(search('007-A'), null)
  assert.equal(search('小月'), null)
  assert.equal(search('C.M.'), null)
  assert.deepEqual(ids(search('Cy').people), ['a', 'b'])
  assert.deepEqual(ids(search('roommates of Cy').people), ['a', 'b'])
  assert.match(search('birthday for C.M.').message, /birthday today/)
  assert.deepEqual(ids(search('mutual friends of "Cypress Moon" and 008').people), ['c'])
  assert.match(search('roommates of Unknown Name').message, /No profile matches/)
  assert.match(search('where did everyone live last year').message, /could not interpret/)
  assert.match(profile('Thai students who play fictional volleyball').message, /No recognized criteria.*volleyball/)
})
