import { birthdayCounts } from './search-calendar.mjs'
import { recordedAge } from './search-dates.mjs'
import { categoryLabel, countryName } from './search-profiles.mjs'
import { floorFromRoom, roomInventory, roomNumber } from './search-rooms.mjs'
import { normalize } from './social.mjs'

const numeric = new Intl.Collator('en', { numeric: true })
const dimensions = {
  country: 'country', countries: 'country', nationality: 'country', nationalities: 'country',
  gender: 'gender', genders: 'gender', year: 'year', years: 'year', 'school year': 'year', 'school years': 'year',
  class: 'group', classes: 'group', major: 'major', majors: 'major', floor: 'floor', floors: 'floor',
  room: 'room', rooms: 'room',
}
const title = { country: 'Country', gender: 'Gender', year: 'School year', group: 'Class', major: 'Major', floor: 'Floor', room: 'Room' }
const names = Object.keys(dimensions).sort((a, b) => b.length - a.length).join('|')
const dimension = value => dimensions[normalize(value)]
const groupValue = (person, key) => {
  if (key === 'floor') return floorFromRoom(person.room)
  if (key === 'room') return roomNumber(person.room)
  const value = String(person[key] ?? '').trim()
  return value ? categoryLabel(key, value) : null
}
const named = value => value === null ? 'Not recorded' : String(value)
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
const rounded = value => value === null ? 'Unavailable' : value.toFixed(1)

export function categoryCounts(key, people) {
  const counts = new Map()
  for (const person of people) {
    const label = named(groupValue(person, key))
    const id = normalize(label)
    if (!counts.has(id)) counts.set(id, { label, value: 0 })
    counts.get(id).value++
  }
  return [...counts.values()].sort((a, b) => ['floor', 'room'].includes(key)
    ? numeric.compare(a.label, b.label) : b.value - a.value || numeric.compare(a.label, b.label))
}

const withoutQuotes = value => value.trim().replace(/^"|"$/g, '')
const compareMetric = 'average ages?|gender distributions?|(?:recorded )?connection counts?|community memberships?'
const cohortStart = new RegExp('^compare\\s+(?:class(?:es)?\\s|countr(?:y|ies)\\s|(?:' + compareMetric + ')\\b)', 'i')

export const isCohortComparison = query => cohortStart.test(query.trim())

