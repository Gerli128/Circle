import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { profileFields } from '../web/src/directory-data.mjs'
import { samples } from './demo-data.mjs'

const relationshipTypes = ['Friends', 'Dating', 'Roommates', 'Classmates', 'Family', 'Conflict', 'Acquaintances']
const validLegacyId = /^[a-z0-9-]{1,120}$/i
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  }
  return value
}

export function stableId(type, source) {
  if (type !== 'note' && uuid.test(source)) return source.toLowerCase()
  const bytes = createHash('sha256').update(`Circle SQLite v6 ${type} ${source}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function readSources(path) {
  if (!path) return samples()
  const sqlite = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = sqlite.prepare('select body from directory').all()
    if (rows.length !== 1) throw new Error('Expected one legacy directory row.')
    return JSON.parse(rows[0].body)
  } finally {
    sqlite.close()
  }
}

function dateParts(person) {
  const part = /^(?:(\d{4}|[0-9?]{4})?-)?(\d{2})-(\d{2})$/.exec(person.birthday ?? '')
  const rawYear = person.birthYear || part?.[1]
  const year = /^[0-9]{4}$/.test(rawYear ?? '') && Number(rawYear) > 0 ? Number(rawYear) : null
  const month = Number(part?.[2])
  const day = Number(part?.[3])
  const date = new Date(0)
  date.setUTCFullYear(year || 2000, month - 1, day)
  const valid = date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return { birth_year: year, birthday_month: valid ? month : null, birthday_day: valid ? day : null }
}

function records(input, type) {
  if (!Array.isArray(input)) throw new Error(`Invalid legacy ${type} list.`)
  const seen = new Set()
  return input.map(raw => {
    if (!raw || typeof raw !== 'object' || !validLegacyId.test(raw.id) ||
        typeof raw.id !== 'string' || Object.values(raw).some(value => typeof value !== 'string')) {
      throw new Error(`Invalid legacy ${type} record.`)
    }
    const id = stableId(type, raw.id)
    if (seen.has(id)) throw new Error(`Duplicate legacy ${type} identifier.`)
    seen.add(id)
    return { id, raw }
  }).sort((a, b) => a.id.localeCompare(b.id))
}

export function plan(source) {
  const people = []
  const notes = []
  const photos = []
  const ids = new Map()
  const students = new Set()
  let uncertainBirthdays = 0
  for (const { id, raw } of records(source.people, 'person')) {
    ids.set(raw.id, id)
    const row = Object.fromEntries(Object.entries(profileFields).map(([key, column]) => [column, raw[key] || null]))
    if (row.student_id && students.has(row.student_id)) throw new Error('Duplicate student IDs require review.')
    if (row.student_id) students.add(row.student_id)
    const date = dateParts(raw)
    if ((raw.birthday && !date.birthday_month) || (raw.birthYear && !date.birth_year)) uncertainBirthdays++
    let photo = null
    if (raw.photo) {
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw.photo)
      const bytes = match ? Buffer.from(match[1], 'base64') : null
      if (!bytes || bytes.length < 4 || bytes.length > 1048576 || bytes[0] !== 255 || bytes[1] !== 216) {
        throw new Error('A legacy photo is invalid or exceeds the private bucket limit.')
      }
      photo = `${id}/${stableId('note', 'photo:'+raw.id+':'+createHash('sha256').update(bytes).digest('hex'))}.jpg`
      photos.push({ key: photo, bytes })
    }
    people.push({ id, row: { ...row, ...date, id, photo_key: photo }, raw })
    if (raw.notes?.trim()) notes.push({ id: stableId('note', raw.id), person_id: id, note_text: raw.notes })
  }
  const pairs = new Set()
  const relationships = records(source.links, 'relationship').map(({ id, raw }) => {
    const [a, b] = [ids.get(raw.a), ids.get(raw.b)].sort()
    if (!a || !b || a === b || !relationshipTypes.includes(raw.type) || !/^[1-5]$/.test(raw.level)) {
      throw new Error('Invalid legacy relationship. Check endpoints, type and closeness.')
    }
    const pair = `${a}/${b}/${raw.type}`
    if (pairs.has(pair)) throw new Error('Duplicate legacy relationship requires review.')
    pairs.add(pair)
    return { id, raw, row: { id, person_a_id: a, person_b_id: b,
      relationship_type: raw.type, closeness: Number(raw.level), description: raw.description || raw.notes || null } }
  })
  const original = canonical({ people: people.map(row => row.raw), links: relationships.map(row => row.raw) })
  const fingerprint = createHash('sha256').update(JSON.stringify(original)).digest('hex')
  const summary = { people: people.length, relationships: relationships.length, notes: notes.length,
    photographs: photos.length, uncertainBirthdays, fingerprint }
  return { people, relationships, notes, photos, fingerprint, summary }
}
