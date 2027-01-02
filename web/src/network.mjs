import { displayName } from './directory-data.mjs'
import { matches, palette } from './graph.mjs'
import { relationshipTypes, connectionTitle, groupColors, networkView, suggestGroups } from './social.mjs'
import { mountThreeD } from './network-3d.mjs'

const attributes = { year: 'School year', group: 'Class', country: 'Country', gender: 'Gender' }

function setOptions(select, first, entries, selected) {
  select.replaceChildren(new Option(first, ''), ...entries.map(([name, id]) => new Option(name, id)))
  select.value = selected
}

function mapPanel(view, suggested, map, canvas, open, state) {
  const { people, links, memberships, direct } = view
  const width = map.clientWidth || 320
  const maxColumns = Math.max(2, Math.floor(width / 146))
  const zones = new Map()
  for (const person of people) {
    const cluster = memberships.get(person.id)
    const key = state.mode === 'person' ? (
      person.id === state.selected ? 'Focus' : direct.has(person.id) ? 'Direct connections' : 'Second degree'
    ) : cluster ?? 'Other people'
    if (!zones.has(key)) zones.set(key, [])
    zones.get(key).push(person)
  }
  const positions = new Map()
  const layout = document.createDocumentFragment()
  let y = 10
  for (const [zone, people] of zones) {
    const color = Number.isInteger(zone) ? groupColors[zone % groupColors.length] : '#8292a4'
    const columns = Math.min(maxColumns, Math.max(1, Math.ceil(Math.sqrt(people.length * 1.3))))
    const rowHeight = width < 520 ? 55 : 68
    const spacing = Math.min(200, (width - 22) / columns)
    const height = 49 + rowHeight * Math.ceil(people.length / columns)
    const region = document.createElement('section')
    region.className = 'network-zone'
    region.style.setProperty('--zone-color', color)
    region.style.top = y + 'px'
    region.style.height = height + 'px'
    const title = document.createElement('h3')
    title.textContent = suggested[zone]?.name ?? zone
    region.append(title)
    people.forEach((person, index) => {
      const button = document.createElement('button')
      const rowIndex = Math.floor(index / columns)
      const inRow = Math.min(columns, people.length - rowIndex * columns)
      const x = (width - 22) / 2 + (index % columns - (inRow - 1) / 2) * spacing
      const row = 55 + rowHeight * rowIndex
      button.textContent = displayName(person)
      button.title = [displayName(person), person.sid].filter(Boolean).join(' · ')
      button.dataset.person = person.id
      button.style.left = x + 'px'
      button.style.top = row + 'px'
      button.style.zIndex = '2'
      button.classList.toggle('network-selected', person.id === state.selected)
      button.classList.toggle('network-match', state.matches.has(person.id))
      button.onclick = () => open(person.id)
      positions.set(person.id, [x + 11, y + row + 1])
      region.append(button)
    })
    layout.append(region)
    y += height + 12
  }
  const focused = document.activeElement?.dataset.person
  map.querySelector('.network-zones').replaceChildren(layout)
  if (focused) [...map.querySelectorAll('button')].find(button => button.dataset.person === focused)?.focus({ preventScroll: true })
  const scale = Math.min(2, devicePixelRatio)
  canvas.width = width * scale
  canvas.height = Math.max(185, y) * scale
  canvas.style.width = width + 'px'
  canvas.style.height = Math.max(185, y) + 'px'
  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(scale, scale)
  for (const link of links) {
    const a = positions.get(link.a), b = positions.get(link.b)
    if (!a || !b) continue
    context.beginPath()
    context.moveTo(...a)
    context.lineTo(...b)
    context.strokeStyle = link.crossing ? '#f1bb72' : palette[link.type] ?? '#63d7be'
    context.globalAlpha = link.crossing ? 0.95 : 0.48
    context.lineWidth = link.derived ? 1 : 0.6 + +link.level * 0.48
    context.setLineDash(link.derived ? [5, 4] : [])
    context.stroke()
  }
}

