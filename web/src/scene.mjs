import {
  WebGLRenderer,
  PerspectiveCamera,
  Scene,
  Vector3,
  Mesh,
  Color,
  BufferGeometry,
  BufferAttribute,
  ShaderMaterial,
  DoubleSide,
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
  // Two triangles per marker. Expand in camera space so small markers
  // remain legible at overview scale without tessellating thousands of spheres.

  const viewportHeight = { value: 1 }
  function material(vertex, fragment) {
    return new ShaderMaterial({
      side: DoubleSide,
      uniforms: { viewportHeight },
      vertexShader: `
        varying vec3 tint;
        varying vec2 local;
        attribute vec3 shade;
        attribute vec3 delta;
        attribute vec2 corner;
        attribute float radius;
        uniform float viewportHeight;
        void main(){
          tint=shade;
          local=corner;
          vec3 center=(modelViewMatrix*vec4(position,1.0)).xyz;
          float pixel=-2.0*center.z/(projectionMatrix[1][1]*viewportHeight);

          ${vertex}
          gl_Position=projectionMatrix*vec4(center,1.0);
        }`,
      fragmentShader: `
        varying vec3 tint;
        varying vec2 local;
        void main(){
          ${fragment}
          #include <colorspace_fragment>
        }`,
    })
  }
  const surface = material(
    'center.xy+=local*max(radius,2.4*pixel); center*=1.0-min(radius*0.8/max(-center.z,0.001),0.1);',
    `float d=dot(local,local);
    if(d>1.0)discard;
    vec3 normal=vec3(local,sqrt(1.0-d));
    float diffuse=max(0.0,dot(normal,normalize(vec3(-0.4,0.7,0.8))));
    gl_FragColor=vec4(tint*(0.42+0.85*diffuse)+0.3*pow(diffuse,18.0),1.0);`,
  )
  const ink = material(
    `vec3 along=mat3(modelViewMatrix)*delta;
    vec3 side=cross(along,center);
    center+=along*local.y*0.5+side/max(length(side),0.00001)*local.x*max(radius,pixel*radius*0.32);
    center*=1.00001;`,
    'gl_FragColor=vec4(tint*0.78,1.0);',
  )
  // Batch the vertices into two draws. Sharing a single index buffer per
  // batch avoids a per-instance dispatch cost on software WebGL drivers.
  function batch(count, material) {
    const geometry = new BufferGeometry()
    function attribute(name, size) {
      const data = new BufferAttribute(new Float32Array(count * 4 * size), size)
      geometry.setAttribute(name, data)
      return data
    }
    const position = attribute('position', 3),
      shade = attribute('shade', 3),
      radius = attribute('radius', 1),
      corner = attribute('corner', 2)
    const delta = material === ink ? attribute('delta', 3) : null
    const index = new Uint32Array(count * 6)
    geometry.setIndex(new BufferAttribute(index, 1))
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    if (count) scene.add(mesh)
    const color = new Color()
    let offset = 0
    function add(center, size, tint, span) {
      color.set(tint)
      const base = offset * 4
      index.set(
        [base, base + 1, base + 2, base + 2, base + 1, base + 3],
        offset++ * 6,
      )
      for (let j = 0; j < 4; j++) {
        const i = base + j
        position.setXYZ(i, center.x, center.y, center.z)
        shade.setXYZ(i, color.r, color.g, color.b)
        radius.setX(i, size)
        corner.setXY(i, j % 2 ? 1 : -1, j < 2 ? -1 : 1)
        if (delta) delta.setXYZ(i, span.x, span.y, span.z)
      }
    }
    return {
      add,
      dispose() {
        scene.remove(mesh)
        geometry.dispose()
      },
    }
  }
  const direction = new Vector3(),
    projected = new Vector3()
  let dots,
    lines,
    nodes = [],
    labels = true,
    hover,
    frame = 0,
    transition,
    exploring = false,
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
    exploring = true
  }
  controls.addEventListener('start', cancel)
  controls.addEventListener('change', request)
  function fit(reset = false, animate = true) {
    if (!nodes.length || !width) return
    exploring = false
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
      n.radius = Math.max(n.radius, 2.4)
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
        n !== hover &&
        !n.selected &&
        (!labels || occupied.length >= Math.min(65, (width * height) / 8000))
      )
        return
      n.width ??= ctx.measureText(n.name).width
      const w = n.width + 14
      const x = Math.max(2, Math.min(width - w - 2, n.x - w / 2))
      let y = n.y + n.radius + 8
      if (y + 22 > height) y = n.y - n.radius - 30
      if (
        n !== hover &&
        !n.selected &&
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
    viewportHeight.value = height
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
    dots?.dispose()
    lines?.dispose()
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
          width: undefined,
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
    dots = batch(nodes.length, surface)
    for (const n of nodes)
      dots.add(n.point, n.size, n.highlight ? '#c5ff75' : '#c2e4dc')
    const pairs = new Map()
    for (const link of view.links) {
      const key = link.a + '/' + link.b
      if (!pairs.has(key)) pairs.set(key, [])
      pairs.get(key).push(link)
    }
    lines = batch(view.links.length, ink)
    const center = new Vector3(),
      across = new Vector3()
    for (const pair of pairs.values()) {
      const a = index.get(pair[0].a),
        b = index.get(pair[0].b)
      direction.subVectors(b, a)
      across.set(0, 1, 0).cross(direction)
      if (!across.lengthSq()) across.set(1, 0, 0)
      across.normalize()
      pair.forEach((edge, j) => {
        const offset =
          (j - (pair.length - 1) / 2) * Math.min(5, 10 / (pair.length - 1))
        center.lerpVectors(a, b, 0.5).addScaledVector(across, offset)
        lines.add(center, thickness(edge.level), edge.crossing ? '#f1bb72' : palette[edge.type] ?? '#63d7be', direction)
      })
    }
    if (refit && !(refit === 'update' && exploring))
      fit(refit === 'reset', refit !== 'initial')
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
      for (const resource of [surface, ink, renderer]) resource.dispose()
      renderer.forceContextLoss()
    },
  }
}
