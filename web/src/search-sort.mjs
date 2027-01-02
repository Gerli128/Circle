import { sortProfiles } from './sheet.mjs'
import { roomNumber } from './search-rooms.mjs'
import { profileSearch } from './search-profiles.mjs'

const fields = {
  age: 'age',
  name: 'name',
  'english name': 'name',
  'chinese name': 'cn',
  nicknames: 'nicknames',
  'student id': 'sid',
  country: 'country',
  nationality: 'country',
  gender: 'gender',
  class: 'group',
  'school year': 'year',
  year: 'year',
  cohort: 'year',
  'entry cohort': 'year',
  'birth year': 'birthYear',
  birthday: 'birthday',
  room: 'room',
  'room number': 'roomNumber',
  major: 'major',
  'academic track': 'track',
  track: 'track',
  domestic: 'domestic',
  phone: 'phone',
}
const directions = /^(asc|ascending|desc|descending|chronological|earliest|latest|oldest|youngest)$/i
const marker = /^(sort|order)$/i
const unquote = (s) => s.slice(1, -1)

export function tokenize(raw, keepCommas = false) {
  const tokens =
    raw
      .normalize('NFKC')
      .replace(/[“”]/g, '"')
      .match(/"[^"]*"|[(),]|[^\s,/"()]+|"/gu) ?? []
  return keepCommas ? tokens : tokens.filter((token) => token !== ',')
}

export function extractSort(raw, { administrator, custom = [] }) {
  const tokens = tokenize(raw, true)
  const lower = tokens.map((s) => s.toLowerCase())
  if (!lower.some((t) => marker.test(t) || directions.test(t))) return null
  if (tokens.includes('"')) throw Error('Close the quoted search value.')
  const stack = [],
    rest = []
  let by = false,
    pending = false
  for (let i = 0; i < tokens.length;) {
    const word = lower[i]
    if (word === ',') {
      if (stack.length && Object.hasOwn(fields, lower[i + 1]) && !lower[i + 2]) by = true
      i++
      continue
    }
    if (
      word === 'and' &&
      stack.length &&
      !rest.length &&
      Object.hasOwn(fields, lower[i + 1]) &&
      (!lower[i + 2] || directions.test(lower[i + 2]))
    ) {
      by = pending = true
      i++
      continue
    }
    if (word === 'and' && stack.length && lower[i + 1] === 'then') {
      i++
      continue
    }
    if (marker.test(word) || word === 'by' || word === 'then') {
      if (word === 'then' && !stack.length) throw Error('Give the primary sort field first.')
      by = word !== 'sort' && word !== 'order'
      pending = true
      i++
      continue
    }
    const prefix = directions.test(word) ? lower[i++] : ''
    let label = lower[i],
      size = 1,
      key
    if (label === 'custom' && tokens[i + 1]?.startsWith('"')) {
      label = unquote(tokens[i + 1])
      const matches = custom.filter((f) => f.name.toLowerCase() === label.toLowerCase())
      if (matches.length !== 1) throw Error('Invalid or ambiguous sort field “' + label + '”.')
      key = matches[0].id
      size = 2
    } else {
      const pair = lower.slice(i, i + 2).join(' ')
      if (Object.hasOwn(fields, pair) && i + 1 < tokens.length) {
        size = 2
        label = pair
      }
      if (Object.hasOwn(fields, label)) key = fields[label]
    }
    const suffix = directions.test(lower[i + size]) ? lower[i + size] : ''
    const next = lower[i + size]
    // Without a local sort cue, a field belongs to the filter. This
    // preserves track ME, class K1 and missing birthday in either order.
    const laterBy = lower.slice(i + size).find((word) => word === 'then' || word === 'by') === 'by'
    const value = next && (/^[:\d"<>=]/.test(next) || /^(of|over|under|between|at|is)$/.test(next))
    const missing = /^(missing|without|no|recorded|complete)$/.test(lower[i - 1])
    const filter =
      !by &&
      !prefix &&
      !suffix &&
      (missing ||
        value ||
        !pending ||
        laterBy ||
        (key !== 'age' &&
          next &&
          !['then', ',', 'and'].includes(next) &&
          !Object.hasOwn(fields, next) &&
          !directions.test(next)))
    if (/^(oldest|youngest)$/.test(prefix) && key !== 'age') {
      key = label = 'age'
      size = 0
    } else if (!key || filter) {
      if (prefix || by) throw Error('Invalid sorting criterion near “' + (label ?? word) + '”.')
      if (key && filter) {
        rest.push(...tokens.slice(i, i + size))
        i += size
      } else rest.push(tokens[i++])
      continue
    }
    if (key === 'phone' && !administrator) throw Error('Permission denied for phone.')
    if (stack.some((s) => s.key === key) || (prefix && suffix))
      throw Error('Conflicting sort criteria for ' + label + '.')
    const dir = prefix || suffix
    if (/^(youngest|oldest)$/.test(dir) && key !== 'age') throw Error('Use youngest or oldest with age.')
    if (
      /^(earliest|latest|chronological)$/.test(dir) &&
      !['birthday', 'birthYear', 'year'].includes(key) &&
      !custom.some((f) => f.id === key && f.kind === 'date')
    )
      throw Error('Choose a date or year for chronological sorting.')
    stack.push({ key, direction: /^(desc|oldest|latest)/.test(dir) ? 'desc' : 'asc', label })
    i += size + Number(Boolean(suffix))
    if (dir && lower[i] === 'first' && lower[i + 1] !== 'floor') i++
    by = pending = false
  }
  if (pending || !stack.length) throw Error('Invalid sorting criterion. Specify a visible field such as age.')
  return {
    stack,
    criteria: rest
      .join(' ')
      .replace(/\s+:\s*/g, ':')
      .replace(/:\s+"/g, ':"'),
  }
}

export function sortedSearch(query, people, today, options) {
  try {
    const plan = extractSort(query, options)
    if (!plan) return null
    const { stack, criteria } = plan
    const all = !criteria || /^(all |the )?(people|students|profiles|everyone|all)$/i.test(criteria)
    const search = all ? null : profileSearch(criteria, people, today, options)
    const related = search?.message && options.filter?.(criteria)
    if (search?.message && !related) return { message: search.message }
    const subset = related || (all ? people : people.filter(search.test))
    const kinds = Object.fromEntries((options.custom ?? []).map((f) => [f.id, f.kind]))
    const numericRooms = stack.some((s) => s.key === 'roomNumber')
    const rows = numericRooms
      ? subset.map((p) => ({ ...p, original: p, roomNumber: roomNumber(p.room) ?? '' }))
      : subset
    const ordered = sortProfiles(rows, stack, kinds, today)
    const order = stack
      .map((s) => s.label + (s.direction === 'asc' ? ' ascending' : ' descending'))
      .join(', then ')
    return {
      people: numericRooms ? ordered.map((p) => p.original) : ordered,
      message:
        (search?.conflict ? 'Conflicting conditions. ' : '') +
        'Filters: ' +
        (search?.description ?? (criteria || 'All profiles')) +
        ' · Sort: ' +
        order,
    }
  } catch (error) {
    return { message: error.message }
  }
}
