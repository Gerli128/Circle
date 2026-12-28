import { displayName } from './directory-data.mjs'
import { derivedConnections, isFriendship, mutualConnections, neighbors, normalize, suggestGroups } from './social.mjs'
import { exactPeople } from './validation.mjs'

import { birthDate, day, nextBirthday, shanghaiDay } from './search-dates.mjs'
import { ageRows, findBirthdays, sortBirthdays } from './search-calendar.mjs'
import { countryName, profileSearch } from './search-profiles.mjs'
import { roomKey, roomNumber } from './search-rooms.mjs'
import { findNetwork, networkMetrics, uniqueConnections } from './search-network.mjs'
import { findStatistics } from './search-statistics.mjs'

export { filterProfileWords, takeFloorCriteria } from './search-profiles.mjs'
export { floorFromRoom } from './search-rooms.mjs'
export { isCohortComparison } from './search-statistics.mjs'

const numeric = new Intl.Collator('en', { numeric: true })
const clean = value => value.trim().replace(/^[“"]|[”"]$/g, '')

function splitPeople(query) {
  const separators = /"[^"]*"|\s*,\s*|\s+(?:and|with|versus|vs\.?|to)\s+/gi
  const names = []
  let offset = 0
  for (const match of query.matchAll(separators)) {
    if (match[0].startsWith('"')) continue
    names.push(clean(query.slice(offset, match.index)))
    offset = match.index + match[0].length
  }
  return [...names, clean(query.slice(offset))].filter(Boolean)
}

