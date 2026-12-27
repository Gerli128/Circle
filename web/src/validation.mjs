import { labels, normalize } from './social.mjs'

const limits = {
  name: 240,
  cn: 240,
  sid: 120,
  country: 160,
  gender: 160,
  domestic: 160,
  year: 80,
  group: 160,
  room: 160,
  major: 240,
  track: 240,
  phone: 120,
  newNote: 10000,
}

export function validateRows(rows, untouched = []) {
  const ids = new Map(untouched.filter((p) => p.sid).map((p) => [p.sid, null]))
  const errors = []
  rows.forEach((p, i) => {
    const error = (message) => errors.push('Row ' + (i + 1) + ' · ' + message)
    if (p.sid) {
      if (ids.has(p.sid))
        error(
          ids.get(p.sid)
            ? 'Duplicate student ID with row ' + ids.get(p.sid)
            : 'Duplicate student ID on another profile',
        )
      else ids.set(p.sid, i + 1)
    }
    for (const [key, max] of Object.entries(limits)) {
      const value = p[key] || ''
      if ([...value].length > max)
        error(key + ' exceeds ' + max + ' characters')
      if (value.includes('\0')) error(key + ' contains an invalid character')
    }
    if (labels(p.nicknames).length > 20 || labels(p.nicknames).some(alias => [...alias].length > 80 || /[\p{Cc}]/u.test(alias)))
      error('Enter up to 20 nicknames, separated by commas, with at most 80 characters each')
    if (p.birthYear && (!/^\d{4}$/.test(p.birthYear) || p.birthYear === '0000'))
      error('Birth year must be 0001–9999')
    if (p.birthday) {
      const iso = (p.birthYear || '2000') + '-' + p.birthday
      const date = new Date(iso)
      if (isNaN(date) || date.toISOString().slice(0, 10) !== iso)
        error('Use a valid MM-DD birthday')
    }
  })
  return errors.join('\n')
}

export function exactPeople(people, selector) {
  const key = selector.trim()
  if (!key) return []
  const ids = people.filter((p) => p.sid === key)
  return ids.length
    ? ids
    : people.filter((p) =>
        [p.name, p.cn, ...labels(p.nicknames)].some((v) => normalize(v) === normalize(key)),
      )
}

// Parse the whole rectangle before changing any draft cells.
export function clipboardRows(text) {
  const rows = [[]]
  let value = '',
    quoted = false,
    closed = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (text[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (/[\t\r\n]/.test(ch)) {
      rows.at(-1).push(value)
      value = ''
      closed = false
      if (ch !== '\t') {
        if (ch === '\r' && text[i + 1] === '\n') i++
        rows.push([])
      }
    } else if (closed) throw Error('Unexpected characters after a quoted cell.')
    else if (!value && ch === '"') quoted = true
    else value += ch
  }
  if (quoted) throw Error('Unclosed quoted cell.')
  if (value || closed || rows.at(-1).length) rows.at(-1).push(value)
  else rows.pop()
  return rows
}
