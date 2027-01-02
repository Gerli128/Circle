import { expression, evaluate, describe } from './boolean.mjs'
import { validField } from './sheet.mjs'
import { labels, normalize } from './social.mjs'
import { exactPeople } from './validation.mjs'
import { birthdayDate, months as calendarMonths, recordedAge, shanghaiDay } from './search-dates.mjs'
import { floorFromRoom, roomKey, roomNumber } from './search-rooms.mjs'

export const countries = {
  indo: 'Indonesia', 印尼: 'Indonesia', 印度尼西亚: 'Indonesia', 泰国: 'Thailand', japanese: 'Japan', thai: 'Thailand', chinese: 'China', korean: 'Korea', american: 'United States',
  canadian: 'Canada', british: 'United Kingdom', brazilian: 'Brazil', singaporean: 'Singapore',
  indian: 'India', vietnamese: 'Vietnam', indonesian: 'Indonesia', malaysian: 'Malaysia',
  filipino: 'Philippines', australian: 'Australia', french: 'France', german: 'Germany',
  russian: 'Russia', nepali: 'Nepal', pakistani: 'Pakistan', mongolian: 'Mongolia',
}
const smallNumbers = ['ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

export function filterProfileWords(raw) {
  return raw.replace(/\bcountry\s*:\s*(?:"[^"]*"|[^\s,]+)|"[^"]*"|\b\p{L}+\b/giu, word =>
    Object.hasOwn(countries, word.toLowerCase()) ? 'country:"' + countries[word.toLowerCase()] + '"' : word)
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

const words = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const tokens = (s) => words(s).split(' ').filter(Boolean)
const months = calendarMonths.map(month => month.toLowerCase())
const fillers = new Set(
  'a an the who what which is are was were be been do does people person persons ppl student students in on at of to from with for and that those show find me please list all born birthday birthdays takes take taking studies studying study reads doing doing currently have has anyone there are living live resides residing enrolled whose room number name whose can you tell about compare versus vs'.split(
    ' ',
  ),
)
const majorGroups = [
  [
    'ee',
    'electrical engineering',
    'electronic engineering',
    'electronics engineering',
    'electrical and electronic engineering',
    'electrical and electronics engineering',
    '电子工程',
    '电机工程',
  ],
  ['me', 'mech', 'mech eng', 'mechanical eng', 'mechanical engineering', '机械工程'],
  ['ce', 'civil eng', 'civil engineering', '土木工程'],
  [
    'cs',
    'computer science',
    'computer science and technology',
    '计算机科学与技术',
  ],
  ['ds', 'data science', '数据科学'],
]
const genderGroups = [
  ['female', 'females', 'f', 'woman', 'women', 'girl', 'girls', '女'],
  ['male', 'males', 'm', 'man', 'men', 'boy', 'boys', '男'],
]
function editDistance(a, b) {
  let d = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}
function monthIndex(t) {
  let n = months.findIndex(
    (m) =>
      m === t || m.slice(0, 3) === t || (t === 'sept' && m === 'september'),
  )
  if (n >= 0) return n
  if (t.length < 4 || t.length > 10) return -1
  let close = months
    .map((m, i) => [i, editDistance(t, m)])
    .filter((x) => x[1] <= 1)
  return close.length === 1 ? close[0][0] : -1
}

const aliases = {
  "birth year":"birthYear", "entry cohort":"year", cohort:"year", "academic track":"track", domestic:"domestic", phone:"phone", nicknames:"nicknames",
  国籍:"country", 性别:"gender", 班级:"group", 入学年份:"year", 专业:"major", 方向:"track", 中文名:"cn", 英文名:"name", 昵称:"nicknames", 生日:"birthday", 出生年份:"birthYear",
  "student id": "sid", "school year": "year", room: "room", birthday: "birthday", year: "year",
  id: "sid", class: "group", country: "country", major: "major", track: "track", name: "name",
  gender: "gender", nickname: "nicknames", alias: "nicknames",
}

function legacySearch(raw, people) {
  const criteria = [],
    terms = []
  const dict = new Map()
  function register(key, persons) {
    if (!key || fillers.has(key)) return
    if (!dict.has(key)) dict.set(key, new Set())
    for (const p of persons) dict.get(key).add(p.id)
  }
  for (const p of people) {
    for (const alias of labels(p.nicknames)) {
      register(words(alias), [p])
      for (const word of tokens(alias)) register(word, [p])
    }
    for (const k of [
      'name',
      'cn',
      'country',
      'year',
      'gender',
      'room',
      'major',
      'group',
      'track',
      'domestic',
    ]) {
      const value = words(p[k])
      if (!value) continue
      if (value.split(' ').length <= 8) register(value, [p])
      for (const word of tokens(value)) register(word, [p])
    }
  }
  const byStudentId = new Map(
    people.filter((p) => p.sid).map((p) => [p.sid, p]),
  )
  // Resolve whole ID strings before word normalization strips punctuation or case.
  const ts = tokens(
    raw.replace(/[^\s,]+/g, (part) => {
      const match = byStudentId.get(part)
      if (!match) return part
      criteria.push((p) => p === match)
      terms.push(part)
      return ' '
    }),
  )
  const schoolYears = new Set(people.map((p) => p.year))
  const unknown = []
  for (let i = 0; i < ts.length;) {
    const t = ts[i]
    if (fillers.has(t)) {
      i++
      continue
    }
    let found = false
    for (let n = Math.min(8, ts.length - i); n >= 2; n--) {
      const key = ts.slice(i, i + n).join(' ')
      if (dict.has(key)) {
        let ids = dict.get(key)
        criteria.push((p) => ids.has(p.id))
        terms.push(key)
        i += n
        found = true
        break
      }
    }
    if (found) continue
    if (/^\d+$/.test(t)) {
      criteria.push((p) =>
        t.length === 4 && schoolYears.has(t)
          ? p.year === t
          : tokens(p.room).includes(t) || p.group === t,
      )
      terms.push(t)
      i++
      continue
    }
    const m = monthIndex(t)
    if (m >= 0) {
      criteria.push((p) => Number(p.birthday?.split('-')[0]) === m + 1)
      terms.push(months[m])
      i++
      continue
    }
    if (dict.has(t)) {
      let ids = dict.get(t)
      criteria.push((p) => ids.has(p.id))
      terms.push(t)
      i++
      continue
    }
    // Prefix matching for live typing; avoid incidental two-letter substring matches.
    if (t.length >= 3 && i === ts.length - 1 && !/^[0-9]+$/.test(t)) {
      let ids = new Set()
      for (const [key, values] of dict)
        if (key.startsWith(t)) for (const id of values) ids.add(id)
      if (ids.size) {
        criteria.push((p) => ids.has(p.id))
        terms.push(t)
        i++
        continue
      }
    }
    unknown.push(t)
    i++
  }
  return {
    test: (p) => !unknown.length && criteria.length > 0 && criteria.every((fn) => fn(p)),
    terms, unknown,
  }
}

export function countryName(value) {
  const key = normalize(value)
  return Object.hasOwn(countries, key) ? countries[key] : value
}

export function categoryLabel(key, value) {
  const normalized = words(value)
  const groups = key === 'gender' ? genderGroups : key === 'major' || key === 'track' ? majorGroups : []
  const index = groups.findIndex(aliases => aliases.includes(normalized))
  if (index >= 0) return key === 'gender' ? groups[index][0]
    : ['Electrical Engineering', 'Mechanical Engineering', 'Civil Engineering', 'Computer Science', 'Data Science'][index]
  return key === 'country' ? countryName(value) : value
}

const missingFields = {
  birthday: 'birthday', birthdays: 'birthday', 'birth date': 'birthDate', 'birth dates': 'birthDate',
  'birth year': 'birthYear', 'birth years': 'birthYear', age: 'birthDate',
  'chinese name': 'cn', 'chinese names': 'cn', 'english name': 'name', 'english names': 'name',
  nickname: 'nicknames', nicknames: 'nicknames', alias: 'nicknames', aliases: 'nicknames',
  'student id': 'sid', 'student ids': 'sid', gender: 'gender', country: 'country',
  nationality: 'country', 'school year': 'year', year: 'year', class: 'group',
  major: 'major', room: 'room', floor: 'floor',
}
const missingPattern = Object.keys(missingFields).sort((a, b) => b.length - a.length).join('|')
const missing = new RegExp('\\b(?:without|(?:with|have|has)\\s+no|missing)\\s+(?:a\\s+|an\\s+)?(?:(?:recorded|complete)\\s+)?(' + missingPattern + ')\\b', 'gi')
const ageRange = /\b(?:(?:aged?|ages)\s+)?between\s+(?:ages?\s+)?(\d+)\s+and\s+(\d+)(?:\s+years? old)?\b|\b(?:aged?|ages)\s*:?\s*(\d+)\s*(?:–|-|to)\s*(\d+)(?:\s+years? old)?\b/gi
const ageLimit = /\b(?:aged?|ages)\s*:?\s*(?:(at least|at most|over|under|older than|younger than|more than|less than|exactly|>=|<=|>|<|=)\s*)?(-?\d+(?:\.\d+)?)(?:\s+years? old)?\b/gi
const floorExpression = /\b(?:(ground|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+)(?:st|nd|rd|th)?\s+floor|floor\s*:?\s*(-?\d+))\b/gi
const explicit = /(?<![\p{L}\p{N}])(国籍|性别|班级|入学年份|专业|方向|中文名|英文名|昵称|生日|出生年份|birth year|entry cohort|cohort|academic track|domestic|phone|nicknames|chinese name|english name|student id|school year|nationality|country|room(?: number)?|class|major|track|gender|nickname|alias|name|birthday|year|id)\s*(?::\s*|\s+(?:is\s+)?)(?:"([^"]+)"|([^\s,"]+))/giu
const subjects = majorGroups.flat().sort((a,b) => b.length-a.length).join('|')
const subjectField = new RegExp('(?<!\\S)(major|academic track|track|专业|方向)(?:\\s*:\\s*|\\s+)(' + subjects + ')(?!\\S)', 'gi')
const subjectPattern = new RegExp('(?<!\\S)(' + subjects + ')(?!\\S)', 'gi')
const genderPattern = new RegExp('(?:^|(?<=\\s))(' + genderGroups.flat().join('|') + ')(?=\\s|$)', 'gi')
const connector = /[()]|"[^"]*"|\bbetween\s+(?:ages?\s+)?\d+\s+and\s+\d+\b|\b(?:and|or|not)\b/gi