export function mountNetwork(root, initial, canEdit, open, connect, editGroup, initialGroup, inspect) {
  root.innerHTML = `
    <div class="network-tools">
      <label class="network-mode">View <select aria-label="Network view">
        <option value="overview">Group overview</option><option value="person">Individual focus</option>
        <option value="group">Group focus</option><option value="full">Full network</option>
      </select></label>
      <input type="search" aria-label="Find a person" placeholder="Name, nickname or student ID" autocomplete="off">
      <button id="browse" aria-expanded="false">People</button>
      <button id="filters" aria-expanded="false">Filters</button>
      <button id="dimension" aria-pressed="false">3D</button><button id="fit" hidden>Fit all</button>
      ${canEdit ? '<button id="addLink">＋ Connection</button><button id="addGroup">＋ Group</button>' : ''}
    </div>
    <div class="graph-panel" hidden>
      <fieldset><legend>Relationship type · match any</legend>
        ${relationshipTypes.map(type => '<label><input type="checkbox" name="kind" value="' + type + '"> ' + type + '</label>').join('')}
      </fieldset>
      ${Object.entries(attributes).map(([id, label]) => '<label>' + label + '<select data-attribute="' + id + '"></select></label>').join('')}
      <label><input id="hideIsolates" type="checkbox"> Hide people without visible links</label>
      <label><input id="between" type="checkbox"> Between groups only</label>
      <label id="labelSwitch" hidden><input id="graphLabels" type="checkbox" checked> Labels</label>
      <button id="reset">Reset filters</button>
    </div>
    <div class="people-list" hidden></div>
    <div class="graph-info">
      <strong></strong><span role="status"></span>
      <label id="groupPicker" hidden>Group <select aria-label="Choose group"></select></label>
      <button id="editGroup" hidden>Edit group</button>
      <label id="degree" hidden><input type="checkbox"> Include second degree</label>
      <label id="mutualPicker" hidden>Mutual connections with <select aria-label="Mutual connections with"></select></label>
      <button id="open" hidden>Open profile</button>
    </div>
    <p class="network-guide">These connections reflect the maintainers’ observations. Some relationships may be missing.</p>
    <p id="graphFallback" class="network-guide" role="status" hidden></p>
    <div class="network-map" tabindex="0" role="region" aria-label="2D relationship network">
      <canvas aria-hidden="true"></canvas><div class="network-zones"></div>
    </div>
    <div class="network-shell" hidden>
      <canvas aria-label="3D relationship network"></canvas><canvas aria-hidden="true"></canvas>
      <span class="loading" hidden>Preparing network…</span>
    </div>
    <div class="legend"><span><i style="background:#63d7be"></i>Recorded connection</span>
      <span><i style="background:#f1bb72"></i>Connections between groups</span>
    </div>
    <details id="edges"><summary>Inspect visible connections</summary><div></div></details>
    <p id="graphHint" class="network-guide" hidden>Drag to rotate. Right-drag or use two fingers to pan. Scroll or pinch to zoom.</p>
  `
  const $ = selector => root.querySelector(selector)
  const map = $('.network-map'), shell = $('.network-shell'), search = $('[type=search]')
  const mode = $('.network-mode select'), list = $('.people-list'), filters = $('.graph-panel')
  const groupPicker = $('#groupPicker select'), mutualPicker = $('#mutualPicker select')
  const state = {
    mode: initialGroup ? 'group' : initial ? 'person' : 'overview', selected: initial, group: initialGroup ?? '', second: false, types: [], attributes: {}, hideIsolates: false, between: false, mutual: '', labels: true, matches: new Set(),
  }
  let people = [], links = [], groups = [], suggested = [], renderer, view, threeD = false
  let mapWidth
  const observer = new ResizeObserver(() => {
    if (threeD || !view || map.clientWidth === mapWidth) return
    mapWidth = map.clientWidth
    mapPanel(view, suggested, map, map.querySelector('canvas'), open, state)
  })
  observer.observe(map)
  function renderEdges() {
    const names = new Map(people.map(p => [p.id, [displayName(p), p.sid].filter(Boolean).join(' · ')]))
    $('#edges div').replaceChildren(...view.links.map(link => {
      const button = document.createElement('button')
      button.textContent = names.get(link.a) + ' ↔ ' + names.get(link.b) + ' · ' + connectionTitle(link)
      button.onclick = () => inspect(link.id)
      return button
    }))
  }
  $('#edges').ontoggle = () => { if ($('#edges').open) renderEdges() }

  function toggle(button, target, visible) {
    target.hidden = !visible
    $(button).setAttribute('aria-expanded', String(visible))
  }
  function choose(id) {
    state.selected = id
    state.mutual = ''
    state.mode = 'person'
    search.value = ''
    toggle('#browse', list, false)
    render()
  }
  function render() {
    mode.value = state.mode
    const current = people.find(person => person.id === state.selected)
    if (!people.some(person => person.id === state.mutual)) state.mutual = ''
    setOptions(mutualPicker, 'Choose a person', people.filter(person => person.id !== state.selected)
      .map(person => [[displayName(person), person.sid].filter(Boolean).join(' · '), person.id]), state.mutual)
    const allGroups = [...groups, ...suggested]
    if (!allGroups.some(group => group.id === state.group)) state.group = allGroups[0]?.id ?? ''
    const selectedGroup = allGroups.find(group => group.id === state.group)
    setOptions(groupPicker, 'Choose group', allGroups.map(group =>
      [group.suggested ? group.name : group.name + ' · Manual', group.id]), state.group)
    const results = search.value.trim() ? people.filter(p => matches(p, search.value)) : people
    state.matches = new Set(search.value.trim() ? results.map(person => person.id) : [])
    view = networkView(people, links, groups, suggested, state)
    $('.graph-info strong').textContent = {
      overview: 'Suggested friendship groups',
      person: current ? displayName(current) : 'Choose a person',
      group: selectedGroup?.name ?? 'Choose a group',
      full: 'All people',
    }[state.mode]
    const visible = view.people.length
    const connections = view.links.length
    $('#edges').hidden = !connections
    if ($('#edges').open) renderEdges()
    $('.graph-info [role=status]').textContent = !people.length ? 'No people yet'
      : state.mode === 'overview' && !suggested.length ? 'No groups suggested from recorded ties'
      : visible + (visible === 1 ? ' person · ' : ' people · ') + (connections
        ? connections + (connections === 1 ? ' connection' : ' connections')
        : links.length ? 'No matching connections' : 'No connections recorded')
    $('#open').hidden = !current || state.mode !== 'person'
    $('#degree').hidden = state.mode !== 'person' || !current || Boolean(state.mutual)
    $('#mutualPicker').hidden = state.mode !== 'person' || !current
    $('#groupPicker').hidden = state.mode !== 'group'
    $('#editGroup').hidden = !canEdit || state.mode !== 'group' || !selectedGroup || selectedGroup.suggested
    $('#filters').textContent = state.types.length || Object.values(state.attributes).some(Boolean) ||
      state.hideIsolates || state.between ? 'Filters •' : 'Filters'
    if (!list.hidden) {
      list.replaceChildren()
      if (!results.length) list.textContent = 'No matches'
      for (const p of results) {
        const button = document.createElement('button')
        button.textContent = [displayName(p), p.sid].filter(Boolean).join(' · ')
        button.onclick = () => choose(p.id)
        list.append(button)
      }
    }
    if (threeD) renderer.update(view, state)
    else mapPanel(view, suggested, map, map.querySelector('canvas'), open, state)
  }

  function setThreeD(on) {
    threeD = on
    shell.hidden = !on
    map.hidden = on
    $('#fit').hidden = $('#labelSwitch').hidden = $('#graphHint').hidden = !on
    $('#dimension').setAttribute('aria-pressed', String(on))
    $('#dimension').textContent = on ? 'Back to 2D' : '3D'
    if (on) {
      $('#graphFallback').hidden = true
      renderer = mountThreeD(shell, open, () => {
        setThreeD(false)
        $('#graphFallback').textContent = '3D unavailable on this device. The 2D network is shown.'
        $('#graphFallback').hidden = false
      })
    } else renderer?.dispose()
    render()
  }

  mode.onchange = () => {
    state.mode = mode.value
    if (state.mode === 'person' && !state.selected) toggle('#browse', list, true)
    render()
  }
  $('#browse').onclick = () => { toggle('#browse', list, list.hidden); render() }
  $('#filters').onclick = () => toggle('#filters', filters, filters.hidden)
  $('#dimension').onclick = () => setThreeD(!threeD)
  $('#fit').onclick = () => renderer?.fit()
  $('#open').onclick = () => open(state.selected)
  $('#degree input').onchange = event => { state.second = event.target.checked; render() }
  groupPicker.onchange = () => { state.group = groupPicker.value; render() }
  mutualPicker.onchange = () => { state.mutual = mutualPicker.value; render() }
  if (canEdit) {
    $('#addLink').onclick = () => connect(state.selected)
    $('#addGroup').onclick = () => editGroup()
    $('#editGroup').onclick = () => editGroup(state.group)
  }
  search.oninput = () => { toggle('#browse', list, !!search.value); render() }
  search.onkeydown = event => {
    if (event.key === 'Enter' && state.matches.size === 1) choose([...state.matches][0])
  }
  filters.onchange = () => {
    state.types = [...filters.querySelectorAll('[name=kind]:checked')].map(input => input.value)
    state.attributes = Object.fromEntries([...filters.querySelectorAll('[data-attribute]')]
      .map(input => [input.dataset.attribute, input.value]))
    state.hideIsolates = $('#hideIsolates').checked
    state.between = $('#between').checked
    state.labels = $('#graphLabels').checked
    render()
  }
  $('#reset').onclick = () => {
    filters.querySelectorAll('select').forEach(select => { select.selectedIndex = 0 })
    filters.querySelectorAll('[name=kind]').forEach(input => { input.checked = false })
    $('#hideIsolates').checked = $('#between').checked = false
    $('#graphLabels').checked = true
    filters.onchange()
  }

  return {
    receive(next, relationships, manual) {
      if (next === people && relationships === links && manual === groups) return
      people = next
      links = relationships
      groups = manual
      suggested = suggestGroups(people, links)
      for (const select of filters.querySelectorAll('[data-attribute]')) {
        const key = select.dataset.attribute
        const values = [...new Set(people.map(p => p[key]).filter(Boolean))].sort()
        if (!values.includes(state.attributes[key])) delete state.attributes[key]
        setOptions(select, 'All', values.map(value => [value, value]), state.attributes[key] ?? '')
      }
      if (!people.some(p => p.id === state.selected)) state.selected = ''
      render()
    },
    focusGroup(id) {
      state.group = id
      state.mode = 'group'
      render()
    },
    dispose() {
      observer.disconnect()
      renderer?.dispose()
    },
  }
}
