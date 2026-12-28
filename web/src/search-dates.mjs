export const day = 86400000
const shanghai = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
export const months = 'January February March April May June July August September October November December'.split(' ')

export const shanghaiDay = (now) => new Date(shanghai.format(now) + 'T00:00:00Z')
export const isoDay = (date) => date.toISOString().slice(0, 10)
export const addDays = (date, days) => new Date(+date + days * day)

export function birthdayDate(year, birthday) {
  if (!birthday || !Number.isInteger(year) || year < 1 || year > 9999) return null
  const iso = String(year).padStart(4, '0') + '-' + birthday
  const date = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(+date) && isoDay(date) === iso ? date : null
}

export const birthDate = (person) => birthdayDate(Number(person.birthYear), person.birthday)

export function birthdayOnOrAfter(person, start) {
  if (!birthdayDate(2000, person.birthday)) return null
  for (let year = start.getUTCFullYear(); year <= Math.min(9999, start.getUTCFullYear() + 8); year++) {
    const candidate = birthdayDate(year, person.birthday)
    if (candidate && candidate >= start) return candidate
  }
  return null
}

export function nextBirthday(person, today) {
  const date = birthdayOnOrAfter(person, today)
  return date ? (date - today) / day : null
}

export function ageOn(date, today) {
  return today.getUTCFullYear() - date.getUTCFullYear() - Number(isoDay(today).slice(5) < isoDay(date).slice(5))
}

export function recordedAge(person, today) {
  const date = birthDate(person)
  return date && date <= today ? ageOn(date, today) : null
}
