import test from 'node:test'
import assert from 'node:assert/strict'
import { layout } from '../../web/src/layout.mjs'
import {
  matches,
  visibleGraph,
  palette,
  spring,
  thickness,
} from '../../web/src/graph.mjs'
const ids = ['a', 'b', 'c', 'd']
const people = ids.map((id) => ({ id, name: id, cn: '示例', sid: '00-' + id }))
const links = [
  { a: 'a', b: 'b', type: 'Friends', level: '5' },
  { a: 'b', b: 'c', type: 'Conflict', level: '2' },
]
test('filters preserve isolates and only traverse eligible manual edges', () => {
  const view = (options) =>
    visibleGraph(people, links, { level: 1, ...options })
  assert.deepEqual(view({ type: 'Friends' }), { people, links: [links[0]] })
  assert.deepEqual(view({ selected: 'a' }).people, people.slice(0, 2))
  assert.deepEqual(
    view({ selected: 'a', group: true }).people,
    people.slice(0, 3),
  )
  assert.deepEqual(
    view({ selected: 'a', group: true, level: 3 }).people,
    people.slice(0, 2),
  )
  assert.deepEqual(view({ selected: 'd' }), { people: [people[3]], links: [] })
  assert.deepEqual(view({}), { people, links })
  assert.ok(matches(people[0], '00-A') && matches(people[0], '示'))
  assert.equal(new Set(Object.values(palette)).size, 7)
  for (let i = 1; i < 5; i++) assert.ok(thickness(i) < thickness(i + 1))
})
test('finite deterministic packing, distinct depth, stronger ties shorter, conflict never attracts', () => {
  assert.equal(layout([], []).size, 0)
  const positions = layout(ids, links)
  assert.deepEqual(positions, layout(ids, links))
  assert.equal(positions.size, 4)
  assert.ok(new Set([...positions.values()].map((v) => v[2])).size > 1)
  const distance = (type, level) => {
    const p = layout(['a', 'b'], [{ a: 'a', b: 'b', type, level }])
    return Math.hypot(...p.get('a').map((v, i) => v - p.get('b')[i]))
  }
  assert.ok(distance('Friends', 5) < distance('Friends', 1))
  assert.ok(distance('Conflict', 5) > distance('Friends', 1))
  assert.equal(spring(500, links[1]), 0)
  assert.ok(spring(40, links[1]) < 0)
  assert.deepEqual(
    layout([...ids, 'e'], links, positions).get('d'),
    positions.get('d'),
  )
})
