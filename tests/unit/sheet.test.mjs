import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sortProfiles,
  promoteSort,
  removeSort,
  columns,
  validField,
  profileDisposition,
} from '../../web/src/sheet.mjs'

const rows = [
  {
    id: 'd',
    country: 'China',
    year: '2',
    group: 'C10',
    birthday: '12-01',
    birthYear: '2001',
    score: '-0.1',
  },
  {
    id: 'c',
    country: 'Japan',
    year: '10',
    group: 'C2',
    birthday: '01-02',
    birthYear: '2002',
    score: '1.12',
  },
  { id: 'a', country: 'China', year: '2', birthday: '12-01', birthYear: '2001', score: '1.2' },
  { id: 'b', country: 'Japan', year: '2', birthday: '12-01' },
  { id: 'e', birthYear: '1999' },
]
const ids = (stack) =>
  sortProfiles(rows, stack, { score: 'number' }, new Date('2026-06-01'))
    .map((p) => p.id)
    .join('')
test('last sort wins, prior keys break ties, unknowns last, IDs final', () => {
  let stack = promoteSort([], 'country', 'asc')
  stack = promoteSort(stack, 'age', 'asc')
  assert.equal(ids(stack), 'adcbe')
  stack = promoteSort(stack, 'year', 'desc')
  assert.equal(ids(stack), 'cadbe')
  stack = promoteSort(stack, 'country', 'desc')
  assert.equal(stack.length, 3)
  assert.equal(ids(stack), 'cbade')
  assert.equal(ids(removeSort(stack, 'country')), 'cadbe')
  assert.equal(ids([]), 'abcde')
  assert.equal(rows[0].id, 'd')
})
test('numeric, dates and natural class order', () => {
  assert.equal(ids(promoteSort([], 'score', 'asc')), 'dcabe')
  assert.equal(ids(promoteSort([], 'birthday', 'asc')), 'cabde')
  assert.equal(ids(promoteSort([], 'group', 'asc')), 'cdabe')
  assert.equal(ids(promoteSort([], 'birthYear', 'desc')), 'cadeb')
  assert.equal(validField('2025-02-29', 'date'), false)
  assert.equal(validField('2024-02-29', 'date'), true)
  assert.equal(validField('2e3', 'number'), false)
  assert.equal(validField('', 'number'), true)
})
test('layout rejects forbidden keys, duplicate entries and hidden name', () => {
  assert.deepEqual(
    columns(
      ['name', 'cn', 'age'],
      [
        { key: 'phone' },
        { key: 'cn' },
        { key: 'cn', width: 900, hidden: true },
        { key: 'name', hidden: true },
      ],
    ),
    [
      { key: 'cn', width: 480, hidden: true },
      { key: 'name', width: 165, hidden: false },
      { key: 'age', width: 165, hidden: false },
    ],
  )
  assert.deepEqual(
    profileDisposition(['a', 'a', 'c']).people.map((p) => p.id),
    ['a', 'c'],
  )
  assert.equal(profileDisposition(['a'], true).people[0].operation, 'restore')
})

test('custom values stay attached to UUIDs through rename, clear, edit and unrelated updates', async () => {
  const { directoryChanges, fromSnapshot } = await import('../../web/src/directory-data.mjs')
  const key = '10000000-aaaa-bbbb-cccc-100000000000'
  const raw = {
    people: [{ id: 'a', english_name: 'Test', custom: { [key]: 'Zero' } }],
    relationships: [],
    notes: [],
  }
  const state = fromSnapshot(raw)
  const changes = (patch) =>
    directoryChanges(state, { ...state, people: [{ ...state.people[0], ...patch }] }, false).people
  assert.deepEqual(changes({}), [])
  assert.deepEqual(changes({ room: '102' })[0].custom, { [key]: 'Zero' })
  assert.deepEqual(changes({ [key]: '  One ' })[0].custom, { [key]: 'One' })
  assert.deepEqual(changes({ [key]: '' })[0].custom, {})
  assert.equal(Object.hasOwn(changes({ phone: '123', room: '103' })[0], 'phone'), false)
})
