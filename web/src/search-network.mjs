import { displayName } from './directory-data.mjs'
import { isFriendship, normalize, pairKey, suggestGroups } from './social.mjs'

export function uniqueConnections(people, links) {
  const ids = new Set(people.map(person => person.id))
  const pairs = new Map()
  for (const link of links) {
    if (link.derived || link.a === link.b || !ids.has(link.a) || !ids.has(link.b)) continue
    const key = pairKey(link.a, link.b)
    if (!pairs.has(key) || +link.level > +pairs.get(key).level) pairs.set(key, link)
  }
  return [...pairs.values()]
}

function adjacency(people, links) {
  const graph = new Map(people.map(person => [person.id, new Set()]))
  for (const { a, b } of links) {
    graph.get(a).add(b)
    graph.get(b).add(a)
  }
  return graph
}

export function networkMetrics(people, links, groups) {
  const recorded = uniqueConnections(people, links)
  const friendships = uniqueConnections(people, links.filter(isFriendship))
  const graph = adjacency(people, recorded)
  const manual = new Map(people.map(person => [person.id, []]))
  for (const group of groups) {
    for (const id of new Set(group.members)) manual.get(id)?.push(group)
  }
  let communities
  function suggested() {
    communities ??= suggestGroups(people, friendships)
    return communities
  }
  return { graph, friendships, manual, suggested }
}

