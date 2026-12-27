import { displayName } from './directory-data.mjs'
import { palette, matches, visibleGraph } from './graph.mjs'

export function mountNetwork(root, selected, canEdit, profile, connect) {
  root.innerHTML = `
    <div class="network-tools">
      <input type="search" aria-label="Find a person" placeholder="Name or student ID" autocomplete="off">
      <button id="browse" aria-expanded="false">People</button>
      <button id="filters" aria-expanded="false">Filters</button>
      <button id="fit">Fit all</button><button id="reset">Reset</button>
      ${canEdit ? '<button class="primary" id="addLink">＋ Connection</button>' : ''}
    </div>
    <div class="graph-panel" hidden>
      <select aria-label="Relationship type"><option value="">All types</option>${Object.keys(
        palette,
      )
        .map((t) => '<option>' + t + '</option>')
        .join('')}</select>
      <select aria-label="Minimum strength">${[1, 2, 3, 4, 5].map((i) => '<option value="' + i + '">Strength ≥ ' + i + '</option>').join('')}</select>
      <label><input type="checkbox" checked> Labels</label>
    </div>
    <div class="people-list" hidden></div>
    <div class="graph-info">
      <strong></strong><span role="status"></span>
      <button id="all">All people</button><button id="group">Isolate group</button>
      <button id="open">Open profile</button>
    </div>
    <div class="network-shell">
      <canvas aria-label="3D relationship network"></canvas><canvas aria-hidden="true"></canvas>
      <span class="loading">Preparing network…</span>
    </div>
    <div class="legend">${Object.entries(palette)
      .map(
        ([t, c]) =>
          '<span><i style="background:' + c + '"></i>' + t + '</span>',
      )
      .join('')}
    <span>Thin to thick · 1–5</span></div>
    <div class="network-note">Only recorded connections are shown. Distance does not prove friendship. Conflict never attracts.</div>
    <div class="network-note">Drag to rotate · right-drag or use two fingers to pan · scroll or pinch to zoom · select to focus</div>`
  const $ = (s) => root.querySelector(s)
  const shell = $('.network-shell'),
    loading = $('.loading'),
    search = $('input'),
    list = $('.people-list'),
    panel = $('.graph-panel')
  const state = {
    selected,
    group: false,
    type: '',
    level: 1,
    labels: true,
    matches: new Set(),
  }
  let people = [],
    links = [],
    positions,
    scene,
    worker,
    disposed = false,
    failed = false,
    signature,
    identity
  function toggle(button, container, open) {
    container.hidden = !open
    $(button).setAttribute('aria-expanded', String(open))
  }
  function choose(id) {
    if (id && id === state.selected && !state.group) return profile(id)
    state.selected = id
    state.group = false
    search.value = ''
    toggle('#browse', list, failed)
    render(true)
  }
  function render(refit = false) {
    const current = people.find((p) => p.id === state.selected)
    if (!current) {
      state.selected = ''
      state.group = false
    }
    const view = visibleGraph(people, links, state)
    const results = search.value.trim()
      ? people.filter((p) => matches(p, search.value))
      : people
    state.matches = new Set(search.value.trim() ? results.map((p) => p.id) : [])
    $('.graph-info strong').textContent = current
      ? displayName(current)
      : 'All people'
    $('[role=status]').textContent = !people.length
      ? 'No people yet'
      : view.people.length +
        (view.people.length === 1 ? ' person · ' : ' people · ') +
        (view.links.length
          ? view.links.length +
            (view.links.length === 1 ? ' connection' : ' connections')
          : links.length
            ? 'No matching connections'
            : 'No connections recorded yet')
    for (const id of ['#open', '#group', '#all']) $(id).hidden = !current
    $('#group').textContent = state.group
      ? 'Direct connections'
      : 'Isolate group'
    $('#filters').textContent =
      state.type || state.level > 1 ? 'Filters •' : 'Filters'
    if (!list.hidden) {
      list.replaceChildren()
      if (!results.length) list.textContent = 'No matches'
      const direct = new Map()
      for (const e of view.links) {
        if (e.a !== state.selected && e.b !== state.selected) continue
        const id = e.a === state.selected ? e.b : e.a
        if (!direct.has(id)) direct.set(id, [])
        direct.get(id).push(e.type + ' ' + e.level + '/5')
      }
      for (const p of [...results].sort(
        (a, b) => Number(direct.has(b.id)) - Number(direct.has(a.id)),
      )) {
        const button = document.createElement('button')
        button.textContent = [
          displayName(p),
          p.sid || p.id.slice(0, 8),
          ...(direct.get(p.id) ?? []),
        ].join(' · ')
        button.onclick = () => choose(p.id)
        list.append(button)
      }
    }
    if (failed) return
    shell.hidden = !people.length
    shell.inert = !positions
    if (scene && positions) {
      scene.update(view, positions, state, refit)
      shell.classList.remove('pending')
      loading.hidden = true
    }
  }
  function fallback() {
    if (disposed || failed) return
    failed = true
    worker?.terminate()
    scene?.dispose()
    shell.hidden = true
    $('#fit').hidden = true
    loading.remove()
    shell.after(loading)
    loading.hidden = false
    loading.textContent =
      '3D unavailable. Choose a person and open their profile to inspect connections.'
    toggle('#browse', list, true)
    render()
  }
  import('./scene.mjs')
    .then(({ createScene }) => {
      if (disposed || failed) return
      scene = createScene($('canvas'), $('canvas + canvas'), choose, fallback)
      render('initial')
    })
    .catch(fallback)
  $('#browse').onclick = () => {
    toggle('#browse', list, list.hidden)
    render()
  }
  $('#filters').onclick = () => toggle('#filters', panel, panel.hidden)
  $('#fit').onclick = () => scene?.fit()
  $('#all').onclick = () => choose('')
  $('#group').onclick = () => {
    state.group = !state.group
    render(true)
  }
  $('#open').onclick = () => profile(state.selected)
  if (canEdit) $('#addLink').onclick = () => connect(state.selected)
  search.oninput = () => {
    const wasFocused = !!state.selected
    state.selected = ''
    state.group = false
    toggle('#browse', list, failed || !!search.value)
    render(wasFocused)
  }
  search.onkeydown = (e) => {
    if (e.key === 'Enter' && state.matches.size === 1)
      choose([...state.matches][0])
  }
  panel.onchange = () => {
    state.type = $('select').value
    state.level = +$('select + select').value
    state.labels = $('[type=checkbox]').checked
    render(!!state.selected)
  }
  $('#reset').onclick = () => {
    $('select').value = search.value = ''
    $('select + select').value = '1'
    $('[type=checkbox]').checked = true
    toggle('#filters', panel, false)
    toggle('#browse', list, failed)
    Object.assign(state, {
      type: '',
      level: 1,
      labels: true,
      selected: '',
      group: false,
    })
    render('reset')
  }
  return {
    receive(next, relationships) {
      const ids = next.map((p) => p.id)
      const edges = relationships.map(({ a, b, type, level }) => ({
        a,
        b,
        type,
        level,
      }))
      const key = JSON.stringify([ids, edges])
      const names = JSON.stringify(
        next.map(({ name, cn, sid }) => [name, cn, sid]),
      )
      if (key === signature && names === identity) return
      people = next
      links = edges
      identity = names
      if (key === signature || failed) return render()
      const initial = signature === undefined || !positions?.size
      signature = key
      worker?.terminate()
      const previous = positions
      positions = null
      loading.hidden = false
      shell.classList.toggle(
        'pending',
        !!previous && previous.size > ids.length,
      )
      render()
      try {
        const job = new Worker(
          new URL('./layout.worker.mjs', import.meta.url),
          { type: 'module' },
        )
        worker = job
        job.onerror = fallback
        job.onmessage = ({ data }) => {
          if (disposed || failed || worker !== job) return
          job.terminate()
          positions = data.positions
          render(initial ? 'initial' : 'update')
        }
        job.postMessage({ ids, edges, previous })
      } catch {
        fallback()
      }
    },
    dispose() {
      disposed = true
      worker?.terminate()
      scene?.dispose()
    },
  }
}
