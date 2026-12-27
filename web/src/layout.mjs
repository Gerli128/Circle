import { components, spring } from './graph.mjs'

// Simulate positive components separately. Pack their settled
// bounds independently so singletons do not collapse into larger clusters.
export function layout(ids, edges, previous = new Map()) {
  const groups = components(
    ids,
    edges.filter((e) => e.type !== 'Conflict'),
  ).sort((a, b) => b.length - a.length)
  const points = new Map()
  const bodies = groups.map((group, k) => {
    const center = previous.get(group[0]) ?? [0, 0, 0]
    const nodes = group.map((id, i) => {
      const angle = i * 2.399963 + k
      const r = 25 * Math.sqrt(i)
      const old = previous.get(id)
      const [x, y, z] = old
        ? old.map((v, j) => v - center[j])
        : [
            r * Math.cos(angle),
            r * Math.sin(angle),
            r * Math.sin(angle * 1.7) * 0.75,
          ]
      const p = { id, x, y, z, dx: 0, dy: 0, dz: 0, degree: 0, body: k }
      points.set(id, p)
      return p
    })
    return { nodes, constraints: [], margin: 32 }
  })
  for (const edge of edges) {
    const a = points.get(edge.a),
      b = points.get(edge.b)
    if (a.body !== b.body) {
      for (const p of [a, b])
        bodies[p.body].margin = Math.max(
          bodies[p.body].margin,
          60 + 5 * edge.level,
        )
      continue
    }
    a.degree++
    b.degree++
    bodies[a.body].constraints.push({ a, b, edge })
  }
  const result = new Map()
  const placed = []
  let cursor = 0
  for (const { nodes, constraints, margin } of bodies) {
    if (nodes.length > 1) relax(nodes, constraints)
    let radius = 0
    for (const n of nodes) radius = Math.max(radius, Math.hypot(n.x, n.y, n.z))
    radius += margin
    let x, y, z
    // Reuse the centroid if a changed component still fits there.
    const old = nodes.map((n) => previous.get(n.id)).filter(Boolean)
    const mean = (j) => old.reduce((sum, p) => sum + p[j], 0) / old.length
    if (old.length) [x, y, z] = [mean(0), mean(1), mean(2)]
    let trial = nodes.length === 1 ? cursor : 0
    while (
      x === undefined ||
      placed.some(
        (p) => (p.x - x) ** 2 + (p.y - y) ** 2 < (radius + p.radius) ** 2,
      )
    ) {
      const angle = trial * 2.399963 + 0.25
      const r = 34 * Math.sqrt(trial++)
      x = 1.45 * r * Math.cos(angle)
      y = r * Math.sin(angle)
      z = 0.23 * r * Math.sin(angle * 1.4)
    }
    if (nodes.length === 1) cursor = trial
    placed.push({ x, y, z, radius })
    for (const n of nodes) result.set(n.id, [x + n.x, y + n.y, z + n.z])
  }
  return result
}

function force(a, b, dx, dy, dz, f) {
  a.dx += dx * f
  a.dy += dy * f
  a.dz += dz * f
  b.dx -= dx * f
  b.dy -= dy * f
  b.dz -= dz * f
}

function relax(nodes, constraints) {
  const rounds = 72
  for (let t = 0; t < rounds; t++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      for (let j = 0; j < i; j++) {
        const b = nodes[j]
        const x = a.x - b.x,
          y = a.y - b.y,
          z = a.z - b.z
        const d2 = x * x + y * y + z * z + 1
        if (d2 < 90000) force(a, b, x, y, z, 4500 / (d2 * Math.sqrt(d2)))
      }
    }
    for (const { a, b, edge } of constraints) {
      const x = b.x - a.x,
        y = b.y - a.y,
        z = b.z - a.z
      const d = Math.sqrt(x * x + y * y + z * z) || 1
      force(
        a,
        b,
        x,
        y,
        z,
        spring(d, edge) / d / Math.sqrt(Math.max(a.degree, b.degree)),
      )
    }
    const cooling = 1 - t / rounds
    for (const p of nodes) {
      const step =
        cooling *
        Math.min(
          1,
          18 / (Math.sqrt(p.dx * p.dx + p.dy * p.dy + p.dz * p.dz) || 1),
        )
      p.x += (p.dx - p.x * 0.006) * step
      p.y += (p.dy - p.y * 0.006) * step
      p.z += (p.dz - p.z * 0.006) * step
      p.dx = p.dy = p.dz = 0
    }
  }
  const mean = (k) => nodes.reduce((sum, n) => sum + n[k], 0) / nodes.length
  const x = mean('x'),
    y = mean('y'),
    z = mean('z')
  for (const n of nodes) {
    n.x -= x
    n.y -= y
    n.z -= z
  }
}