function compareCohorts(query, people, today, metrics) {
  const text = query.replace(/^compare\s+/i, '')
  const metricPattern = new RegExp('^(' + compareMetric + ')\\s+(?:of|between|for|in)\\s+(.+)$|^(.+?)\\s+by\\s+(' + compareMetric + ')$', 'i')
  const metricMatch = metricPattern.exec(text)
  const metric = normalize(metricMatch?.[1] ?? metricMatch?.[4])
  const input = (metricMatch?.[2] ?? metricMatch?.[3] ?? text).replace(/^the\s+/i, '')
  const first = /^(class(?:es)?|countr(?:y|ies))\s+(.+)$/i.exec(input)
  const error = { message: 'Compare two classes or two countries, for example “compare class 51 and class 61”.' }
  if (!first) return error
  const key = /^class/i.test(first[1]) ? 'group' : 'country'
  const entries = first[2].match(/"[^"]+"|[^"]+/g)
  const sides = []
  for (const entry of entries ?? []) {
    if (entry.startsWith('"')) sides.push(entry)
    else sides.push(...entry.split(/(\s+(?:and|versus|vs\.?|to)\s+|\s*,\s*)/i).filter(Boolean))
  }
  const separators = sides.map((side, index) => /^(?:\s+(?:and|versus|vs\.?|to)\s+|\s*,\s*)$/i.test(side) ? index : -1).filter(index => index >= 0)
  if (separators.length !== 1) return error
  const split = separators[0]
  const right = sides.slice(split + 1).join('').trim()
  const next = /^(class(?:es)?|countr(?:y|ies))\s+(.+)$/i.exec(right)
  if (next && (/^class/i.test(next[1]) !== (key === 'group'))) return error
  const values = [sides.slice(0, split).join(''), next?.[2] ?? right].map(withoutQuotes)
    .map(value => key === 'country' ? countryName(value) : value)
  if (!values.every(Boolean) || normalize(values[0]) === normalize(values[1]))
    return { message: 'Choose two different ' + (key === 'group' ? 'classes.' : 'countries.') }
  const cohorts = values.map(value => people.filter(person => normalize(groupValue(person, key)) === normalize(value)))
  const rows = [['Profiles', ...cohorts.map(group => group.length)]]
  const add = (label, summarize) => rows.push([label, ...cohorts.map(summarize)])
  if (!metric || metric.startsWith('average age')) {
    add('Average age (years)', group => rounded(mean(group.map(person => recordedAge(person, today)).filter(age => age !== null))))
    add('Complete birth dates', group => group.filter(person => recordedAge(person, today) !== null).length)
  }
  if (!metric || metric.startsWith('gender')) {
    const categories = categoryCounts('gender', cohorts.flat())
    for (const { label } of categories) {
      add(label === 'Not recorded' ? 'Gender not recorded' : 'Gender · ' + label, group => {
        const count = categoryCounts('gender', group).find(row => normalize(row.label) === normalize(label))?.value ?? 0
        return group.length ? count + ' (' + (100 * count / group.length).toFixed(1) + '%)' : 'Unavailable'
      })
    }
  }
  if (!metric || metric.includes('connection')) {
    const { graph } = metrics()
    add('Average recorded connections per profile', group => rounded(mean(group.map(person => graph.get(person.id).size))))
    add('Distinct recorded connections involving these profiles', group => {
      const ids = new Set(group.map(person => person.id))
      let count = 0
      for (const id of ids) {
        for (const peer of graph.get(id)) if (!ids.has(peer) || id < peer) count++
      }
      return count
    })
  }
  if (!metric || metric.startsWith('community')) {
    const { manual, suggested } = metrics()
    const memberships = new Set(suggested().flatMap(group => group.members))
    add('Profiles in at least one manual group', group => group.filter(person => manual.get(person.id).length).length)
    add('Profiles in multiple manual groups', group => group.filter(person => manual.get(person.id).length > 1).length)
    add('Profiles in a suggested community', group => group.filter(person => memberships.has(person.id)).length)
  }
  return { message: 'Comparing ' + (key === 'group' ? 'classes' : 'countries') + (metric ? ' by ' + metric : ''),
    table: { headers: ['Measure', ...values.map(value => key === 'group' ? 'Class ' + value : value)], rows } }
}

