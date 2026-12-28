import { addDays, birthdayDate, birthdayOnOrAfter, birthDate, day, isoDay, months, nextBirthday, recordedAge } from './search-dates.mjs'

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const monthStart = (date, offset = 0) => {
  const start = new Date(date)
  start.setUTCMonth(start.getUTCMonth() + offset, 1)
  return start
}

export function findBirthdays(query, people, today) {
  const periodQuery = query
    .replace(/^(?:(?:show|list|find) )?(?:people|students|profiles) (?:with|whose) birthdays?\b/i, 'birthdays')
    .replace(/^who (?:has|have) (?:a )?birthdays?\b/i, 'birthdays')
  let match
  if ((match = /^(?:(?:whose|which|show|list|find)\s+)?birthdays?(?:\s+(?:are|fall|coming|up|in|the|within|over|for|during))*\s+next\s+(-?\d+)\s+days?$/i.exec(periodQuery))) {
    const days = Number(match[1])
    if (days < 0 || days > 366) return { message: 'Choose a birthday window of 0–366 days.' }
    return birthdayWindow(people, today, addDays(today, days), today,
      days ? 'Birthdays in the next ' + days + ' days, including today' : 'Birthdays today')
  }
  if ((match = /^(?:(?:whose|which|show|list|find)\s+)?birthdays?(?:\s+(?:are|fall|in|on|for|during))*\s+(today|tomorrow|this week|this month|next month)$/i.exec(periodQuery))) {
    const period = match[1].toLowerCase()
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7))
    const windows = {
      today: [today, today], tomorrow: [addDays(today, 1), addDays(today, 1)],
      'this week': [monday, addDays(monday, 6)],
      'this month': [monthStart(today), addDays(monthStart(today, 1), -1)],
      'next month': [monthStart(today, 1), addDays(monthStart(today, 2), -1)],
    }
    return birthdayWindow(people, ...windows[period], today, 'Birthdays ' + period)
  }
  if ((match = /^(?:(?:show|list|find)\s+)?birthdays?\s+between\s+(\S+)\s+(?:and|to)\s+(\S+)$/i.exec(query))) {
    const [first, last] = match.slice(1)
    if (/^\d{2}-\d{2}$/.test(first) && /^\d{2}-\d{2}$/.test(last) &&
        birthdayDate(2000, first) && birthdayDate(2000, last)) {
      const valid = people.filter(person => birthdayDate(2000, person.birthday) &&
        (first <= last ? person.birthday >= first && person.birthday <= last
          : person.birthday >= first || person.birthday <= last))
      valid.sort((a, b) => Number(a.birthday < first) - Number(b.birthday < first) || a.birthday.localeCompare(b.birthday))
      return { message: 'Recorded birthdays from ' + first + ' through ' + last, people: valid,
        details: Object.fromEntries(valid.map(person => [person.id, person.birthday])) }
    }
    const parse = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && birthdayDate(+value.slice(0, 4), value.slice(5))
    const start = parse(first), end = parse(last)
    if (start && end && start <= end)
      return birthdayWindow(people, start, end, today, 'Birthday occurrences from ' + first + ' through ' + last)
    return { message: 'Use two valid MM-DD dates or two YYYY-MM-DD dates in chronological order.' }
  }
  if (/^(?:upcoming birthdays|sort by upcoming birthday|order by upcoming birthday)$/i.test(query))
    return sortBirthdays(people, today, false)
  if (/^(?:birthdays?\s+(?:between|in the next|within)\b)/i.test(query))
    return { message: 'Enter two dates or a birthday window in whole days. See Help for examples.' }
  return null
}

function birthdayWindow(people, start, end, today, message) {
  const matches = people.map(person => ({ person, date: birthdayOnOrAfter(person, start) }))
    .filter(item => item.date && item.date <= end).sort((a, b) => a.date - b.date)
  return {
    message, people: matches.map(item => item.person),
    details: Object.fromEntries(matches.map(({ person, date }) => {
      const offset = (date - today) / day
      const label = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow'
        : offset > 1 ? 'In ' + offset + ' days' : weekdays[date.getUTCDay()]
      return [person.id, label + ' · ' + isoDay(date)]
    })),
  }
}

export function sortBirthdays(people, today, descending) {
  const rows = people.map(person => ({ person, days: nextBirthday(person, today) }))
  rows.sort((a, b) => a.days === null || b.days === null
    ? Number(a.days === null) - Number(b.days === null) : (descending ? b.days - a.days : a.days - b.days))
  return {
    message: 'Profiles ordered by upcoming birthday', people: rows.map(row => row.person),
    details: Object.fromEntries(rows.map(({ person, days }) => [person.id, days === null
      ? 'Birthday unavailable' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : 'In ' + days + ' days'])),
  }
}

export function birthdayCounts(people) {
  const counts = months.map(label => ({ label, value: 0 }))
  for (const person of people) {
    const date = birthdayDate(2000, person.birthday)
    if (date) counts[date.getUTCMonth()].value++
  }
  const missing = people.length - counts.reduce((total, row) => total + row.value, 0)
  return [...counts, ...(missing ? [{ label: 'Not recorded', value: missing }] : [])]
}

export function ageRows(people, today) {
  return people.map(person => ({ person, date: birthDate(person), age: recordedAge(person, today) }))
    .filter(row => row.age !== null).sort((a, b) => a.date - b.date)
}
