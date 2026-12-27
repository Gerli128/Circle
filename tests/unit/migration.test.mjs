import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { plan, readSources, stableId } from '../../scripts/migration-plan.mjs'
import { directoryChanges, fromSnapshot } from '../../web/src/directory-data.mjs'

test('fixture preserves every demo record, original ID, note, linkage and deterministic identity', () => {
  const original = readSources()
  const imported = plan(original)
  assert.equal(imported.people.length, 12)
  assert.equal(imported.relationships.length, 15)
  assert.equal(imported.notes.length, 1)
  for (const { raw, id, row } of imported.people) {
    assert.deepEqual(raw, original.people.find(person => person.id === raw.id))
    assert.equal(row.id, stableId('person', raw.id))
    assert.equal(row.id, id)
  }
  for (const { raw, row } of imported.relationships) {
    assert.deepEqual([row.person_a_id, row.person_b_id], [stableId('person', raw.a), stableId('person', raw.b)].sort())
  }
  assert.equal(plan({ people: [...original.people].reverse(), links: original.links }).fingerprint, imported.fingerprint)
})

test('reads legacy SQLite without modifying it and retains uncertain or missing data', () => {
  const base = process.env.CIRCLE_TEST_WORK_DIR ?? 'backups'
  mkdirSync(base, { recursive: true, mode: 0o700 })
  const path = mkdtempSync(join(base, 'circle-test-'))
  const sqlite = join(path, 'legacy.sqlite')
  const existingId = randomUUID()
  const payload = { people: [{ id: existingId, sid: '000023', birthday: '200?-11-21', birthYear: '200?', room: 'A-0253' }], links: [] }
  try {
    const db = new DatabaseSync(sqlite)
    db.exec('create table directory(rev integer, body text)')
    db.prepare('insert into directory values (0,?)').run(JSON.stringify(payload))
    db.close()
    const before = readFileSync(sqlite)
    const result = plan(readSources(sqlite))
    assert.deepEqual(readFileSync(sqlite), before)
    assert.equal(result.people[0].id, existingId)
    assert.equal(result.people[0].row.student_id, '000023')
    assert.equal(result.people[0].row.room, 'A-0253')
    assert.equal(result.people[0].row.english_name, null)
    assert.equal(result.people[0].row.birth_year, null)
    assert.equal(result.people[0].row.birthday_month, 11)
    assert.equal(result.people[0].raw.birthday, '200?-11-21')
    assert.equal(result.summary.uncertainBirthdays, 1)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('duplicates and dangling or duplicate relationship endpoints require review', () => {
  const original = readSources()
  assert.throws(() => plan({ ...original, people: [...original.people, { id: 'other', sid: original.people[0].sid }] }), /Duplicate student/)
  assert.throws(() => plan({ ...original, links: [{ id: 'missing', a: '0', b: 'missing', type: 'Friends', level: '1' }] }), /Invalid legacy relationship/)
  const [link] = original.links
  assert.throws(() => plan({ ...original, links: [link, { ...link, id: 'inverse', a: link.b, b: link.a }] }), /Duplicate legacy relationship/)
})

test('directory edits preserve notes, normalize relationships and avoid redundant deletes', () => {
  const current = fromSnapshot({
    people: [{ id: 'a', english_name: 'Fictional A', student_id: '0001' }, { id: 'b', english_name: 'Fictional B' }],
    notes: [{ id: 'n', person_id: 'a', note_text: 'Original note' }],
    relationships: [{ id: 'r', person_a_id: 'a', person_b_id: 'b', closeness: 4, relationship_type: 'Friends' }],
  })
  const changes = directoryChanges(current, {
    people: [{ ...current.people[0], room: '301', newNote: 'Another note' }],
    links: [],
  }, false)
  assert.deepEqual(changes.relationships, [])
  assert.equal(changes.people[0].id, 'b')
  assert.equal(changes.people[1].student_id, '0001')
  assert.equal(changes.people[1].room, '301')
  assert.equal(Object.hasOwn(changes.people[1], 'phone'), false)
  assert.equal(changes.notes.length, 1)
  assert.equal(changes.notes[0].note_text, 'Another note')
})