export function findNetwork(query, people, getMetrics) {
  const text = query.replace(/^(?:show|list|find)\s+/i, '')
  const ordered = (map, format) => ({
    people: map.map(row => row.person), details: Object.fromEntries(map.map(row => [row.person.id, format(row)])),
  })
  function degrees() {
    const { graph } = getMetrics()
    return people.map(person => ({ person, value: graph.get(person.id).size }))
      .sort((a, b) => b.value - a.value || displayName(a.person).localeCompare(displayName(b.person)))
  }
  const connectionDetail = ({ value }) => value + ' recorded connection' + (value === 1 ? '' : 's')
  let match
  if ((match = /^(?:top\s+(-?\d+)\s+)?most connected(?: (?:people|students|profiles))?$/i.exec(text))) {
    const limit = Number(match[1] ?? 10)
    if (limit < 1 || limit > 100) return { message: 'Choose a ranking limit from 1 through 100.' }
    return { message: 'Top ' + limit + ' profiles by recorded connections',
      ...ordered(degrees().filter(row => row.value > 0).slice(0, limit), connectionDetail) }
  }
  if ((match = /^(?:(?:who has|(?:people|students|profiles) with)\s+)?(?:(more than|fewer than|less than|exactly|over|under)\s+)?(-?\d+)\s+(?:recorded\s+)?connections?$/i.exec(text))) {
    const limit = Number(match[2]), operator = normalize(match[1] || 'exactly')
    if (!Number.isSafeInteger(limit) || limit < 0) return { message: 'Enter a nonnegative whole number of connections.' }
    const rows = degrees().filter(({ value }) => ['more than', 'over'].includes(operator) ? value > limit
      : ['fewer than', 'less than', 'under'].includes(operator) ? value < limit : value === limit)
    return { message: 'Profiles with ' + operator + ' ' + limit + ' recorded connections', ...ordered(rows, connectionDetail) }
  }
  if (/^(?:isolated (?:people|students|profiles)(?: with no recorded connections)?|(?:people|students|profiles) (?:with no|without) (?:recorded )?connections)$/i.test(text)) {
    return { message: 'Profiles with no recorded connections',
      ...ordered(degrees().filter(row => row.value === 0), connectionDetail) }
  }
  if (/^average (?:number of )?(?:recorded )?connections(?: per (?:person|profile))?$/i.test(text)) {
    const rows = degrees()
    return { message: rows.length ? 'Average recorded connections per profile: ' +
      (rows.reduce((sum, row) => sum + row.value, 0) / rows.length).toFixed(1) + ' across ' + rows.length + ' profiles'
      : 'No profiles available.' }
  }
  if (/^(?:who has|(?:people|students|profiles) with) the most mutual friends$/i.test(text)) {
    const graph = adjacency(people, getMetrics().friendships)
    // A common friend contributes once to each unordered pair of their friends.
    const ids = new Map(people.map(person => [person.id, person]))
    const pairs = new Map()
    let maximum = 0
    for (const neighbors of graph.values()) {
      const peers = [...neighbors]
      for (let i = 0; i < peers.length; i++) {
        for (const b of peers.slice(i + 1)) {
          const a = peers[i], key = pairKey(a, b)
          if (!pairs.has(key)) pairs.set(key, { a, b, count: 0 })
          maximum = Math.max(maximum, ++pairs.get(key).count)
        }
      }
    }
    const rows = [...pairs.values()].filter(row => row.count === maximum)
    return { message: maximum ? 'Pairs with the most mutual recorded friends (' + maximum + ')' : 'No mutual friendships recorded.',
      people: [...new Set(rows.flatMap(row => [row.a, row.b]))].map(id => ids.get(id)),
      table: { headers: ['First profile', 'Second profile', 'Mutual friends'], rows: rows.map(row =>
        [displayName(ids.get(row.a)), displayName(ids.get(row.b)), row.count]) } }
  }
  if (/^(?:who belongs to|(?:people|students|profiles) (?:belonging to|in|with)) multiple manual (?:friend )?groups$/i.test(text)) {
    const { manual } = getMetrics()
    const rows = people.map(person => ({ person, groups: manual.get(person.id) })).filter(row => row.groups.length > 1)
    return { message: 'Profiles belonging to multiple manual groups', ...ordered(rows, row => row.groups.map(group => group.name).join(' · ')) }
  }
  if ((match = /^largest (manual (?:friend )?groups?|suggested (?:communities|community|groups?))$/i.exec(text))) {
    const { manual, suggested } = getMetrics()
    const isManual = /^manual/i.test(match[1])
    const candidates = isManual ? [...new Set([...manual.values()].flat())] : suggested()
    const rows = candidates.map(group => ({ group, people: people.filter(person => group.members.includes(person.id)) }))
    const size = Math.max(0, ...rows.map(row => row.people.length))
    const largest = rows.filter(row => row.people.length === size)
    const label = isManual ? 'manual friend group' : 'suggested community'
    return { message: size ? 'Largest ' + label + ' · ' + size + ' profiles per group' : 'No ' + label + ' available.',
      groups: largest.map(row => row.group),
      people: [...new Set(largest.flatMap(row => row.people))] }
  }
  if ((match = /^(?:who connects|(?:people|students|profiles) (?:connecting|bridging))\s+(?:(two|the most) (?:suggested )?communities|(.+?)\s+(?:and|with)\s+(.+))$/i.exec(text))) {
    const { graph, suggested } = getMetrics()
    const communities = suggested()
    const byName = name => communities.find(group => normalize(group.name) === normalize(name.replace(/^"|"$/g, '')))
    const selected = match[2] ? [byName(match[2]), byName(match[3])] : null
    if (selected && (!selected.every(Boolean) || selected[0] === selected[1]))
      return { message: 'Use two different suggested community names, such as Suggested group 1 and Suggested group 2.' }
    const byMember = new Map(communities.flatMap(group => group.members.map(id => [id, group])))
    const rows = people.map(person => {
      const touched = [person.id, ...graph.get(person.id)].map(id => byMember.get(id)).filter(Boolean)
      return { person, groups: new Set(touched) }
    })
    const most = /^the most$/i.test(match[1] ?? '')
    const limit = most ? Math.max(2, ...rows.map(row => row.groups.size)) : 2
    const matching = rows.filter(row => selected ? selected.every(group => row.groups.has(group))
      : most ? row.groups.size === limit : row.groups.size >= limit)
    return { message: selected ? 'Profiles connecting ' + selected.map(group => group.name).join(' and ')
      : most ? 'Profiles connecting the most suggested communities' : 'Profiles connecting at least two suggested communities',
      ...ordered(matching, row => [...row.groups].map(group => group.name).join(' · ')) }
  }
  return null
}
