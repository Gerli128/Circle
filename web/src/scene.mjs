import {
  WebGLRenderer,
  PerspectiveCamera,
  Scene,
  Vector3,
  Object3D,
  Color,
  InstancedMesh,
  SphereGeometry,
  CylinderGeometry,
  MeshBasicMaterial,
  MeshStandardMaterial,
  AmbientLight,
  DirectionalLight,
  Box3,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { palette, thickness } from './graph.mjs'
import { displayName } from './directory-data.mjs'

export function createScene(canvas, overlay, select, failed) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) throw Error('WebGL unavailable')
  const renderer = new WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
  })
  const ctx = overlay.getContext('2d')
  const camera = new PerspectiveCamera(42, 1, 0.1, 100000)
  camera.position.z = 300
  const controls = new OrbitControls(camera, canvas)
  controls.minDistance = 12
  controls.maxDistance = 50000
  const scene = new Scene()
  const light = new DirectionalLight(0xffffff, 2.3)
  light.position.set(-4, 7, 5)
  scene.add(light, new AmbientLight(0xffffff, 1.55))
  const sphere = new SphereGeometry(1, 14, 10),
    rod = new CylinderGeometry(1, 1, 1, 7)
  const surface = new MeshStandardMaterial({ roughness: 0.45 })
  const ink = new MeshBasicMaterial({
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  })
  const axis = new Vector3(0, 1, 0),
    temp = new Object3D(),
    color = new Color()
  const direction = new Vector3(),
    projected = new Vector3()
  let dots,
    lines,
    nodes = [],
    labels = true,
    hover,
    frame = 0,
    transition,
    width,
    height
  const events = new AbortController()
  const listen = (name, fn) =>
    canvas.addEventListener(name, fn, { signal: events.signal })
  listen('webglcontextlost', failed)
  function request() {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function cancel() {
    transition = null
  }
  controls.addEventListener('start', cancel)
  controls.addEventListener('change', request)
  function fit(reset = false, animate = true) {
    if (!nodes.length || !width) return
    const box = new Box3()
    for (const n of nodes) box.expandByPoint(n.point)
    const center = box.getCenter(new Vector3())
    const unit = reset
      ? new Vector3(0, 0, 1)
      : camera.position.clone().sub(controls.target).normalize()
    const right = new Vector3().crossVectors(camera.up, unit).normalize()
    const up = new Vector3().crossVectors(unit, right)
    const slope = Math.tan((camera.fov * Math.PI) / 360)
    let distance = 115
    for (const n of nodes) {
      direction.subVectors(n.point, center)
      distance = Math.max(
        distance,
        direction.dot(unit) +
          (1.16 *
            Math.max(
              (Math.abs(direction.dot(right)) + 15) / camera.aspect,
              Math.abs(direction.dot(up)) + 15,
            )) /
            slope,
      )
    }
    transition = {
      start: performance.now(),
      from: controls.target.clone(),
      center,
      before: camera.position.clone(),
      after: unit.multiplyScalar(distance).add(center),
      duration:
        animate && !matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 360
          : 0,
    }
    request()
  }
  function draw(now) {
    frame = 0
    if (transition) {
      const t = transition
      const progress = t.duration
        ? Math.min(1, Math.max(0, (now - t.start) / t.duration))
        : 1
      const ease = progress * progress * (3 - 2 * progress)
      controls.target.lerpVectors(t.from, t.center, ease)
      camera.position.lerpVectors(t.before, t.after, ease)
      controls.update()
      if (progress === 1) transition = null
      else request()
    }
    renderer.render(scene, camera)
    ctx.clearRect(0, 0, width, height)
    const occupied = []
    for (const n of nodes) {
      projected.copy(n.point).applyMatrix4(camera.matrixWorldInverse)
      n.radius =
        (n.size * height * camera.projectionMatrix.elements[5]) /
        (-2 * projected.z)
      projected.applyMatrix4(camera.projectionMatrix)
      n.x = ((1 + projected.x) * width) / 2
      n.y = ((1 - projected.y) * height) / 2
      n.visible =
        Math.abs(projected.z) < 1 &&
        n.x >= 0 &&
        n.x <= width &&
        n.y >= 0 &&
        n.y <= height
    }
    function annotate(n) {
      if (!n?.visible) return
      const active = n === hover || n.highlight
      if (active) {
        ctx.strokeStyle = '#d7f5a5'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.radius + 4, 0, 2 * Math.PI)
        ctx.stroke()
      }
      if (
        !active &&
        (!labels || occupied.length >= Math.min(65, (width * height) / 8000))
      )
        return
      const w = n.width + 14
      const x = Math.max(2, Math.min(width - w - 2, n.x - w / 2))
      let y = n.y + n.radius + 8
      if (y + 22 > height) y = n.y - n.radius - 30
      if (
        !active &&
        occupied.some(
          (b) => Math.abs(b.y - y) < 25 && b.x < x + w + 4 && x < b.x + b.w + 4,
        )
      )
        return
      occupied.push({ x, y, w })
      ctx.fillStyle = active ? '#d7f5a5' : '#0a1014d9'
      ctx.beginPath()
      ctx.roundRect(x, y, w, 21, 6)
      ctx.fill()
      ctx.fillStyle = active ? '#14200e' : '#e2e9e7'
      ctx.fillText(n.name, x + 7, y + 15)
    }
    annotate(hover)
    for (const n of nodes) if (n !== hover) annotate(n)
  }
  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height) return
    const ratio = Math.min(2, devicePixelRatio)
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height, false)
    overlay.width = width * ratio
    overlay.height = height * ratio
    ctx.scale(ratio, ratio)
    ctx.font = '500 12px system-ui'
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    fit(false, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  function pick(e) {
    const box = canvas.getBoundingClientRect()
    let best,
      score = Infinity
    for (const n of nodes) {
      if (!n.visible) continue
      const d = Math.hypot(
        n.x - e.clientX + box.left,
        n.y - e.clientY + box.top,
      )
      if (
        d < Math.max(n.radius, e.pointerType === 'touch' ? 19 : 10) &&
        d < score
      ) {
        best = n
        score = d
      }
    }
    return best
  }
  let tap
  listen('pointerdown', (e) => {
    tap = e.isPrimary && e.button === 0 ? e : null
  })
  listen('pointermove', (e) => {
    if (tap && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 5)
      tap = null
    if (e.buttons || e.pointerType !== 'mouse') return
    const next = pick(e)
    if (next !== hover) {
      hover = next
      canvas.style.cursor = hover ? 'pointer' : ''
      request()
    }
  })
  listen('pointerleave', () => {
    hover = null
    request()
  })
  listen('pointercancel', () => {
    tap = null
  })
  listen('pointerup', (e) => {
    const hit = tap?.pointerId === e.pointerId && pick(e)
    tap = null
    if (hit) select(hit.id)
  })
  function remove() {
    for (const mesh of [dots, lines])
      if (mesh) {
        scene.remove(mesh)
        mesh.dispose()
      }
  }
  function update(view, positions, state, refit) {
    remove()
    hover = null
    labels = state.labels
    nodes = view.people
      .map((p) => {
        const name = displayName(p).slice(0, 24)
        const selected = p.id === state.selected
        const highlight = selected || state.matches.has(p.id)
        return {
          id: p.id,
          name,
          highlight,
          selected,
          width: ctx.measureText(name).width,
          size: selected ? 10 : highlight ? 8 : 6,
          point: new Vector3(...positions.get(p.id)),
        }
      })
      .sort(
        (a, b) =>
          Number(b.selected) - Number(a.selected) ||
          Number(b.highlight) - Number(a.highlight),
      )
    const index = new Map(nodes.map((n) => [n.id, n.point]))
    dots = new InstancedMesh(sphere, surface, nodes.length)
    nodes.forEach((n, i) => {
      temp.position.copy(n.point)
      temp.scale.setScalar(n.size)
      temp.updateMatrix()
      dots.setMatrixAt(i, temp.matrix)
      dots.setColorAt(i, color.set(n.highlight ? '#c5ff75' : '#c2e4dc'))
    })
    const pairs = new Map()
    for (const link of view.links) {
      const key = link.a + '/' + link.b
      if (!pairs.has(key)) pairs.set(key, [])
      pairs.get(key).push(link)
    }
    lines = new InstancedMesh(rod, ink, view.links.length)
    let i = 0
    for (const pair of pairs.values()) {
      const a = index.get(pair[0].a),
        b = index.get(pair[0].b)
      direction.subVectors(b, a)
      const length = direction.length()
      temp.quaternion.setFromUnitVectors(axis, direction.normalize())
      const across = new Vector3(1, 0, 0).applyQuaternion(temp.quaternion)
      pair.forEach((edge, j) => {
        temp.position
          .lerpVectors(a, b, 0.5)
          .addScaledVector(
            across,
            (j - (pair.length - 1) / 2) * Math.min(5, 10 / (pair.length - 1)),
          )
        const r = thickness(edge.level)
        temp.scale.set(r, length, r)
        temp.updateMatrix()
        lines.setMatrixAt(i, temp.matrix)
        lines.setColorAt(i++, color.set(palette[edge.type]))
      })
    }
    scene.add(dots, lines)
    if (refit) fit(refit === 'reset', refit !== 'initial')
    request()
  }
  return {
    update,
    fit,
    dispose() {
      events.abort()
      observer.disconnect()
      controls.dispose()
      cancelAnimationFrame(frame)
      remove()
      for (const resource of [sphere, rod, surface, ink, renderer])
        resource.dispose()
      renderer.forceContextLoss()
    },
  }
}
