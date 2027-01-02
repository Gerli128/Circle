import { profileSearch } from './search-profiles.mjs'
import { exactPeople } from './validation.mjs'

export function intent(raw) {
  const match = /^\/(search|view|edit|delete|restore)(?:\s+([\s\S]*))?$/i.exec(raw.trim())
  return match ? { action: match[1].toLowerCase(), argument: match[2]?.trim() ?? '' } : null
}

export function dispositionPreview({ action, argument }, { administrator, people, trash, custom }) {
  if (!administrator) throw Error('Permission denied. Administrator access is required.')
  if (!['delete', 'restore'].includes(action)) throw Error('Explicit deletion or restore command required.')
  const restore = action === 'restore'
  const source = restore ? trash : people
  if (!argument) throw Error('Enter an exact name, student ID or profile UUID.')
  if (!restore && /^where\s/i.test(argument)) {
    const search = profileSearch(argument.slice(6), people, undefined, {
      administrator,
      custom,
      strict: true,
    })
    if (search.message || !search.tree) throw Error(search.message || 'Use explicit filters after where.')
    const rows = source.filter(search.test)
    if (!rows.length) throw Error('No matching profiles.')
    if (rows.length > 1000) throw Error('Narrow the filters to at most 1,000 profiles.')
    return { rows, restore, description: search.description }
  }
  const selector = argument.replace(/^"(.+)"$/, '$1')
  const rows = source.filter(
    (p) => p.id === selector || p.sid === selector || exactPeople([p], selector).length,
  )
  if (!rows.length) throw Error('No matching profiles. Use an exact name, student ID or profile UUID.')
  if (rows.length > 1) throw Error('Ambiguous target. Use a unique student ID or profile UUID.')
  return { rows, restore }
}
