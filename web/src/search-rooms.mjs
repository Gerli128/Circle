import { normalize } from './social.mjs'

export function roomNumber(room) {
  const text = normalize(room)
  const match = /(?<!\d)(\d{3})(?:[a-z])?$/i.exec(text)
  if (!match || /(?<!\d)\d{3}(?!\d)/.test(text.slice(0, match.index))) return null
  const number = Number(match[1])
  return number >= 101 && number <= 624 && number % 100 !== 0 ? number : null
}

export function floorFromRoom(room) {
  const number = roomNumber(room)
  return number === null ? null : Math.floor(number / 100)
}

export const roomInventory = Array.from({ length: 6 * 24 }, (_, index) =>
  101 + Math.floor(index / 24) * 100 + index % 24)
const inventory = new Set(roomInventory)

export function roomKey(room) {
  const number = roomNumber(room)
  const text = normalize(room)
  if ([...text.matchAll(/(?<!\d)\d{3}(?!\d)/g)].length > 1) return ''
  return inventory.has(number) ? String(number) : text.replace(/\s+/g, ' ')
}
