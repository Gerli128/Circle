import test from 'node:test'
import assert from 'node:assert/strict'
import { directoryChanges, fromSnapshot } from '../../web/src/directory-data.mjs'
import { filterProfileWords, floorFromRoom, structuredSearch, takeFloorCriteria } from '../../web/src/search.mjs'
import { derivedConnections, networkView, suggestGroups } from '../../web/src/social.mjs'
import { exactPeople } from '../../web/src/validation.mjs'

const people = [
  { id:'a', name:'Alex', nicknames:'Lex, A.J.', sid:'007', birthday:'03-02', birthYear:'2003', country:'Japan', year:'2025', group:'61', room:'A-253' },
  { id:'b', name:'Sam', nicknames:'Alex', sid:'008', birthday:'02-29', birthYear:'2004', country:'Japan', year:'2025', group:'61', room:'A-253' },
  { id:'c', name:'Emma', birthday:'03-20', birthYear:'2005', country:'Thailand', year:'2026', group:'61', room:'B-253' },
  { id:'d', name:'Rin', birthday:'03-05' },
  { id:'e', name:'Taylor' },
  { id:'f', name:'Jules' },
  { id:'g', name:'No ties', room:'A-253' },
]
const tie = (a, b, level, tags = []) => ({ a, b, legacyLevel: level, tags: tags.includes('Conflict') ? tags : ['Friend', ...tags] })
const links = [
  tie('a','b',5,['Chess']), tie('a','c',5,['Chess','Study']), tie('b','c',5),
  tie('d','e',5), tie('d','f',5), tie('e','f',5),
  tie('c','d',2),
]
const groups = [{ id:'m1',name:'Chess Club',members:['a','b','c'],description:'' },
  { id:'m2',name:'Math Club',members:['c','d'],description:'' }]
const state = { mode:'full',level:1,type:'',attributes:{},second:false,hideIsolates:false,between:false }
const now = new Date('2025-03-01T17:00:00Z')
const ids = rows => rows.map(p => p.id)

test('group suggestions separate two strong triangles and exclude profile-only ties and isolates', () => {
  const suggested = suggestGroups(people, links)
  assert.deepEqual(suggested.map(group => group.members), [['a','b','c'], ['d','e','f']])
  assert.deepEqual(suggestGroups([...people].reverse(), [...links].reverse()), suggested)
  assert.deepEqual(suggestGroups(people, [tie('a','b',5,['Conflict']), ...derivedConnections(people,'Roommates')]), [])
  assert.deepEqual(derivedConnections(people,'Classmates').map(link => [link.a,link.b]), [['a','b']])
  assert.equal(networkView(people, links, groups, suggested, state).people.length, 7)
  assert.equal(networkView(people, links, groups, suggested, { ...state, mode:'overview' }).people.length, 6)
  const crossings = networkView(people, links, groups, suggested, { ...state, between:true, hideIsolates:true })
  assert.deepEqual(ids(crossings.people), ['c','d'])
  assert.equal(crossings.links[0].crossing, true)
  const focused = networkView(people, links, groups, suggested, { ...state, mode:'person', selected:'a', mutual:'b' })
  assert.deepEqual(ids(focused.people), ['a','b','c'])
  assert.deepEqual([...focused.direct], ['c'])
  const room = networkView(people, links, groups, suggested, { ...state, types:['Roommate'] })
  assert.deepEqual(room.links, [])
  assert.equal(derivedConnections(people,'Roommates').length, 3)
})

test('structured queries resolve aliases, dates, limits, groups and ambiguous names', () => {
  const search = raw => structuredSearch(raw, {
    people, links, groups, now, filter: criteria => criteria === 'country:"Thailand"' ? [people[2]]
      : criteria === 'class 61' ? people.slice(0,3) : null,
  })
  assert.match(search('How many days until Lex’s birthday?').message, /birthday today/)
  assert.match(search("When is 008's birthday?").message, /1094 days/)
  assert.deepEqual(ids(search('Whose birthdays are coming up in the next 30 days?').people), ['a','d','c'])
  assert.deepEqual(ids(search('Who is the oldest?').people), ['a'])
  assert.deepEqual(ids(search('Who is younger than Lex?').people), ['b','c'])
  assert.match(search('Age difference between Lex and 008').message, /364 days/)
  assert.match(search('Show Alex’s close friends').message, /Several profiles match/)
  assert.deepEqual(ids(search('Who is Lex roommates with?').people), ['b','g'])
  assert.deepEqual(ids(search('Mutual friends of Lex and 008').people), ['c'])
  assert.deepEqual(ids(search("Show Lex's friendship group").people), ['a','b','c'])
  assert.equal(search('Show connections between Chess Club and Suggested group 2').connections.length, 1)
  assert.deepEqual(search('Count students by country').counts[0], { label:'Not recorded',value:4 })
  assert.equal(search('How many students are from Thailand?').people[0].id, 'c')
  assert.equal(search('What is the gender distribution of class 61?').counts[0].value, 3)
  assert.equal(floorFromRoom('Dorm 9 / 253b'), 2)
  assert.equal(floorFromRoom('Dorm 2'), null)
  assert.equal(takeFloorCriteria('people on the second floor').floor, 2)
  assert.equal(filterProfileWords('Japanese students from 2025'), 'country:"Japan" students from 2025')
})

test('nicknames are searchable with ID precedence and persisted separately from notes and group membership', () => {
  assert.deepEqual(ids(exactPeople(people,'A.J.')), ['a'])
  assert.deepEqual(ids(exactPeople(people,'Alex')), ['a','b'])
  assert.deepEqual(ids(exactPeople([...people,{ id:'fake', name:'007' }],'007')), ['a'])
  const current = fromSnapshot({ people:[{ id:'a', english_name:'Alex', nicknames:['Lex'] }], notes:[], relationships:[], groups:[] })
  const next = { ...current, people:[{ ...current.people[0], nicknames:' Lex, A.J., lex ', newNote:'Separate text' }],
    groups:[groups[0]] }
  const changes = directoryChanges(current,next,false)
  assert.equal(changes.people[0].nicknames, 'Lex, A.J.')
  assert.equal(changes.notes[0].note_text, 'Separate text')
  assert.equal(changes.groups[0].member_ids, 'a,b,c')
})

test('all seven labels share one pair, OR filters and label removal preserve the rest', async () => {
  const { editLabels, relationshipTypes } = await import('../../web/src/social.mjs')
  const all = ['Friend','Acquaintance','Roommate','Partner','Ex-partner','Family','Conflict']
  assert.deepEqual(relationshipTypes, all)
  const tags = all.reduce((before, type) => editLabels(before,type.toLowerCase()), [])
  assert.deepEqual(tags, all)
  assert.throws(() => editLabels(tags,'friend'), /already/)
  assert.throws(() => editLabels([], 'Classmate'), /Choose/)
  assert.throws(() => editLabels(['Friend'], null, 'Friend'), /at least one/)
  const pair = { a:'a', b:'b', tags:editLabels(tags,null,'Roommate') }
  for (const type of all) {
    const view = networkView(people,[pair],[],[],{...state,types:[type]})
    assert.equal(view.links.length, type === 'Roommate' ? 0 : 1)
  }
  assert.deepEqual(networkView(people,[pair],[],[],{...state,types:['Roommate','Friend','Conflict']}).links,
    [{...pair,crossing:false}])
})
