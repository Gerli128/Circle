import { labels, normalize } from './social.mjs'

export const palette = {
  Friend: '#58d6ac',
  Partner: '#ff7db3',
  Roommate: '#78aaff',
  'Ex-partner': '#edbe64',
  Family: '#bf94ff',
  Conflict: '#ff674d',
  Acquaintance: '#a2afb7',
}

export function components(ids, edges) {
  const adjacent = new Map(ids.map((id) => [id, []]))
  for (const { a, b } of edges) {
    adjacent.get(a).push(b)
    adjacent.get(b).push(a)
  }
  const groups = []
  const visited = new Set()
  for (const id of ids) {
    if (visited.has(id)) continue
    const group = [id]
    visited.add(id)
    for (const current of group) {
      for (const next of adjacent.get(current)) {
        if (!visited.has(next)) {
          visited.add(next)
          group.push(next)
        }
      }
    }
    groups.push(group)
  }
  return groups
}

export function visibleGraph(people, links, { type, level, selected, group }) {
  const filtered = links.filter(
    (e) => (!type || e.type === type) && +e.level >= level,
  )
  if (!selected) return { people, links: filtered }
  const ids = new Set([selected])
  if (group) {
    const groups = components(
      people.map((p) => p.id),
      filtered,
    )
    for (const id of groups.find((g) => g.includes(selected)) ?? []) ids.add(id)
  } else {
    for (const { a, b } of filtered) {
      if (a === selected) ids.add(b)
      if (b === selected) ids.add(a)
    }
  }
  return {
    people: people.filter((p) => ids.has(p.id)),
    links: filtered.filter((e) => ids.has(e.a) && ids.has(e.b)),
  }
}

export function matches(p, query) {
  const q = query.trim().toLowerCase()
  return (
    !!q &&
    [p.name, p.cn, p.sid, ...labels(p.nicknames)].some((value) => normalize(value).includes(q))
  )
}

export function spring(distance, { type, level }) {
  // Positive means attraction. A conflict only pushes apart at short range.
  if (type === 'Conflict')
    return Math.min(0, distance - 120 - 10 * level) * 0.11
  return (distance - (108 - 14 * level)) * (0.045 + 0.014 * level)
}

export const thickness = (level) => 0.48 + 0.42 * level
