import { displayName } from './directory-data.mjs'
import { derivedConnections, isFriendship, mutualConnections, neighbors, normalize, suggestGroups } from './social.mjs'
import { exactPeople } from './validation.mjs'

const day = 86400000
const shanghaiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const numeric = new Intl.Collator('en', { numeric: true })
const countries = {
  japanese: 'Japan', thai: 'Thailand', chinese: 'China', korean: 'Korea', american: 'United States',
  canadian: 'Canada', british: 'United Kingdom', brazilian: 'Brazil', singaporean: 'Singapore',
  indian: 'India', vietnamese: 'Vietnam', indonesian: 'Indonesia', malaysian: 'Malaysia',
  filipino: 'Philippines', australian: 'Australia', french: 'France', german: 'Germany',
  russian: 'Russia', nepali: 'Nepal', pakistani: 'Pakistan', mongolian: 'Mongolia',
}
const smallNumbers = ['ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
const clean = value => value.trim().replace(/^[“"]|[”"]$/g, '')

export function floorFromRoom(room) {
  const match = /(?:^|\D)(\d{3,4})(?:[a-z])?\s*$/i.exec(room ?? '')
  return match ? Math.floor(Number(match[1]) / 100) : null
}

export function filterProfileWords(raw) {
  return raw.replace(/\bcountry\s*:\s*(?:"[^"]*"|[^\s,]+)|"[^"]*"|\b\p{L}+\b/giu, word =>
    Object.hasOwn(countries, word.toLowerCase()) ? 'country:"' + countries[word.toLowerCase()] + '"' : word)
}

function birthdayDate(year, birthday) {
  if (!birthday || !Number.isInteger(year) || year < 1 || year > 9999) return null
  const iso = String(year).padStart(4, '0') + '-' + birthday
  const date = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === iso ? date : null
}

function nextBirthday(p, today) {
  for (let year = today.getUTCFullYear(); year <= today.getUTCFullYear() + 8; year++) {
    const candidate = birthdayDate(year, p.birthday)
    if (candidate && candidate >= today) return Math.round((candidate - today) / day)
  }
  return null
}

function birthDate(p) {
  return birthdayDate(Number(p.birthYear), p.birthday)
}

function ageOn(date, today) {
  return today.getUTCFullYear() - date.getUTCFullYear() -
    Number(today.toISOString().slice(5, 10) < date.toISOString().slice(5, 10))
}

function splitPeople(query) {
  return query.split(/\s*,\s*|\s+(?:and|with|versus|vs\.?|to)\s+/i).map(clean).filter(Boolean)
}

export function structuredSearch(raw, { people, links, groups, filter, now = new Date() }) {
  const query = raw.trim().replace(/[?？.!]+$/, '').replace(/^(?:please\s+|can you\s+|could you\s+)/i, '')
  if (!query) return null
  if (exactPeople(people, query).length) return null
  const today = new Date(shanghaiDate.format(now) + 'T00:00:00Z')
  const named = person => displayName(person)
  const error = message => ({ message })
  const peopleByIds = ids => people.filter(person => ids.has(person.id))
  function resolve(selector, count, callback) {
    const names = count === 1 ? [clean(selector)] : splitPeople(selector)
    if (names.length !== count) return error('Enter two names separated by “and” or a comma.')
    const matches = names.map(name => exactPeople(people, name))
    const issue = matches.findIndex(results => results.length !== 1)
    if (issue >= 0) {
      const name = names[issue]
      if (matches[issue].length) {
        return error('Several profiles match “' + name + '”. Use a unique name or student ID: ' +
          matches[issue].map(person => [named(person), person.sid, person.year].filter(Boolean).join(' · ')).join(', ') + '.')
      }
      return error('No profile matches “' + name + '”. Try a full name, nickname or student ID.')
    }
    const selected = matches.map(results => results[0])
    if (new Set(selected).size !== count) return error('Choose different people.')
    return callback(...selected)
  }
  function ages(subset) {
    return subset.map(person => ({ person, date: birthDate(person) }))
      .filter(row => row.date && row.date <= today).sort((a, b) => a.date - b.date)
  }
  function subsetOf(criteria) {
    const text = criteria.trim().replace(/^(?:all|the)\b\s*/i, '').replace(/\b(?:people|students|profiles)\s*$/i, '').trim()
    if (!text) return people
    return filter(text)
  }
  function groupCounts(key, rows) {
    const counts = new Map()
    for (const person of rows) {
      const label = person[key]?.trim() || 'Not recorded'
      const normalized = normalize(label)
      if (!counts.has(normalized)) counts.set(normalized, { label, value: 0 })
      counts.get(normalized).value++
    }
    return [...counts.values()].sort((a, b) => b.value - a.value || numeric.compare(a.label, b.label))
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
  if ((match = /\bbirthdays?\b.*\bnext\s+(\d{1,3})\s+days?$/i.exec(query))) {
    const days = Number(match[1])
    if (days > 366) return error('Choose a birthday window of 0–366 days.')
    const upcoming = people.map(person => ({ person, days: nextBirthday(person, today) }))
      .filter(row => row.days !== null && row.days <= days).sort((a, b) => a.days - b.days)
    return { message: days ? 'Birthdays in the next ' + days + ' days, including today' : 'Birthdays today',
      people: upcoming.map(row => row.person), details: Object.fromEntries(upcoming.map(row =>
        [row.person.id, row.days === 0 ? 'Today' : row.days === 1 ? 'In 1 day' : 'In ' + row.days + ' days'])) }
  }
  if ((match = /^(?:who (?:is|are) (?:the )?|show (?:the )?)?(oldest|youngest)(?:\s+(?:person|student))?$/i.exec(query))) {
    const ordered = ages(people)
    if (!ordered.length) return error('No complete birth dates are available.')
    const row = match[1].toLowerCase() === 'oldest' ? ordered[0] : ordered.at(-1)
    return { message: match[1].toLowerCase() === 'oldest' ? 'Oldest among profiles with complete birth dates'
      : 'Youngest among profiles with complete birth dates', people: ordered.filter(item => +item.date === +row.date).map(item => item.person),
      details: Object.fromEntries(ordered.map(item => [item.person.id, ageOn(item.date, today) + ' years old'])) }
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
  if ((match = /^(?:who (?:is|are)\s+)?(.+?)\s+(?:is\s+)?(roommates?|classmates?)\s+with$/i.exec(query))) {
    const type = match[2].toLowerCase().startsWith('room') ? 'Roommates' : 'Classmates'
    return resolve(match[1], 1, person => ({
      message: type + ' of ' + named(person) + ' from profile fields',
      people: peopleByIds(neighbors(derivedConnections(people, type), person.id)),
    }))
  }
  if ((match = /^(?:show\s+)?(.+?)['’]s\s+(?:(very close|close|casual)\s+)?friends$/i.exec(query))) {
    return resolve(match[1], 1, person => {
      const level = { 'very close': 5, close: 4, casual: 2 }[match[2]?.toLowerCase()] ?? 2
      return { message: 'Recorded ' + (match[2] ?? '') + ' friends of ' + named(person),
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
    const connections = links.filter(link => (aMembers.has(link.a) && bMembers.has(link.b)) ||
      (aMembers.has(link.b) && bMembers.has(link.a)))
    return { message: connections.length + ' recorded ' + (connections.length === 1 ? 'connection' : 'connections') +
      ' between ' + a.name + ' and ' + b.name, connections }
  }
  if ((match = /^(?:sort|order)\s+(.+?)\s+by\s+(student id|age|name)(?:\s+(ascending|descending|asc|desc|oldest first|youngest first))?$/i.exec(query))) {
    const key = { age: 'birth', 'student id': 'sid', name: 'name' }[match[2].toLowerCase()]
    const direction = /^(desc|oldest)/i.test(match[3] ?? '') ? -1 : 1
    const rows = subsetOf(match[1])
    if (!rows) return error('Use a recognized filter before “by”.')
    const value = person => key === 'birth' ? birthDate(person) : person[key]
    const sorted = [...rows].sort((a, b) => {
      const x = value(a), y = value(b)
      if (!x || !y) return Number(Boolean(y)) - Number(Boolean(x))
      return direction * (key === 'birth' ? y - x : numeric.compare(x, y))
    })
    return { message: sorted.length + ' profiles ordered by ' + match[2].toLowerCase(), people: sorted }
  }
  if ((match = /^(?:count (?:people|students|profiles) by (country|gender)|which (countries) have the most (?:people|students)|(?:what is (?:the )?)?(gender) distribution (?:of|in|for) (.+))$/i.exec(query))) {
    const key = (match[1] ?? match[3] ?? 'country').toLowerCase()
    const rows = match[4] ? subsetOf(match[4]) : people
    if (!rows) return error('Use a recognized profile filter for the distribution.')
    return { message: (key === 'gender' ? 'Gender' : 'Country') + ' distribution · ' + rows.length + ' profiles',
      counts: groupCounts(key, rows) }
  }
  if ((match = /^(?:how many|count)\s+(?:people|students|profiles)\s+(?:are\s+)?from\s+(.+)$/i.exec(query))) {
    const country = clean(match[1])
    const rows = subsetOf('country:"' + (countries[normalize(country)] ?? country).replaceAll('"', '') + '"') ?? []
    return { message: rows.length + (rows.length === 1 ? ' student' : ' students') + ' from ' + country, people: rows }
  }
  if (/^(?:how many|count|where|when|why|what|which|sort|order)\b/i.test(query) &&
      !/^which\s+(?:people|students|profiles)\b/i.test(query))
    return error('Circle could not interpret that question. Open Help for supported searches.')
  return null
}

export function takeFloorCriteria(raw) {
  let floor
  const rest = raw.replace(/\b(?:(ground|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d{1,2})(?:st|nd|rd|th)?\s+floor|floor\s*:?\s*(\d{1,2}))\b/gi,
    (_, ordinal, numeric) => {
      const label = normalize(ordinal ?? numeric)
      floor = /^\d+$/.test(label) ? Number(label) : smallNumbers.indexOf(label)
      return ' '
    })
  return { rest, floor }
}
