import { recordedAge, shanghaiDay } from './search-dates.mjs'

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
export const removeSort = (stack, key) => stack.filter((rule) => rule.key !== key)
export function promoteSort(stack, key, direction) {
  return [{ key, direction }, ...removeSort(stack, key)]
}

export function cell(row, key, today = shanghaiDay(new Date())) {
  return key === 'age' ? (recordedAge(row, today) ?? '') : (row[key] ?? '')
}

// Compare scaled decimal strings without losing the last fractional digits.
function decimal(value) {
  const [whole, fraction = ''] = String(value).split('.')
  return BigInt(whole + fraction.padEnd(6, '0'))
}
export function sortProfiles(rows, stack, kinds = {}, today = shanghaiDay(new Date())) {
  return rows.slice().sort((a, b) => {
    for (const { key, direction } of stack) {
      const x = cell(a, key, today),
        y = cell(b, key, today)
      if (x === '' && y === '') continue
      if (x === '' || y === '') return x === '' ? 1 : -1
      const result =
        kinds[key] === 'number' && validField(x, 'number') && validField(y, 'number')
          ? Number(decimal(x) - decimal(y))
          : natural.compare(x, y)
      if (result) return direction === 'desc' ? -result : result
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export function validField(value, kind) {
  if (!value) return true
  if (kind === 'number') return /^-?\d{1,12}(\.\d{1,6})?$/.test(value)
  if (kind === 'date') {
    const date = new Date(value + 'T00:00:00Z')
    return (
      !value.startsWith('0000') && Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
    )
  }
  return [...value].length <= 500 && !/\p{Cc}/u.test(value)
}

// Only persist identifiers and dimensions. Reconcile against role-visible fields on every read.
export function columns(keys, saved) {
  const previous = new Map()
  if (Array.isArray(saved))
    for (const col of saved) {
      if (keys.includes(col?.key)) previous.set(col.key, col)
    }
  return [...new Set([...previous.keys(), ...keys])].map((key) => {
    const col = previous.get(key)
    const width = Number.isInteger(col?.width) ? Math.max(96, Math.min(480, col.width)) : 165
    return { key, width, hidden: key !== 'name' && col?.hidden === true }
  })
}

export function profileDisposition(ids, restore = false) {
  return { people: [...new Set(ids)].map((id) => ({ id, operation: restore ? 'restore' : 'delete' })) }
}