export function findStatistics(query, { people, today, scope, metrics }) {
  if (isCohortComparison(query)) return compareCohorts(query, people, today, metrics)
  let match
  const scoped = (criteria, run) => {
    const result = scope(criteria)
    return result.message ? result : { ...run(result.people), chips: result.chips }
  }
  if ((match = /^(?:show\s+|find\s+|list\s+)?(?:unoccupied|empty|vacant) rooms(?: (?:on|in) (?:the )?(.+))?$/i.exec(query))) {
    let inventory = roomInventory
    if (match[1]) {
      const floorText = match[1].replace(/^floor\s+/i, '').replace(/\s+floor$/i, '')
      const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']
      const label = normalize(floorText)
      const floor = /^\d(?:st|nd|rd|th)?$/.test(label) ? Number(label[0]) : ordinals.indexOf(label) + 1
      if (floor < 1 || floor > 6) return { message: 'Enter a floor from 1 through 6.' }
      inventory = inventory.filter(room => floorFromRoom(room) === floor)
    }
    const occupied = new Set(people.map(person => roomNumber(person.room)))
    const unknown = people.filter(person => !roomInventory.includes(roomNumber(person.room))).length
    const rooms = inventory.filter(room => !occupied.has(room))
    return { message: rooms.length + ' rooms without recorded residents. ' + unknown +
      (unknown === 1 ? ' profile has' : ' profiles have') + ' missing rooms or rooms outside the inventory. Records do not establish actual vacancy.',
    table: { headers: ['Floor', 'Rooms with no recorded residents'], rows:
      [...new Set(inventory.map(floorFromRoom))].map(floor =>
        [floor, rooms.filter(room => floorFromRoom(room) === floor).join(', ') || 'None']) } }
  }
  if ((match = /^(?:(?:what is (?:the )?|show)\s*)?(?:average|mean) age(?:\s+overall)?(?:\s+by\s+(country|class))?(?:\s+(?:of|for|in)\s+(.+))?$/i.exec(query))) {
    const key = dimension(match[1])
    const label = (key ? 'Average age by ' + title[key].toLowerCase() : 'Average age') + (match[2] ? ' · ' + match[2] : '')
    return scoped(match[2], rows => {
      const known = rows.map(person => ({ person, age: recordedAge(person, today) })).filter(row => row.age !== null)
      if (!key) return { message: known.length ? label + ': ' + rounded(mean(known.map(row => row.age))) +
        ' years · ' + known.length + ' of ' + rows.length + ' profiles have complete birth dates' : 'No complete birth dates are available.' }
      const groups = new Map()
      for (const { person, age } of known) {
        const label = named(groupValue(person, key)), id = normalize(label)
        if (!groups.has(id)) groups.set(id, { label, ages: [] })
        groups.get(id).ages.push(age)
      }
      return { message: known.length ? label + ' · ' + known.length + ' of ' + rows.length + ' profiles have complete birth dates'
        : 'No complete birth dates are available.',
      table: { headers: [title[key], 'Average age (years)', 'Profiles with age'], rows: [...groups.values()]
        .sort((a, b) => numeric.compare(a.label, b.label)).map(row => [row.label, rounded(mean(row.ages)), row.ages.length]) } }
    })
  }
  if ((match = /^(?:(?:what is (?:the )?|show)\s*)?(?:count birthdays? by month|birthday distribution(?: by month)?|(?:which )?month (?:has|with) the most birthdays)(?:\s+(?:of|for|in)\s+(.+))?$/i.exec(query))) {
    return scoped(match[1], rows => {
      const counts = birthdayCounts(rows)
      const most = /\bmost birthdays\b/i.test(query)
      const maximum = Math.max(...counts.slice(0, 12).map(row => row.value))
      return { message: most ? maximum ? 'Month with the most recorded birthdays' : 'No birthdays are recorded.'
        : 'Birthday distribution · ' + rows.length + ' profiles',
      counts: most ? counts.slice(0, 12).filter(row => maximum && row.value === maximum) : counts }
    })
  }
  const count = new RegExp('^(?:(?:count|counts of) (?:people|students|profiles|residents) by|counts? by) (' + names + ')(?: (?:of|for|in) (.+))?$', 'i')
  const distribution = new RegExp('^(?:what is (?:the )?|show )?(' + names + ') distribution(?: (?:of|in|for) (.+))?$', 'i')
  const extreme = new RegExp('^(?:(?:show|find) )?(?:the )?(most|least) common (' + names + ')(?: (?:of|in|for) (.+))?$', 'i')
  if ((match = count.exec(query)) || (match = distribution.exec(query)) || (match = extreme.exec(query)) ||
      (match = /^(which countries) have the most (?:people|students)$/i.exec(query))) {
    const isExtreme = /^(?:most|least)$/i.test(match[1])
    const key = /which countries/i.test(match[1]) ? 'country' : dimension(match[isExtreme ? 2 : 1])
    return scoped(match[isExtreme ? 3 : 2], rows => {
      const counts = categoryCounts(key, rows)
      if (!isExtreme) return { message: title[key] + ' distribution · ' + rows.length + ' profiles', counts }
      const recorded = counts.filter(row => row.label !== 'Not recorded')
      const select = /^most$/i.test(match[1]) ? Math.max : Math.min
      const size = select(...recorded.map(row => row.value))
      return { message: recorded.length ? match[1] + ' common ' + title[key].toLowerCase() : 'No recorded ' + title[key].toLowerCase() + ' values.',
        counts: recorded.filter(row => row.value === size) }
    })
  }
  return null
}
