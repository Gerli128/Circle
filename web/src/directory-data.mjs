import { labels } from './social.mjs'

export const profileFields = {
  name: 'english_name',
  cn: 'chinese_name',
  sid: 'student_id',
  country: 'country',
  gender: 'gender',
  domestic: 'domestic_status',
  year: 'school_year',
  group: 'class_name',
  room: 'room',
  major: 'major',
  track: 'academic_track',
}

// Custom field IDs occupy a separate UUID namespace from built-in keys.
const fieldId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
function customValues(row) {
  return Object.fromEntries(Object.keys(row).filter(key => fieldId.test(key) && row[key]?.trim())
    .sort().map(key => [key, row[key].trim()]))
}

export function toProfile(person, administrator) {
  const row = Object.fromEntries(Object.entries(profileFields).map(([key, column]) => [column, person[key]?.trim() || null]))
  const [month, day] = (person.birthday ?? '').split('-')
  return {
    id: person.id,
    custom: customValues(person),
    ...row,
    nicknames: labels(person.nicknames).join(', '),
    birth_year: person.birthYear || null,
    birthday_month: month || null,
    birthday_day: day || null,
    photo_key: person.photoKey || null,
    ...(administrator ? { phone: person.phone?.trim() || null } : {}),
  }
}

export function fromSnapshot(snapshot) {
  const notesByPerson = new Map()
  for (const note of snapshot.notes) {
    if (!notesByPerson.has(note.person_id)) notesByPerson.set(note.person_id, [])
    notesByPerson.get(note.person_id).push(note)
  }
  return {
    people: snapshot.people.map(row => {
      const birthday = row.birthday_month
        ? [row.birthday_month, row.birthday_day].map(value => String(value).padStart(2, '0')).join('-')
        : ''
      const noteRows = notesByPerson.get(row.id) ?? []
      return {
        id: row.id,
        ...customValues(row.custom ?? {}),
        ...Object.fromEntries(Object.entries(profileFields).map(([key, column]) => [key, row[column] ?? ''])),
        nicknames: (row.nicknames ?? []).join(', '),
        birthday,
        birthYear: row.birth_year == null ? '' : String(row.birth_year).padStart(4, '0'),
        photoKey: row.photo_key,
        phone: row.phone ?? '',
        noteRows,
        notes: noteRows.map(note => note.note_text).join('\n'),
      }
    }),
    links: snapshot.relationships.map(row => ({
      id: row.id,
      a: row.person_a_id,
      b: row.person_b_id,
      tags: row.classifications ?? [],
      type: row.classifications?.[0] ?? 'Unclassified',
      level: 3, // Uniform spring and stroke parameters in both renderers.
      legacyLevel: row.closeness,
      legacy: [...new Set([...(row.tags ?? []), row.relationship_type].filter(Boolean))],
      description: row.description ?? '',
      author: row.author_id,
    })),
    groups: (snapshot.groups ?? []).map(row => ({
      id: row.id, name: row.name, description: row.description ?? '', members: row.member_ids,
    })),
  }
}

export function displayName(person) {
  return person?.name || person?.cn || person?.sid || 'Unnamed person'
}

function relationship(link) {
  const [person_a_id, person_b_id] = [link.a, link.b].sort()
  return {
    id: link.id, person_a_id, person_b_id,
    classifications: link.tags.join(', '), description: link.description || null,
  }
}

function diff(before, after) {
  const baseline = new Map(before.map(row => [row.id, JSON.stringify(row)]))
  const remaining = new Set(after.map(row => row.id))
  const removed = before.filter(row => !remaining.has(row.id)).map(({ id }) => ({ id, operation: 'delete' }))
  const changed = after.filter(row => baseline.get(row.id) !== JSON.stringify(row))
    .map(row => ({ ...row, operation: 'upsert' }))
  return [...removed, ...changed]
}

export function directoryChanges(current, next, administrator, noteChanges = []) {
  const people = diff(current.people.map(row => toProfile(row, administrator)), next.people.map(row => toProfile(row, administrator)))
  const deleted = new Set(people.filter(row => row.operation === 'delete').map(row => row.id))
  const relationships = diff(
    current.links.filter(row => !deleted.has(row.a) && !deleted.has(row.b)).map(relationship),
    next.links.map(relationship),
  )
  const notes = [...noteChanges]
  for (const row of next.people) {
    if (row.newNote?.trim()) {
      notes.push({ operation: 'upsert', id: crypto.randomUUID(), person_id: row.id, note_text: row.newNote.trim() })
    }
  }
  const groupRow = (group) => ({
    id: group.id, name: group.name.trim(), description: group.description.trim() || null,
    member_ids: [...group.members].sort().join(','),
  })
  const groups = diff((current.groups ?? []).map(groupRow), (next.groups ?? []).map(groupRow))
  return { people, notes, relationships, ...(groups.length ? { groups } : {}) }
}