export function structuredSearch(raw, { people, links = [], groups = [], filter, now = new Date() }) {
  const text = raw.trim().replace(/[“”]/g, '"')
  const query = text.replace(/[?？!]+$/, '').replace(/(?:\s+please|(?<![A-Z]\.[A-Z])\.)$/i, '')
    .replace(/^(?:(?:please|can you|could you)\s+)+/i, '')
  if (!query) return null
  const literal = clean(text)
  const literalMatches = exactPeople(people, literal)
  const exactText = literalMatches.length ? literal : clean(query)
  const exact = literalMatches.length ? literalMatches : exactPeople(people, exactText)
  if (exact.length === 1) return null
  if (exact.length > 1) return ambiguous(exactText, exact)
  const today = shanghaiDay(now)
  const named = person => displayName(person)
  const error = message => ({ message })
  const peopleByIds = ids => people.filter(person => ids.has(person.id))
  function ambiguous(name, matches) {
    return { message: 'Several profiles match “' + name + '”. Choose a profile or use a unique name or student ID.',
      people: matches, details: Object.fromEntries(matches.map(person =>
        [person.id, [person.cn, person.sid, person.year].filter(Boolean).join(' · ')])) }
  }
  function resolve(selector, count, callback) {
    const names = count === 1 ? [clean(selector)] : splitPeople(selector)
    if (names.length !== count) return error('Enter two names separated by “and” or a comma.')
    const matches = names.map(name => exactPeople(people, name))
    const issue = matches.findIndex(results => results.length !== 1)
    if (issue >= 0) {
      const name = names[issue]
      if (matches[issue].length) {
        return ambiguous(name, matches[issue])
      }
      return error('No profile matches “' + name + '”. Try a full name, nickname or student ID.')
    }
    const selected = matches.map(results => results[0])
    if (new Set(selected).size !== count) return error('Choose different people.')
    return callback(...selected)
  }
  const ages = subset => ageRows(subset, today)
  let metrics
  const getMetrics = () => metrics ??= networkMetrics(people, links, groups)

  function scope(criteria, replacement = '') {
    const text = criteria?.trim() ?? ''
    if (!text || /^(?:(?:all|the)\s+)?(?:people|students|profiles|everyone|all)$/i.test(text)) return { people }
    const parsed = profileSearch(text, people, today)
    if (parsed.message || !parsed.terms.length) {
      const fallback = filter?.(text)
      if (Array.isArray(fallback)) return { people: fallback }
      return error(parsed.message ?? 'Use a recognized profile filter. See Help for examples.')
    }
    const offset = query.lastIndexOf(text)
    const before = query.slice(0, offset)
    const after = query.slice(offset + text.length)
    return { people: people.filter(parsed.test), chips: offset < 0 ? undefined : parsed.chips?.map(chip => ({
      label: chip.label,
      query: (before + (chip.query || replacement) + after).trim().replace(/\s+(?:of|for|in)$/, ''),
    })) }
  }

  let match
  if ((match = /^(?:(?:how many )?days until|when is)\s+(.+?)['’]s\s+birthday$/i.exec(query)) ||
    (match = /^(?:birthday(?: countdown)? (?:for|of))\s+(.+)$/i.exec(query))) {
    return resolve(match[1], 1, person => {
      const days = nextBirthday(person, today)
      return error(days === null ? 'Birthday is missing for ' + named(person) + '.'
        : days === 0 ? named(person) + ' has a birthday today.'
        : (days === 1 ? '1 day' : days + ' days') + ' until ' + named(person) + '’s birthday.')
    })
  }
  const calendar = findBirthdays(query, people, today)
  if (calendar) return calendar
  const stats = findStatistics(query, { people, today, scope, metrics: getMetrics })
  if (stats) return stats
  const network = findNetwork(query, people, getMetrics)
  if (network) return network
  if ((match = /^(?:who (?:is|are) (?:the )?|show (?:the )?)?(oldest|youngest)(?:\s+(?:person|student|people|students))?(?:\s+(?:in|among|of|from)\s+(.+))?$/i.exec(query))) {
    const resolved = scope(match[2])
    if (resolved.message) return resolved
    const ordered = ages(resolved.people)
    if (!ordered.length) return { message: 'No complete birth dates are available for this group.', chips: resolved.chips }
    const oldest = match[1].toLowerCase() === 'oldest'
    const row = oldest ? ordered[0] : ordered.at(-1)
    const matches = ordered.filter(item => +item.date === +row.date)
    return { message: (oldest ? 'Oldest' : 'Youngest') + ' among profiles with complete birth dates' +
      (match[2] ? ' · ' + match[2] : ''), people: matches.map(item => item.person), chips: resolved.chips,
      details: Object.fromEntries(matches.map(item => [item.person.id, item.age + ' years old'])) }
  }
  if ((match = /^(?:who (?:is|are)|show|people)?\s*(younger|older) than\s+(.+)$/i.exec(query))) {
    return resolve(match[2], 1, person => {
      const target = ages([person])[0]
      if (!target) return error('A complete birth date is needed for ' + named(person) + '.')
      const rows = ages(people).filter(row => match[1].toLowerCase() === 'younger' ? row.date > target.date : row.date < target.date)
      return { message: (match[1].toLowerCase() === 'younger' ? 'Younger' : 'Older') + ' than ' + named(person),
        people: rows.map(row => row.person) }
    })
  }
  if ((match = /^(?:what is (?:the )?)?age difference (?:between|of)\s+(.+)$/i.exec(query))) {
    return resolve(match[1], 2, (a, b) => {
      const dates = ages([a, b])
      if (dates.length < 2) return error('Both profiles need a complete birth date.')
      const gap = Math.round((dates[1].date - dates[0].date) / day)
      return { message: gap === 0 ? 'Both profiles have the same birth date.'
        : named(dates[0].person) + ' is ' + gap.toLocaleString('en') + (gap === 1 ? ' day' : ' days') +
          ' older than ' + named(dates[1].person) + ' (' + (gap / 365.2425).toFixed(1) + ' years approximately).', people: [a, b] }
    })
  }
  const peersByName = /^(?:who (?:is|are)\s+)?(?<name>.+?)\s+(?:is\s+)?(?<type>roommates?|classmates?)\s+with$/i.exec(query) ??
    /^(?:(?:show|who (?:are|is)(?: the)?)\s+)?(?<type>roommates?|classmates?)\s+(?:(?:of|with|to|is)\s+)?(?<name>.+)$/i.exec(query)
  if (peersByName) {
    const roommates = /^room/i.test(peersByName.groups.type)
    return resolve(peersByName.groups.name, 1, person => {
      if (roommates && !roomKey(person.room)) return error('No unambiguous room is recorded for ' + named(person) + '.')
      const type = roommates ? 'Roommates' : 'Classmates'
      const peers = roommates ? people.filter(peer => peer.id !== person.id && roomKey(peer.room) === roomKey(person.room))
        : peopleByIds(neighbors(derivedConnections(people, type), person.id))
      return { message: type + ' of ' + named(person) + ' from profile fields', people: peers }
    })
  }
  if ((match = /^(?:show\s+)?(.+?)['’]s\s+(?:(very close|close|casual)\s+)?friends$/i.exec(query))) {
    return resolve(match[1], 1, person => {
      const level = { 'very close': 5, close: 4, casual: 2 }[match[2]?.toLowerCase()] ?? 2
      return { message: 'Recorded ' + (match[2] ? match[2] + ' ' : '') + 'friends of ' + named(person),
        people: peopleByIds(neighbors(links.filter(link =>
          isFriendship(link) && (level === 2 && match[2] ? +link.level === 2 : +link.level >= level)), person.id)) }
    })
  }
  if ((match = /^(?:show\s+)?(?:mutual (friends|connections)(?: of| between)?|(?:people )?connected to both)\s+(.+)$/i.exec(query))) {
    return resolve(match[2], 2, (a, b) => {
      const friendships = match[1]?.toLowerCase() === 'friends'
      return { message: 'Mutual ' + (friendships ? 'friends' : 'recorded connections') + ' of ' + named(a) + ' and ' + named(b),
        people: peopleByIds(mutualConnections(friendships ? links.filter(isFriendship) : links, a.id, b.id)) }
    })
  }
  if ((match = /^(?:show\s+)?(.+?)['’]s friendship group$|^(?:show\s+)?friendship group (?:for|of)\s+(.+)$/i.exec(query))) {
    return resolve(match[1] ?? match[2], 1, person => {
      const suggested = suggestGroups(people, links).find(group => group.members.includes(person.id))
      const manual = groups.filter(group => group.members.includes(person.id))
      return { message: suggested ? suggested.name + ' for ' + named(person) + ' · based on recorded ties'
        : 'No suggested group for ' + named(person) + '.', people: suggested ? peopleByIds(new Set(suggested.members)) : [],
        group: suggested, groups: manual }
    })
  }
  if ((match = /^(?:show\s+)?connections between\s+(.+)$/i.exec(query))) {
    const names = splitPeople(match[1].replace(/\s+groups?$/i, ''))
    const all = [...groups, ...suggestGroups(people, links)]
    const [a, b] = names.map(name => all.find(group => normalize(group.name) === normalize(name)))
    if (names.length !== 2 || !a || !b || a === b)
      return error('Enter two different group names, for example “connections between Chess Club and Suggested group 1”.')
    const aMembers = new Set(a.members.filter(id => !b.members.includes(id)))
    const bMembers = new Set(b.members.filter(id => !a.members.includes(id)))
    const connections = uniqueConnections(people, links).filter(link => (aMembers.has(link.a) && bMembers.has(link.b)) ||
      (aMembers.has(link.b) && bMembers.has(link.a)))
    return { message: connections.length + ' recorded ' + (connections.length === 1 ? 'connection' : 'connections') +
      ' between ' + a.name + ' and ' + b.name, connections }
  }
  if ((match = /^(?:sort|order)\s+(?:(.+?)\s+)?by\s+(student id|age|name|room(?: number)?|upcoming birthdays?)(?:\s+(ascending|descending|asc|desc|oldest first|youngest first))?$/i.exec(query))) {
    const key = match[2].toLowerCase()
    const direction = /^(desc|oldest)/i.test(match[3] ?? '') ? -1 : 1
    const resolved = scope(match[1], 'profiles')
    if (resolved.message) return resolved
    if (key.startsWith('upcoming birthday'))
      return { ...sortBirthdays(resolved.people, today, direction < 0), chips: resolved.chips }
    const value = person => {
      if (key === 'age') {
        const date = birthDate(person)
        return date && date <= today ? date : null
      }
      if (key === 'student id') return person.sid
      return key.startsWith('room') ? roomNumber(person.room) : person.name
    }
    const sorted = [...resolved.people].sort((a, b) => {
      const x = value(a), y = value(b)
      if (!x || !y) return Number(Boolean(y)) - Number(Boolean(x))
      return direction * (key === 'age' ? y - x : numeric.compare(x, y))
    })
    return { message: sorted.length + ' profiles ordered by ' + key, people: sorted, chips: resolved.chips }
  }
  if ((match = /^(?:how many|count)\s+(?:people|students|profiles|residents)(?:\s+(?:(?:are there|are|live)\s+)?(from|in|on)\s+(.+))?$/i.exec(query))) {
    const from = match[1]?.toLowerCase() === 'from'
    const country = from && !/^\d{4}$/.test(match[2])
    const criteria = country ? 'country:"' + countryName(clean(match[2])).replaceAll('"', '') + '"'
      : from ? 'year:' + match[2] : match[2]
    const resolved = scope(criteria)
    if (resolved.message) return resolved
    const length = resolved.people.length
    return { message: length + (length === 1 ? ' person' : ' people') + (match[1] ? ' ' + match[1] + ' ' + match[2] : ''),
      people: resolved.people, chips: from ? undefined : resolved.chips?.map(chip =>
        ({ ...chip, query: chip.query.replace(/\s+on$/, '') })) }
  }
  if (/^(?:how many|count|where|when|why|what|which|sort|order|compare|birthdays? between)\b/i.test(query) &&
      !/^which\s+(?:people|students|profiles)\b/i.test(query))
    return error('Circle could not interpret that question. Open Help for supported searches.')
  return null
}