function fieldValue(person, field, today) {
  if (field === 'birthDate') return recordedAge(person, today)
  if (field === 'birthday') return birthdayDate(2000, person.birthday)
  if (field === 'floor') return floorFromRoom(person.room)
  if (field === 'nicknames') return labels(person.nicknames).length || null
  return String(person[field] ?? '').trim() || null
}

function atom(source, label, test) {
  return { source, label, test }
}

function ageTest(today, predicate) {
  return person => {
    const age = recordedAge(person, today)
    return age === null ? null : predicate(age)
  }
}

function partsOf(text, people, today, {administrator, custom = [], strict}) {
  const parts = []
  let rest = text
  const consume = (pattern, interpret) => {
    // A quote can only be consumed by a field expression starting before it.
    const outsideQuotes = new RegExp('"[^"]*"|' + pattern.source, pattern.flags)
    rest = rest.replace(outsideQuotes, (...args) => {
      const source = args[0]
      if (source.startsWith('"')) return source
      const part = interpret(...args)
      if (!part) return source
      parts.push({ ...part, position: args.at(-2) })
      return ' '.repeat(source.length)
    })
  }
  const invalid = (source, message) => ({ source, message })
  const titles = {country:'Country', year:'School year', group:'Class', gender:'Gender', major:'Major', track:'Track'}
  const compare = (source, field, value, label = source) => {
    const expected = categoryLabel(field,value)
    return {
      key: field, value: normalize(expected),
      description: titles[field] ? titles[field] + ' = ' + expected : label,
      ...atom(source, label, person => {
        const actual = fieldValue(person, field, today)
        return actual === null ? null : normalize(categoryLabel(field,actual)) === normalize(expected)
      }),
    }
  }

  consume(/custom\s+"([^"]+)"\s*:\s*(?:"([^"]+)"|([^\s,"]+))/gi, (source, name, quoted, bare) => {
    const fields = custom.filter(f => normalize(f.name) === normalize(name))
    if (fields.length !== 1) return invalid(source, 'Unsupported or ambiguous shared field “' + name + '”.')
    const [{id, kind}] = fields
    const value = quoted ?? bare
    if (!validField(value, kind)) return invalid(source, 'Invalid ' + kind + ' value for ' + name + '.')
    if (kind === 'number') {
      const decimal = v => String(v).replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace(/^-0$/,'0')
      return atom(source,source,person => person[id] ? decimal(person[id]) === decimal(value) : null)
    }
    return compare(source, id, value)
  })
  consume(missing, (source, name) => atom(source, 'Missing ' + normalize(name).replace(/^chinese\b/, 'Chinese').replace(/^english\b/, 'English'), person =>
    fieldValue(person, missingFields[normalize(name)], today) === null))
  consume(ageRange, (source, a, b, c, d) => {
    const min = Number(a ?? c), max = Number(b ?? d)
    return min <= max && max <= 9999 ? atom(source, 'Age ' + min + '–' + max,
      ageTest(today, age => age >= min && age <= max)) : invalid(source, 'Enter an age range in ascending order.')
  })
  consume(ageLimit, (source, op, value) => {
    const target = Number(value)
    const comparisons = {
      'at least': age => age >= target, '>=': age => age >= target,
      'at most': age => age <= target, '<=': age => age <= target,
      'over': age => age > target, 'older than': age => age > target, 'more than': age => age > target, '>': age => age > target,
      'under': age => age < target, 'younger than': age => age < target, 'less than': age => age < target, '<': age => age < target,
      'exactly': age => age === target, '=': age => age === target,
    }
    return Number.isInteger(target) && target >= 0 && target <= 9999 ? atom(source, source, ageTest(today, comparisons[normalize(op) || '=']))
      : invalid(source, 'Enter a nonnegative whole age.')
  })
  consume(floorExpression, (source, ordinal, number) => {
    const label = normalize(ordinal ?? number)
    const floor = /^-?\d+$/.test(label) ? Number(label) : smallNumbers.indexOf(label)
    return floor >= 1 && floor <= 6
      ? atom(source, 'Floor ' + floor, person => floorFromRoom(person.room) === null ? null : floorFromRoom(person.room) === floor)
      : invalid(source, 'Enter a floor from 1 through 6.')
  })
  consume(/\b(?:from|class of)\s+(\d{4})\b/gi, (source, year) => compare(source, 'year', year, 'School year ' + year))
  consume(/\b(?:born|birthdays?)\s+(?:in|on)\s+([a-z]+|\d{2}-\d{2})\b/gi, (source, date) => birthday(source, date))
  function birthday(source, value) {
    const month = monthIndex(normalize(value))
    if (month < 0 && !birthdayDate(2000, value))
      return invalid(source, 'Enter a birthday month or a valid MM-DD date.')
    return atom(source, month >= 0 ? 'Birthday in ' + calendarMonths[month] : 'Birthday ' + value, person => {
      if (!fieldValue(person, 'birthday', today)) return null
      return month >= 0 ? Number(person.birthday.slice(0, 2)) === month + 1 : person.birthday === value
    })
  }
  consume(subjectField, (source,field,value) => compare(source, /^(major|专业)$/i.test(field) ? 'major' : 'track', value))
  consume(explicit, (source, label, quoted, unquoted) => {
    const name = normalize(label)
    const key = ({ 'room number': 'room', nationality: 'country', 'chinese name': 'cn', 'english name': 'name' })[name] ?? aliases[name]
    const value = quoted ?? unquoted
    if (key === 'phone' && !administrator) return invalid(source, 'Permission denied for phone.')
    if (key === 'birthYear' && !/^\d{4}$/.test(value)) return invalid(source, 'Enter a four-digit birth year.')
    if (key === 'birthday') return birthday(source, value)
    if (key === 'room') {
      const digits = /^-?\d+$/.test(value)
      const number = roomNumber(value)
      if (digits && (number === null || value.startsWith('-')))
        return invalid(source, 'Enter a room number from 101 through 624 with a nonzero room suffix.')
      if (number !== null && (digits || roomKey(value) === String(number)))
        return atom(source, 'Room ' + number, person => {
          const recorded = roomNumber(person.room)
          return recorded === null ? null : recorded === number
        })
    }
    if (key === 'year' && /^\d+$/.test(value) && (!/^\d{4}$/.test(value) || value === '0000'))
      return invalid(source, 'Enter a four-digit school year.')
    if (key === 'sid') return atom(source, 'Student ID ' + value, person => person.sid ? person.sid === value : null)
    if (key === 'nicknames') return atom(source, 'Nickname ' + value, person => fieldValue(person, key, today)
      ? labels(person.nicknames).some(label => normalize(label) === normalize(value)) : null)
    if (name === 'name') return atom(source, 'Name ' + value, person => exactPeople([person], value).length > 0)
    if (key === 'gender' && !genderGroups.flat().includes(normalize(value)))
      return invalid(source, 'Use male or female for gender.')
    return compare(source, key, value, key === 'group' ? 'Class ' + value : source)
  })
  consume(subjectPattern, source => {
    if (normalize(source) === 'me' && source !== 'ME') return null
    const name = categoryLabel('major',source)
    const group = majorGroups.find(group => group.includes(words(source)))
    const matching = new Set(people.filter(p => [p.major,p.track].some(v =>
      group.some(alias =>
        words(v) === alias || alias.includes(' ') && (' ' + words(v) + ' ').includes(' ' + alias + ' ')
      ))).map(p => p.id))
    return atom(source, name + ' (major or track)', p => matching.has(p.id) ? true : p.major || p.track ? false : null)
  })
  consume(genderPattern, (source, value) => compare(source, 'gender', value, categoryLabel('gender', value)))
  const demonyms = new RegExp('(?<!\\S)(' + [...Object.keys(countries), ...Object.values(countries)].join('|') + ')(?!\\S)', 'gi')
  consume(demonyms, (source, value) => compare(source, 'country', value, countryName(value)))
  if (/[=<>]/.test(rest)) return [invalid(rest, 'Use field:value for equality or an age comparison.')]
  if (rest.includes(':')) return [invalid(rest, 'Unsupported field or missing value in “' + rest.trim() + '”.')]
  const position = rest.search(/\S/)
  rest = rest.trim()
  if (/(?:^|\s)(?:room|birthday|name|born)$/i.test(rest))
    return [invalid(rest, 'Enter a value for “' + rest + '”.')]
  if (strict && rest) return [invalid(rest, 'Unresolved deletion filter “' + rest + '”. Use field:value.')]
  if (rest && tokens(rest).some(token => !fillers.has(token))) {
    if (/(?:^|\s)\d{3}(?=\s|$)/.test(rest)) {
      for (const value of rest.match(/(?<!\S)\d{3}(?!\S)/g)) {
        if (!exactPeople(people, value).length && people.some(p => p.group === value) &&
            people.some(p => roomNumber(p.room) === Number(value)))
          return [invalid(value, '“' + value + '” matches a room and a class. Specify room or class.')]
      }
    }
    const bare = normalize(rest.replace(/^(?:people|students|profiles)?\s*(?:from\s+)?/i, '').replace(/^"|"$/g, ''))
    const knownCountry = [...Object.values(countries), ...people.map(person => person.country)]
      .find(country => country && normalize(country) === bare)
    if (knownCountry) return [...parts, compare(rest, 'country', knownCountry, knownCountry)]
    const legacy = legacySearch(rest, people)
    if (legacy.unknown.length) return [invalid(rest, 'No recognized criteria for “' + legacy.unknown.join(', ') + '”. See Help for supported searches.')]
    if (legacy.terms.length) parts.push({ ...atom(rest, legacy.terms.join(' · '), legacy.test), position })
  }
  return parts.sort((a,b) => a.position - b.position)
}

export function profileSearch(raw, people, today = shanghaiDay(new Date()), options = {}) {
  const text = raw.trim().replace(/[?？!]+$/, '').replace(/[“”]/g, '"')
  const exact = exactPeople(people, text.replace(/^"|"$/g, ''))
  if (!options.strict && exact.length) return { test: person => exact.includes(person), terms: [text] }
  const query = text.replace(/\.$/, '').replace(/"[^"]*"|[^"]+/g, chunk =>
    chunk.startsWith('"') ? chunk : chunk.normalize('NFKC').replace(/[,/\s]+/g,' ')).trim()
  if (!query) return { test: () => true, terms: [] }
  const fail = message => ({ test: () => false, terms: [], message })
  if ((query.match(/"/g)?.length ?? 0) % 2) return fail('Close the quoted search value.')
  const input = []
  let offset = 0
  function append(end) {
    const parts = partsOf(query.slice(offset,end).trim(), people, today, options)
    const issue = parts.find(part => part.message)
    if (issue) return issue.message
    input.push(...parts)
  }
  const literalPhrases = [...majorGroups.flat(), ...people.flatMap(person => [person.major, person.track, person.country])]
    .filter(value => value && /\b(?:and|or|not)\b/i.test(value)).map(value => value.toLowerCase())
  const lower = query.toLowerCase()
  function isInsideLiteral(match) {
    return literalPhrases.some(phrase => {
      const start = lower.lastIndexOf(phrase, match.index)
      const end = start + phrase.length
      return start >= 0 && end >= match.index + match[0].length &&
        !/^[\p{L}\p{N}]$/u.test(lower[start - 1] ?? '') && !/^[\p{L}\p{N}]$/u.test(lower[end] ?? '')
    })
  }
  for (const match of query.matchAll(connector)) {
    const op = normalize(match[0])
    if (!['(', ')', 'and', 'or', 'not'].includes(op) || isInsideLiteral(match)) continue
    const error = append(match.index)
    if (error) return fail(error)
    input.push(op)
    offset = match.index + match[0].length
  }
  const error = append(query.length)
  if (error) return fail(error)
  if (input.length > 256) return fail('Use at most 256 filter terms, operators and parentheses.')
  if (!input.length) return fail('No recognized criteria. Enter a profile filter.')
  try {
    const tree = expression(input)
    const chips = input.flatMap((part,i) => part.test ? [{
      label: (input[i-1] === 'or' ? 'OR ' : input[i-1] === 'not' ? 'NOT ' : '') + part.label,
      query: describe(tree,part),
    }] : [])
    const seen = new Map()
    function conflict(node) {
      if (node.op === 'and') return conflict(node.left) || conflict(node.right)
      if (!node.key) return false
      if (seen.has(node.key) && seen.get(node.key) !== node.value) return true
      seen.set(node.key,node.value)
      return false
    }
    return { tree, description:describe(tree), conflict:conflict(tree),
      test: person => evaluate(tree,person) === true, terms: chips.map(c => c.label), chips }
  } catch (error) {
    return fail(error.message)
  }
}
