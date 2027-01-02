export const relationshipTypes = [
  'Friend', 'Acquaintance', 'Roommate', 'Partner', 'Ex-partner', 'Family', 'Conflict',
]
export const connectionTitle = link => link.tags.join(', ') || 'Unclassified'

export function editLabels(existing, input, remove) {
  if (input && remove) throw Error('Add or remove labels in separate updates.')
  const result = new Set(existing)
  for (const part of (input || remove || '').split(',')) {
    if (!input && !remove) break
    const type = relationshipTypes.find(name => normalize(name) === normalize(part))
    if (!type) throw Error('Choose from ' + relationshipTypes.join(', ') + '.')
    if (remove) {
      if (!result.delete(type)) throw Error('That label is not recorded.')
    } else {
      if (result.has(type)) throw Error('That label is already recorded.')
      result.add(type)
    }
  }
  if (!result.size) throw Error('Choose at least one label. To remove a connection, open it in Network.')
  return [...result]
}

export const groupColors = ['#63d7be', '#a9a0ff', '#f1bb72', '#7babf4', '#ef91b5', '#a4d97b']
export const derivedTypes = ['Roommates', 'Classmates']
export const normalize = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase()
export const labels = (value) => {
  const unique = new Map()
  for (const label of String(value ?? '').split(',').map(part => part.trim()).filter(Boolean)) {
    const key = normalize(label)
    if (!unique.has(key)) unique.set(key, label)
  }
  return [...unique.values()]
}

export const pairKey = (a, b) => [a, b].sort().join('/')
export const otherPerson = (link, id) => link.a === id ? link.b : link.a
export const isFriendship = link => !link.derived && link.tags.includes('Friend')

export function derivedConnections(people, type) {
  const buckets = new Map()
  for (const person of people) {
    const room = normalize(person.room).replace(/\s+/g, ' ')
    const year = normalize(person.year)
    const group = normalize(person.group)
    const key = type === 'Roommates' ? room : year && group && JSON.stringify([year, group])
    if (!key) continue
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(person.id)
  }
  const links = []
  for (const members of buckets.values()) {
    members.forEach((a, index) => {
      for (const b of members.slice(index + 1)) {
        links.push({ a, b, type, tags: [type], level: 0, derived: true })
      }
    })
  }
  return links
}

export function neighbors(links, id) {
  return new Set(links.filter(l => l.a === id || l.b === id).map(l => otherPerson(l, id)))
}

export function mutualConnections(links, a, b) {
  const second = neighbors(links, b)
  return new Set([...neighbors(links, a)].filter(id => id !== a && id !== b && second.has(id)))
}

// Deterministic, weighted modularity moves from singleton communities.
export function suggestGroups(people, links) {
  const ids = people.map(p => p.id).sort()
  const graph = new Map(ids.map(id => [id, []]))
  for (const edge of links.filter(isFriendship)) {
    graph.get(edge.a)?.push([edge.b, 1])
    graph.get(edge.b)?.push([edge.a, 1])
  }
  const degree = new Map(ids.map(id => [id, graph.get(id).reduce((sum, [, weight]) => sum + weight, 0)]))
  const total = [...degree.values()].reduce((sum, weight) => sum + weight, 0)
  if (!total) return []
  const communities = new Map(ids.map(id => [id, id]))
  const communityWeight = new Map(degree)
  for (let pass = 0; pass < 20; pass++) {
    let moved = false
    for (const id of ids) {
      const current = communities.get(id)
      const weight = degree.get(id)
      if (!weight) continue
      communityWeight.set(current, communityWeight.get(current) - weight)
      const local = new Map([[current, 0]])
      for (const [neighbor, strength] of graph.get(id)) {
        const group = communities.get(neighbor)
        local.set(group, (local.get(group) ?? 0) + strength)
      }
      const score = group => local.get(group) - weight * communityWeight.get(group) / total
      let best = current
      for (const candidate of [...local.keys()].sort()) {
        if (score(candidate) > score(best) + 1e-9) best = candidate
      }
      communities.set(id, best)
      communityWeight.set(best, communityWeight.get(best) + weight)
      moved ||= best !== current
    }
    if (!moved) break
  }
  const groups = new Map()
  for (const id of ids) {
    const key = communities.get(id)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(id)
  }
  return [...groups.values()].filter(group => group.length > 1)
    .sort((a,b) => b.length - a.length || a[0].localeCompare(b[0]))
    .map((members, index) => ({ id: 'suggested:' + members.join('/'), name: 'Suggested group ' + (index + 1), members, suggested: true }))
}

export function networkView(people, links, groups, suggested, state) {
  const { mode, selected, group, second, attributes, hideIsolates, between, mutual } = state
  const memberships = new Map()
  for (const [index, cluster] of suggested.entries()) {
    for (const id of cluster.members) memberships.set(id, index)
  }
  const declared = new Map()
  for (const manual of groups) {
    for (const id of manual.members) {
      if (!declared.has(id)) declared.set(id, new Set())
      declared.get(id).add(manual.id)
    }
  }
  const crossesGroups = ({ a, b }) => {
    const first = declared.get(a), second = declared.get(b)
    const suggestedCrossing = memberships.has(a) && memberships.has(b) && memberships.get(a) !== memberships.get(b)
    return suggestedCrossing || (first && second && ![...first].some(id => second.has(id)))
  }
  const base = people.filter(p => Object.entries(attributes).every(([key, value]) => !value || p[key] === value) ||
    (mode === 'person' && p.id === selected))
  const eligible = new Set(base.map(p => p.id))
  const selectedTypes = state.types ?? []
  let filtered = links.filter(link => !selectedTypes.length || link.tags.some(tag => selectedTypes.includes(tag)))
  filtered = filtered.filter(l => eligible.has(l.a) && eligible.has(l.b))
  let visible = eligible
  let direct = new Set()
  if (mode === 'person') {
    const recorded = filtered
    direct = mutual ? mutualConnections(recorded, selected, mutual) : neighbors(filtered, selected)
    visible = new Set([selected, ...direct, ...(mutual ? [mutual] : [])])
    if (mutual) filtered = recorded
    else if (second) {
      for (const id of neighbors(recorded, selected)) {
        for (const peer of neighbors(recorded, id)) visible.add(peer)
      }
    }
  } else if (mode === 'group') {
    visible = new Set([...groups, ...suggested].find(item => item.id === group)?.members ?? [])
  } else if (mode === 'overview') {
    visible = new Set(suggested.flatMap(item => item.members))
  }
  filtered = filtered.filter(l => visible.has(l.a) && visible.has(l.b))
    .map(l => ({ ...l, crossing: Boolean(crossesGroups(l)) }))
    .filter(l => !between || l.crossing)
  const linked = new Set(filtered.flatMap(l => [l.a, l.b]))
  return {
    people: base.filter(p => visible.has(p.id) && (!hideIsolates || linked.has(p.id) || p.id === selected)),
    links: filtered, memberships, direct,
  }
}
