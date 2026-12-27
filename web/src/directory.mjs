import { mountNetwork } from './network.mjs'
import { help } from './help.mjs'
import { filterProfileWords, floorFromRoom, structuredSearch, takeFloorCriteria } from './search.mjs'
import { closeness, derivedConnections, derivedTypes, isFriendship, labels, normalize, pairKey } from './social.mjs'
import { validateRows, exactPeople, clipboardRows } from './validation.mjs'
import {
  directoryChanges,
  displayName,
  fromSnapshot,
} from './directory-data.mjs'

export function mountDirectory({
  app,
  modal,
  role,
  userId,
  apply,
  getPhoto,
  report,
}) {
  const $ = (id) => document.getElementById(id)
  let revision = '0',
    pending,
    saving = false,
    saveRejected = false,
    profileId = '',
    closed = false
  const canEdit = role !== 'viewer'
  const administrator = role === 'administrator'
  let people = [],
    links = [],
    groups = [],
    groupFocus = '',
    view = 'Cards',
    query = '',
    filters = {},
    order = 'name',
    direction = 1,
    focusId = ''
  const fields = {
    name: 'Name',
    cn: 'Chinese name',
    nicknames: 'Nicknames',
    sid: 'Student ID',
    country: 'Country',
    year: 'School year',
    gender: 'Gender',
    birthday: 'Birthday',
    birthYear: 'Birth year',
    room: 'Room (include building)',
    major: 'Major',
    group: 'Class',
    track: 'Track',
    domestic: 'Domestic',
  }
  if (administrator) fields.phone = 'Phone'
  const pastel = [
    '#cfe6df',
    '#ffdfc2',
    '#e4dbfa',
    '#dfeaa9',
    '#cde3fa',
    '#f8d9dd',
  ]
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    )
  const norm = (s) =>
    String(s || '')
      .trim()
      .toLowerCase()
  const person = (id) => people.find((p) => p.id === id)
  const edges = (id) => links.filter((l) => l.a === id || l.b === id)
  const other = (l, id) => (l.a === id ? l.b : l.a)
  const opts = (pairs, val) =>
    pairs
      .map(
        ([v, n]) =>
          '<option value="' +
          esc(v) +
          '" ' +
          (v === val ? 'selected' : '') +
          '>' +
          esc(n) +
          '</option>',
      )
      .join('')
  const options = (arr, val) =>
    opts(
      arr.map((x) => [x, x]),
      val,
    )
  const choose = (val) =>
    opts(
      people.map((p) => [
        p.id,
        displayName(p) +
          ' · ' +
          (p.sid ||
            [p.cn, p.year, p.id.slice(0, 8)].filter(Boolean).join(' · ')),
      ]),
      val,
    )
  function avatar(p) {
    const name = displayName(p)
    const photo = p.photoKey && getPhoto(p.photoKey)
    if (photo) return '<img class=avatar alt="" src="' + esc(photo) + '">'
    return (
      '<span class=avatar style="background:' +
      pastel[name.charCodeAt(0) % 6] +
      '">' +
      esc(
        name
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0])
          .join('')
          .toUpperCase(),
      ) +
      '</span>'
    )
  }
  const aliases = {
    name: 'name',
    person: 'name',
    id: 'sid',
    'student id': 'sid',
    sid: 'sid',
    'chinese name': 'cn',
    cn: 'cn',
    room: 'room',
    country: 'country',
    year: 'year',
    'school year': 'year',
    gender: 'gender',
    sex: 'gender',
    birthday: 'birthday',
    'birth year': 'birthYear',
    major: 'major',
    class: 'group',
    group: 'group',
    track: 'track',
    domestic: 'domestic',
    phone: 'phone',
    nicknames: 'nicknames',
    nickname: 'nicknames',
    aliases: 'nicknames',
    alias: 'nicknames',
    'add nickname': 'appendNicknames',
    'add alias': 'appendNicknames',
    relationship: 'relatedPerson',
    connection: 'relatedPerson',
    closeness: 'closeness',
    tags: 'tags',
    description: 'relationshipDescription',
    notes: 'newNote',
    note: 'newNote',
    'replace note': 'replaceNote',
    'delete note': 'deleteNote',
  }
  const newId = () => crypto.randomUUID()
  let draft = null,
    network
  function parseCommand(input, clarification) {
    const raw = input.trim(),
      add = /^(?:\/add|add(?: person)?)(?=\s|$)/i.test(raw)
    if (raw.includes('\0')) throw Error('Invalid command character.')
    if (!add && !/^(?:#|\/?update(?=\s|$))/i.test(raw))
      throw Error('Unsupported command. Use /add, /update or /compare.')
    let body = raw.replace(
      /^(?:\/add|add(?: person)?|\/update|update)(?=\s|$)\s*/i,
      '',
    )
    // A selector without a colon is accepted: #Mina Park #room: 234.
    let tags = [...body.matchAll(/#([^#]*?)(?=#|$)/g)],
      values = {},
      target = body.split('#')[0].trim()
    if (!tags.length)
      throw Error(
        'Use /add #name: Alex #country: China or /update Alex #room: 234.',
      )
    if (/\S#/.test(body)) throw Error('Separate fields with spaces.')
    for (const t of tags) {
      let chunk = t[1].trim(),
        ix = chunk.indexOf(':')
      if (ix < 0) {
        if (!chunk || t !== tags[0] || target)
          throw Error('Use only one person selector.')
        target = chunk.replace(/^name\s+/i, '').trim()
        continue
      }
      const field = norm(chunk.slice(0, ix)).replace(/[_-]/g, ' '),
        k = aliases[field],
        v = chunk.slice(ix + 1).trim()
      if (!Object.hasOwn(aliases, field) || (k === 'phone' && !administrator))
        throw Error('Unknown field: ' + chunk.slice(0, ix))
      if (Object.hasOwn(values, k)) throw Error('Repeated field: ' + k)
      if (!v || v.startsWith(':'))
        throw Error('Supply a value. Clear profile fields in Edit profile.')
      if (
        !['newNote', 'replaceNote', 'relationshipDescription'].includes(k) &&
        /\s(?:student id|school year|birth year|chinese name|[a-z]+)\s*:/i.test(
          v,
        )
      )
        throw Error('Start each field with #, for example #room: 235.')
      values[k] = v
    }
    if (
      [values.newNote, values.replaceNote, values.deleteNote].filter(Boolean)
        .length > 1
    )
      throw Error('Use one note operation at a time.')
    if (values.nicknames && values.appendNicknames)
      throw Error('Choose whether to replace or append nicknames.')
    if (add) {
      if (values.relatedPerson || values.closeness || values.tags || values.relationshipDescription)
        throw Error('Save the new profile first, then add its relationship with /update.')
      if (values.appendNicknames) {
        values.nicknames = values.appendNicknames
        delete values.appendNicknames
      }
      if (values.replaceNote || values.deleteNote || (target && values.name))
        throw Error('Conflicting creation fields.')
      if (!values.name && target) values.name = target
      if (!values.name) throw Error('Add a name with #name: ...')
      return { add: true, values, p: { id: newId(), name: values.name } }
    }
    if (values.sid) {
      const found = people.find((p) => p.sid === values.sid)
      if (
        target &&
        target !== values.sid &&
        people.some((p) => p.sid === target)
      )
        throw Error('Conflicting student IDs.')
      if (
        !found ||
        (target &&
          target !== values.sid &&
          !exactPeople(people, target).includes(found))
      )
        throw Error(
          'Student ID not found or selector conflicts. Edit IDs in the profile.',
        )
      target = values.sid
      delete values.sid
    }
    if (!target && values.name) {
      target = values.name
      delete values.name
    }
    if (!target) throw Error('Identify the person by full name or student ID.')
    function resolve(selector, slot) {
      const matches = exactPeople(people, selector)
      if (matches.length === 1) return matches[0]
      const chosen = matches.find(person => person.id === clarification[slot])
      if (chosen) return chosen
      if (!matches.length) throw Error('No person matches “' + selector + '”. Try a full name, nickname or student ID.')
      const issue = Error('Several people match “' + selector + '”. Choose a profile or use a unique student ID.')
      Object.assign(issue, { matches, slot })
      throw issue
    }
    if (!Object.keys(values).length)
      throw Error('Include a field to update, e.g. #room: 234.')
    const p = resolve(target, 'profile'), notes = []
    let connection
    if (values.relatedPerson || values.closeness || values.tags || values.relationshipDescription) {
      if (!values.relatedPerson || !/^[1-5]$/.test(values.closeness))
        throw Error('Include #relationship: name and #closeness: 1–5.')
      const peer = resolve(values.relatedPerson, 'peer')
      const existing = links.find(link => pairKey(link.a, link.b) === pairKey(p.id, peer.id))
      connection = {
        id: existing?.id ?? newId(), a: p.id, b: peer.id, level: values.closeness,
        tags: values.tags === undefined ? existing?.tags ?? [] : labels(values.tags),
        description: values.relationshipDescription ?? existing?.description ?? '',
      }
      validateConnection(connection)
      for (const key of ['relatedPerson', 'closeness', 'tags', 'relationshipDescription']) delete values[key]
    }
    if (values.appendNicknames) {
      values.nicknames = labels([p.nicknames, values.appendNicknames].filter(Boolean).join(',')).join(', ')
      delete values.appendNicknames
    }
    if (values.replaceNote || values.deleteNote) {
      const operation = values.replaceNote || values.deleteNote,
        id = operation.split(/\s+/, 1)[0]
      const original = p.noteRows.find((n) => n.id === id)
      if (!original || (!administrator && original.author_id !== userId))
        throw Error('Choose a note ID you can edit on this profile.')
      const text = operation.slice(id.length).trim()
      if (values.deleteNote) {
        if (text) throw Error('Delete note takes only a note ID.')
        notes.push({ id, operation: 'delete' })
      } else {
        if (!text || [...text].length > 10000)
          throw Error(
            'Include replacement text after the note ID (up to 10000 characters).',
          )
        notes.push({
          id,
          operation: 'upsert',
          person_id: p.id,
          note_text: text,
        })
      }
    }
    return { add: false, values, p, notes, connection }
  }
  function commandInput() {
    query = $('q').value
    if (!compareMode()) selections = ['', '', '']
    draw()
  }
  function commandMode() {
    return /^(?:#|\/|add(?: person)?\s|update\s)/i.test(query.trim())
  }
  function submitCommand(clarification = {}) {
    if (compareMode() || !commandMode()) {
      draw()
      return
    }
    if (!canEdit) {
      $('commandStatus').textContent = 'Editor access is required.'
      return
    }
    if (/^\/add\s*$/i.test(query.trim())) return edit()
    try {
      const { add, values, p, notes, connection } = parseCommand(query, clarification)
      const next = { ...p, ...values }
      const ps = add
        ? [...people, next]
        : people.map((x) => (x === p ? next : x))
      const err = validateRows(
        [next],
        people.filter((x) => x !== p),
      )
      if (err) throw Error(err)
      show(
        '<h2>' +
          (add ? 'Create profile' : 'Update profile') +
          '</h2><p>' +
          esc(displayName(p) + (next.sid ? ' · ' + next.sid : '')) +
          '</p><div class=fields>' +
          Object.entries(values)
            .map(
              ([k, v]) =>
                '<div><small>' +
                esc(
                  fields[k] ||
                    { replaceNote: 'Replace note', deleteNote: 'Delete note' }[
                      k
                    ] ||
                    'Append note',
                ) +
                '</small><div>' +
                esc(v || '(clear)') +
                '</div></div>',
            )
            .join('') +
          '</div>' +
          (connection ? '<p>Connection with ' + esc(displayName(person(other(connection, p.id)))) +
            ' · ' + esc(closeness[+connection.level - 1]) + ' (' + esc(connection.level) + '/5)' +
            (connection.tags.length ? ' · ' + esc(connection.tags.join(', ')) : '') +
            '</p>' + (connection.description ? '<p>' + esc(connection.description) + '</p>' : '') : '') +
          '<button class=primary id=confirmCommand>Confirm ' +
          (add ? 'creation' : 'changes') +
          '</button>',
      )
      $('confirmCommand').onclick = () => {
        query = displayName(next)
        const nextLinks = connection ? [...links.filter(link => link.id !== connection.id), connection] : links
        save(ps, nextLinks, next.id, false, notes)
      }
    } catch (e) {
      const status = $('commandStatus')
      status.textContent = e.message
      for (const candidate of e.matches ?? []) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = [displayName(candidate), candidate.sid, candidate.year,
          candidate.sid ? '' : candidate.id.slice(0, 8)].filter(Boolean).join(' · ')
        button.onclick = () => submitCommand({ ...clarification, [e.slot]: candidate.id })
        status.append(button)
      }
    }
  }
  const tableKeys = [...Object.keys(fields).filter(key => key !== 'nicknames'), 'newNote', 'nicknames']
  // Only page the DOM. Validation, paste and the save transaction use the whole draft.
  const pageSize = 50
  let offset = 0
  let rowErrors = ''
  const pageStart = (row) => Math.floor(row / pageSize) * pageSize
  function pager(count) {
    offset = Math.min(offset, pageStart(Math.max(0, count - 1)))
    if (count <= pageSize) return ''
    return `<div class="row table-pages">
      <button data-action="previousPage" ${offset === 0 ? 'disabled' : ''}>Previous</button>
      <span>${offset + 1}–${Math.min(count, offset + pageSize)} of ${count}</span>
      <button data-action="nextPage" ${offset + pageSize >= count ? 'disabled' : ''}>Next</button>
    </div>`
  }
  function enterTableEdit() {
    rowErrors = ''
    draft = match().map((p) => ({ ...p }))
    home()
  }
  function leaveTableEdit() {
    draft = null
    flush()
    home()
  }
  function appendRow() {
    offset = pageStart(draft.length)
    draft.push({ id: newId(), name: '' })
    draw()
    document.querySelector('.editgrid tbody tr:last-child input')?.focus()
  }
  function saveTable() {
    const trimmed = draft.map((p) => ({
      ...p,
      ...Object.fromEntries(tableKeys.map((k) => [k, (p[k] || '').trim()])),
    }))
    // Keep filtered-out people in the diff baseline and check their IDs too.
    const editing = new Set(trimmed.map((p) => p.id))
    const untouched = people.filter((p) => !editing.has(p.id))
    rowErrors = validateRows(trimmed, untouched)
    $('rowErrors').textContent = rowErrors
    if (rowErrors) return
    const existing = new Set(people.map((p) => p.id))
    const ps = trimmed.filter(
      (p) => existing.has(p.id) || tableKeys.some((k) => p[k]),
    )
    save([...untouched, ...ps], links, null, true)
  }
  function tableEditor() {
    return (
      '<div id=rowErrors aria-live=polite>' +
      esc(rowErrors) +
      '</div>' +
      pager(draft.length) +
      '<div class=row><span class=grow>' +
      draft.length +
      ' rows · edits are staged until saved</span><button data-action="appendRow">＋ Row</button><button data-action="leaveTableEdit">Cancel</button><button class=primary data-action="saveTable">Save changes</button></div><div class="scroll editgrid"><table><thead><tr><th>#</th>' +
      tableKeys
        .map((k) => '<th>' + esc(fields[k] || 'Append note') + '</th>')
        .join('') +
      '</tr></thead><tbody>' +
      draft
        .slice(offset, offset + pageSize)
        .map(
          (p, index) =>
            '<tr><td>' +
            (offset + index + 1) +
            '</td>' +
            tableKeys
              .map(
                (k, j) =>
                  '<td><input aria-label="' +
                  esc(
                    (fields[k] || 'Append note') +
                      ' row ' +
                      (offset + index + 1),
                  ) +
                  '" data-r="' +
                  (offset + index) +
                  '" data-c="' +
                  j +
                  '" value="' +
                  esc(p[k]) +
                  '"></td>',
              )
              .join('') +
            '</tr>',
        )
        .join('') +
      '</tbody></table></div><p class=muted>Paste a block of cells from Sheets or Excel starting at any cell. New rows are added automatically.</p>'
    )
  }
  function wireGrid(root) {
    root.oninput = (e) => {
      let el = e.target
      if (el.dataset.r !== undefined)
        draft[Number(el.dataset.r)][tableKeys[Number(el.dataset.c)]] = el.value
    }
    root.onpaste = (e) => {
      let el = e.target
      if (el.dataset.r === undefined) return
      let txt = e.clipboardData.getData('text/plain')
      if (!/[\t\r\n]/.test(txt)) return
      e.preventDefault()
      let r = Number(el.dataset.r),
        c = Number(el.dataset.c),
        rows
      try {
        rows = clipboardRows(txt)
      } catch (error) {
        $('rowErrors').textContent = error.message
        return
      }
      if (rows.some((row) => row.length > tableKeys.length - c))
        return alert('Pasted cells exceed the available columns.')
      rows.forEach((row, i) => {
        while (draft.length <= r + i) draft.push({ id: newId(), name: '' })
        row.forEach((value, j) => (draft[r + i][tableKeys[c + j]] = value))
      })
      draw()
      root.querySelector('[data-r="' + r + '"][data-c="' + c + '"]')?.focus()
    }
    root.onkeydown = (e) => {
      let el = e.target
      if (el.dataset.r === undefined || !['Enter', 'Tab'].includes(e.key))
        return
      let r = +el.dataset.r,
        c = +el.dataset.c
      if (e.key === 'Enter') {
        r += e.shiftKey ? -1 : 1
      } else {
        c += e.shiftKey ? -1 : 1
        if (c >= tableKeys.length) {
          c = 0
          r++
        }
        if (c < 0) {
          c = tableKeys.length - 1
          r--
        }
      }
      if (r >= 0 && r < draft.length && pageStart(r) !== offset) {
        offset = pageStart(r)
        draw()
      }
      let next = root.querySelector('[data-r="' + r + '"][data-c="' + c + '"]')
      if (next) {
        e.preventDefault()
        next.focus()
        next.select()
      }
    }
  }

  function home() {
    app.classList.toggle('cards-view', view === 'Cards')
    networkStop()
    if (!person(focusId)) focusId = ''
    const tabs = ['Cards', 'Table', 'Network', 'Help']
    app.innerHTML =
      '<nav>' +
      tabs
        .map(
          (v) =>
            '<button class="' +
            (view === v ? 'active' : '') +
            '" data-view="' +
            v +
            '" data-action="setView">' +
            v +
            '</button>',
        )
        .join('') +
      '<span class=grow></span>' +
      '</nav>' +
      (view === 'Cards'
        ? '<div id=results aria-live=polite></div><div class=search-wrap><form class=searchbox id=commandForm><input id=q value="' +
          esc(query) +
          '" placeholder="Search, compare, or /add…" aria-label="Search or command" autocomplete=off data-input="command"><button class=primary aria-label="Submit command">↑</button></form></div>'
        : view === 'Table'
          ? '<div class=row><h1 class=grow>Everyone</h1>' +
            (canEdit && !draft
              ? '<button class=primary data-action="enterTableEdit">Edit table</button>'
              : '') +
            '</div>' +
            (!draft
              ? '<div class=filter-toolbar><input class=search id=q aria-label="Filter people" value="' +
                esc(query) +
                '" placeholder="Filter people…" data-input="query"><details id=filterMenu><summary>Filters <span id=filterCount></span> ▾</summary><div class=filter-panel>' +
                ['country', 'year', 'gender', 'major', 'track', 'group', 'room']
                  .map(
                    (k) =>
                      '<label>' +
                      fields[k] +
                      '<select aria-label="' +
                      fields[k] +
                      '" data-filter="' +
                      k +
                      '" data-change="filter"><option value="">All</option>' +
                      options(
                        [
                          ...new Set(people.map((p) => p[k]).filter(Boolean)),
                        ].sort(),
                        filters[k],
                      ) +
                      '</select></label>',
                  )
                  .join('') +
                '<button data-action="clearFilters">Clear filters</button></div></details></div>'
              : '') +
            '<div id=results></div>'
          : '<div id=results></div>')
    if ($('commandForm'))
      $('commandForm').onsubmit = (e) => {
        e.preventDefault()
        submitCommand()
      }
    draw()
  }
  function setView(v) {
    selections = ['', '', '']
    if (draft && !confirm('Discard unsaved table changes?')) return
    draft = null
    flush()
    view = v
    offset = 0
    filters = {}
    query = ''
    focusId = ''
    groupFocus = ''
    home()
  }
  const words = (s) =>
    String(s ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const tokens = (s) => words(s).split(' ').filter(Boolean)
  const months =
    'january february march april may june july august september october november december'.split(
      ' ',
    )
  const fillers = new Set(
    'a an the who what which is are was were be been people person persons ppl student students in on at of to from with for and that those show find me please list all born birthday birthdays takes take taking studies studying study reads doing doing currently have has anyone there are living live enrolled whose room number name whose can you tell about compare versus vs'.split(
      ' ',
    ),
  )
  const majorGroups = [
    [
      'ee',
      'electrical engineering',
      'electronic engineering',
      'electronics engineering',
      'electrical and electronic engineering',
      'electrical and electronics engineering',
      '电子工程',
      '电机工程',
    ],
    ['me', 'mech eng', 'mechanical eng', 'mechanical engineering', '机械工程'],
    ['ce', 'civil eng', 'civil engineering', '土木工程'],
    [
      'cs',
      'computer science',
      'computer science and technology',
      '计算机科学与技术',
    ],
    ['ds', 'data science', '数据科学'],
  ]
  const genderGroups = [
    ['female', 'females', 'f', 'woman', 'women', 'girl', 'girls', '女'],
    ['male', 'males', 'm', 'man', 'men', 'boy', 'boys', '男'],
  ]
  function editDistance(a, b) {
    let d = Array.from({ length: a.length + 1 }, (_, i) => [i])
    for (let j = 0; j <= b.length; j++) d[0][j] = j
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(
          d[i - 1][j] + 1,
          d[i][j - 1] + 1,
          d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        )
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    return d[a.length][b.length]
  }
  function monthIndex(t) {
    let n = months.findIndex(
      (m) =>
        m === t || m.slice(0, 3) === t || (t === 'sept' && m === 'september'),
    )
    if (n >= 0) return n
    if (t.length < 4 || t.length > 10) return -1
    let close = months
      .map((m, i) => [i, editDistance(t, m)])
      .filter((x) => x[1] <= 1)
    return close.length === 1 ? close[0][0] : -1
  }
  function relationFilter(query) {
    const match = /^(roommates?|friends?|connected|dating|classmates?|partners?)\s+(?:(?:of|with|to|is)\s+)?(.+)/i.exec(query)
    if (!match) return null
    const candidates = exactPeople(people, match[2].trim().replace(/[?？]+$/, ''))
    if (candidates.length !== 1)
      return { test: () => false, message: candidates.length
        ? 'Several profiles match. Try a unique name or student ID.'
        : 'Person unavailable. Try a full name, nickname or student ID.' }
    const person = candidates[0]
    const kind = norm(match[1])
    const matching = kind.startsWith('room') ? derivedConnections(people, 'Roommates')
      : kind.startsWith('class') ? derivedConnections(people, 'Classmates')
      : kind.startsWith('friend') ? links.filter(isFriendship)
      : kind === 'connected' ? links : links.filter(link => link.tags.some(tag => norm(tag) === 'dating'))
    const peers = new Set(matching.filter(link => link.a === person.id || link.b === person.id)
      .map(link => other(link, person.id)))
    return { test: candidate => peers.has(candidate.id) }
  }
  function makeSearch(raw) {
    if (!raw.trim()) return { test: () => true, terms: [] }
    const exact = exactPeople(people, raw)
    if (exact.length)
      return { test: (p) => exact.includes(p), terms: [raw.trim()] }
    if (!words(raw)) return { test: () => false, terms: [] }
    const relation = relationFilter(raw.trim())
    if (relation) return { ...relation, terms: [raw.trim()] }
    const criteria = [],
      terms = []
    // Consume labelled values before token matching so numbers cannot cross fields.
    const floorCriteria = takeFloorCriteria(raw)
    if (floorCriteria.floor !== undefined) {
      criteria.push(p => floorFromRoom(p.room) === floorCriteria.floor)
      terms.push('Floor ' + floorCriteria.floor)
    }
    const rest = filterProfileWords(floorCriteria.rest)
      .replace(/\bfrom\s+(\d{4})\b/gi, 'year $1')
      .replace(/\broom number\s+/gi, 'room ')
      .replace(/\bbirthday (?:in|on)\s+/gi, 'birthday ')
      .replace(/\bmissing birthdays?\b/gi, () => {
        criteria.push((p) => !p.birthday)
        terms.push('Missing birthdays')
        return ' '
      })
      .replace(
        /\b(student id|school year|room|birthday|year|id|class|country|major|track|name|gender|nickname|alias)(?:\s*:\s*|\s+)("([^"]+)"|[^\s,]+)/gi,
        (full, label, value, quoted) => {
          const key = aliases[norm(label)],
            term = quoted ?? value
          if (
            !full.includes(':') &&
            !['room', 'year', 'sid', 'group', 'birthday'].includes(key)
          )
            return full
          const month = key === 'birthday' ? monthIndex(norm(term)) : -1
          criteria.push((p) => {
            if (key === 'sid') return p.sid === term
            if (key === 'room' && /^\d+$/.test(term))
              return tokens(p.room).includes(term)
            if (month >= 0)
              return Number(p.birthday.split('-')[0]) === month + 1
            if (key === 'name')
              return [p.name, p.cn, ...labels(p.nicknames)].some((v) => normalize(v) === normalize(term))
            if (key === 'nicknames') return labels(p.nicknames).some(value => normalize(value) === normalize(term))
            if (['major', 'track', 'gender'].includes(key)) {
              const groups = key === 'gender' ? genderGroups : majorGroups
              if (
                groups.some(
                  (group) =>
                    group.includes(words(term)) &&
                    group.includes(words(p[key])),
                )
              )
                return true
            }
            return norm(p[key]) === norm(term)
          })
          terms.push(full)
          return ' '
        },
      )
    const dict = new Map()
    function register(key, persons) {
      if (!key || fillers.has(key)) return
      if (!dict.has(key)) dict.set(key, new Set())
      for (const p of persons) dict.get(key).add(p.id)
    }
    for (const p of people) {
      for (const alias of labels(p.nicknames)) {
        register(words(alias), [p])
        for (const word of tokens(alias)) register(word, [p])
      }
      for (const k of [
        'name',
        'cn',
        'country',
        'year',
        'gender',
        'room',
        'major',
        'group',
        'track',
        'domestic',
      ]) {
        const value = words(p[k])
        if (!value) continue
        if (value.split(' ').length <= 8) register(value, [p])
        for (const word of tokens(value)) register(word, [p])
      }
    }
    // Known categories must filter even if nobody currently matches.
    for (const group of majorGroups) {
      const ids = new Set(
        people
          .filter((p) =>
            [p.major, p.track].some((v) =>
              group.some(
                (alias) =>
                  words(v) === alias ||
                  (alias.includes(' ') &&
                    (' ' + words(v) + ' ').includes(' ' + alias + ' ')),
              ),
            ),
          )
          .map((p) => p.id),
      )
      for (const alias of group) dict.set(alias, ids)
    }
    for (const group of genderGroups) {
      const ids = new Set(
        people.filter((p) => group.includes(words(p.gender))).map((p) => p.id),
      )
      for (const alias of group) dict.set(alias, ids)
    }
    const byStudentId = new Map(
      people.filter((p) => p.sid).map((p) => [p.sid, p]),
    )
    // Resolve whole ID strings before word normalization strips punctuation or case.
    const ts = tokens(
      rest.replace(/[^\s,]+/g, (part) => {
        const match = byStudentId.get(part)
        if (!match) return part
        criteria.push((p) => p === match)
        terms.push(part)
        return ' '
      }),
    )
    const schoolYears = new Set(people.map((p) => p.year))
    const unknown = []
    for (let i = 0; i < ts.length;) {
      const t = ts[i]
      if (fillers.has(t)) {
        i++
        continue
      }
      let found = false
      for (let n = Math.min(8, ts.length - i); n >= 2; n--) {
        const key = ts.slice(i, i + n).join(' ')
        if (dict.has(key)) {
          let ids = dict.get(key)
          criteria.push((p) => ids.has(p.id))
          terms.push(key)
          i += n
          found = true
          break
        }
      }
      if (found) continue
      if (/^\d+$/.test(t)) {
        criteria.push((p) =>
          t.length === 4 && schoolYears.has(t)
            ? p.year === t
            : tokens(p.room).includes(t) || p.group === t,
        )
        terms.push(t)
        i++
        continue
      }
      const m = monthIndex(t)
      if (m >= 0) {
        criteria.push((p) => Number(p.birthday?.split('-')[0]) === m + 1)
        terms.push(months[m])
        i++
        continue
      }
      if (dict.has(t)) {
        let ids = dict.get(t)
        criteria.push((p) => ids.has(p.id))
        terms.push(t)
        i++
        continue
      }
      // Prefix matching for live typing; avoid incidental two-letter substring matches.
      if (t.length >= 3 && i === ts.length - 1 && !/^[0-9]+$/.test(t)) {
        let ids = new Set()
        for (const [key, values] of dict)
          if (key.startsWith(t)) for (const id of values) ids.add(id)
        if (ids.size) {
          criteria.push((p) => ids.has(p.id))
          terms.push(t)
          i++
          continue
        }
      }
      unknown.push(t)
      i++
    }
    return {
      test: (p) => !unknown.length && criteria.length > 0 && criteria.every((fn) => fn(p)),
      terms, unknown,
    }
  }
  const collator = new Intl.Collator(undefined, { numeric: true })
  function match(search = makeSearch(query)) {
    return people
      .filter(
        (p) =>
          search.test(p) &&
          Object.entries(filters).every(([k, v]) => !v || p[k] === v),
      )
      .sort((a, b) =>
        !a[order]
          ? Number(!!b[order])
          : !b[order]
            ? -1
            : direction * collator.compare(a[order], b[order]),
      )
  }
  function compareMode() {
    return /^\/?compare(?:\s|$)/i.test(query.trim())
  }
  let selections = ['', '', '']
  function compareResults() {
    const raw = query.trim().replace(/^\/?compare\s*/i, '')
    if (!raw) {
      const controls = selections
        .map(
          (id, i) =>
            '<label>Person ' +
            (i + 1) +
            (i === 2 ? ' (optional)' : '') +
            '<select data-change="compare" data-index="' +
            i +
            '"><option value="">Choose a person</option>' +
            choose(id) +
            '</select></label>',
        )
        .join('')
      const selected = selections.filter(Boolean).map(person)
      return (
        '<div class=compare-picker>' +
        controls +
        '</div>' +
        (selected.some((p) => !p)
          ? '<p>Selection unavailable. Choose again.</p>'
          : selected.length < 2
            ? '<p class=empty-hint>Choose two or three profiles, or type compare followed by names or student IDs separated by commas.</p>'
            : comparison(selected))
      )
    }
    if (/[,;&＆]\s*(?:[,;&＆]|$)|^[,;&＆]/.test(raw))
      return '<p class=empty-hint>Enter a person for each selection.</p>'
    let parts = raw
      .split(/\s*(?:,|;|＆|&)\s*|\s+(?:and|vs\.?|versus|with)\s+/i)
      .filter(Boolean)
    if (parts.length === 1) {
      // Only accept space-separated names if the segmentation is unique.
      const paths = []
      const names = new Set(
        people.flatMap((p) => [p.name, p.cn, p.sid, ...labels(p.nicknames)]).filter(Boolean),
      )
      function splitNames(rest, path) {
        if (paths.length > 1 || path.length > 3) return
        if (!rest) {
          paths.push(path)
          return
        }
        for (const name of names) {
          if (rest === name || rest.startsWith(name + ' '))
            splitNames(rest.slice(name.length).trim(), [...path, name])
        }
      }
      splitNames(parts[0], [])
      if (paths.length === 1) parts = paths[0]
    }
    if (parts.length < 2 || parts.length > 3)
      return '<p class=empty-hint>Enter two or three names separated by commas or “and”.</p>'
    let matches = parts.map((part) => exactPeople(people, part))
    if (matches.some((x) => x.length !== 1))
      return (
        '<p class=empty-hint>' +
        esc(
          parts
            .filter((x, i) => matches[i].length !== 1)
            .map((x) => '“' + x + '”')
            .join(', '),
        ) +
        ' — use a unique full name or student ID.</p>'
      )
    return comparison(matches.map((x) => x[0]))
  }
  function comparison(ps) {
    if (new Set(ps.map((p) => p.id)).size !== ps.length)
      return '<p class=empty-hint>Choose different people.</p>'
    return (
      '<div class=results-head><span>' +
      ps.length +
      ' profiles compared · Differences highlighted</span></div><div class=compare-scroll><div class=compare-grid style="--columns:' +
      ps.length +
      '">' +
      ps
        .map(
          (p) =>
            '<article class=compare-card><div class=compare-person>' +
            avatar(p) +
            '<h2>' +
            esc(displayName(p)) +
            '</h2><button data-id="' +
            esc(p.id) +
            '" data-action="profile">Open profile</button></div>' +
            Object.entries(fields)
              .filter(([k]) => k !== 'name')
              .map(
                ([k, label]) =>
                  '<div class="compare-field' +
                  (p[k] &&
                  new Set(
                    ps
                      .map((x) => (k === 'sid' ? x[k] : norm(x[k])))
                      .filter(Boolean),
                  ).size > 1
                    ? ' differs'
                    : '') +
                  '"><small>' +
                  esc(label) +
                  '</small><div>' +
                  esc(p[k] || '—') +
                  '</div></div>',
              )
              .join('') +
            '<div class=compare-field><small>Notes</small><div>' +
            esc(p.notes || '—') +
            '</div></div><div class=compare-field><small>Connections</small><div>' +
            edges(p.id)
              .map(
                (l) =>
                  esc(displayName(person(other(l, p.id)))) +
                  ' · ' +
                  esc(l.type),
              )
              .join('<br>') +
            '</div></div></article>',
        )
        .join('') +
      '</div></div>'
    )
  }
  function resultRows(rows, details = {}) {
    return '<div class=result-list>' + rows.map(p =>
      '<button class=result-row data-action=profile data-id="' + esc(p.id) + '">' + avatar(p) +
      '<span class=result-main><b>' + esc(displayName(p)) + '</b><small>' +
      esc(details[p.id] || [p.cn, p.country, p.year ? 'Class of ' + p.year : '',
        p.room ? 'Room ' + p.room : ''].filter(Boolean).join(' · ')) + '</small></span></button>'
    ).join('') + '</div>'
  }
  function renderAnswer(answer) {
    const groupButtons = [answer.group, ...(answer.groups ?? [])].filter(Boolean).map(group =>
      '<button data-action=groupFocus data-id="' + esc(group.id) + '">' + esc(group.name) + '</button>'
    ).join(' ')
    const counts = answer.counts?.length ? '<dl class=search-counts>' + answer.counts.map(row =>
      '<div><dt>' + esc(row.label) + '</dt><dd>' + row.value + '</dd></div>'
    ).join('') + '</dl>' : ''
    const connections = answer.connections?.length ? '<ul class=search-connections>' + answer.connections.map(link =>
      '<li><button data-action=profile data-id="' + esc(link.a) + '">' + esc(displayName(person(link.a))) +
      '</button> <span>' + esc(closeness[+link.level - 1]) + '</span> <button data-action=profile data-id="' +
      esc(link.b) + '">' + esc(displayName(person(link.b))) + '</button></li>'
    ).join('') + '</ul>' : ''
    return '<div class=card-detail><p>' + esc(answer.message) + '</p>' + groupButtons + counts + connections + '</div>' +
      (answer.people?.length ? resultRows(answer.people, answer.details) : answer.people && !groupButtons
        ? '<p class=empty-hint>No matching profiles.</p>' : '')
  }
  function draw() {
    const search =
      ['Help', 'Network'].includes(view) ||
      draft ||
      (view === 'Cards' && (commandMode() || compareMode() || !query.trim()))
        ? null
        : makeSearch(query)
    const list = search ? match(search) : [],
      keys = Object.keys(fields),
      root = $('results')
    if (!root) return
    root.oninput = root.onpaste = root.onkeydown = null
    if (view === 'Help') {
      if (!root.firstChild) root.innerHTML = help
      return
    }
    if (view === 'Cards') {
      if (!query.trim()) {
        root.innerHTML = ''
        return
      }
      if (compareMode()) {
        root.innerHTML = compareResults()
        return
      }
      if (commandMode()) {
        root.innerHTML =
          '<div class=card-detail><p>Press Enter or ↑ to review changes.</p><small>/add #name: Alex #room: 234<br>/update Alex #room: 235 #notes: Likes chess<br>#Alex #room: 235</small><p id=commandStatus role=alert></p></div>'
        return
      }
      const answer = structuredSearch(query, {
        people, links, groups,
        filter(criteria) {
          const profileSearch = makeSearch(criteria)
          return profileSearch.terms.length && !profileSearch.unknown?.length ? match(profileSearch) : null
        },
      })
      if (answer) {
        root.innerHTML = renderAnswer(answer)
        return
      }
      if (search.message) {
        root.innerHTML = '<p class=empty-hint>' + esc(search.message) + '</p>'
        return
      }
      if (!search.terms.length || search.unknown?.length) {
        root.innerHTML =
          '<p class=empty-hint>No recognized criteria. Try room 253, Japan 2026 or birthday November.</p>'
        return
      }
      const direct = exactPeople(list, query)
      if (direct.length === 1) {
        let p = direct[0]
        root.innerHTML =
          '<div class=card-detail><div class=profile-top>' +
          avatar(p) +
          '<div class=grow><h2>' +
          esc(displayName(p)) +
          '</h2><small>' +
          esc([p.cn, p.country, p.major].filter(Boolean).join(' · ')) +
          '</small></div><button data-action="profile" data-id="' +
          esc(p.id) +
          '" >Open full profile ↗</button></div><div class=fields>' +
          [
            ['Student ID', p.sid],
            ['Room', p.room],
            ['School year', p.year],
            ['Birthday', p.birthday],
            ['Country', p.country],
            ['Major', p.major],
            ['Nicknames', p.nicknames],
          ]
            .map(
              ([k, v]) =>
                '<div><small>' +
                k +
                '</small><div>' +
                esc(v || '—') +
                '</div></div>',
            )
            .join('') +
          '</div></div>'
        return
      }
      root.innerHTML =
        (!list.length
          ? '<p class=empty-hint>No matching people. Try a name, room, birthday month, or profile field.</p>'
          : '') +
        '<div class=results-head><span>' +
        list.length +
        ' ' +
        (list.length === 1 ? 'person' : 'people') +
        ' found</span></div>' + resultRows(list)
      return
    }
    if (view === 'Table') {
      if ($('filterCount')) {
        $('filterCount').textContent =
          Object.values(filters).filter(Boolean).length || ''
      }
      if (draft) {
        root.innerHTML = tableEditor()
        wireGrid(root)
        return
      }
      root.innerHTML =
        '<div class=results-head><span>' +
        list.length +
        ' of ' +
        people.length +
        ' people</span><span>Click a column to sort · select a row to open</span></div>' +
        pager(list.length) +
        '<div class=scroll><table><tr>' +
        keys
          .map(
            (k) =>
              '<th data-action="sort" data-id="' +
              esc(k) +
              '" >' +
              fields[k] +
              (order === k ? (direction === 1 ? ' ↑' : ' ↓') : '') +
              '</th>',
          )
          .join('') +
        '</tr>' +
        list
          .slice(offset, offset + pageSize)
          .map(
            (p) =>
              '<tr data-action="profile" data-id="' +
              esc(p.id) +
              '" >' +
              keys.map((k) => '<td>' + esc(p[k] || '—') + '</td>').join('') +
              '</tr>',
          )
          .join('') +
        '</table></div>'
      return
    }
    network ??= mountNetwork(root, focusId, canEdit, profile, id => edge(null, id), editGroup, groupFocus)
    network.receive(people, links, groups)
  }
  function show(html, id = '') {
    profileId = id
    modal.innerHTML =
      '<div class=row><span class=grow></span><button aria-label=Close data-action=close>×</button></div>' +
      html
    const heading = modal.querySelector('h2')
    if (heading) {
      heading.id = 'directory-dialog-title'
      modal.setAttribute('aria-labelledby', heading.id)
    }
    if (!modal.open) modal.showModal()
    modal.scrollTop = 0
  }
  function profile(id) {
    const p = person(id)
    if (!p) {
      modal.close()
      return
    }
    const editButton = canEdit
      ? '<button data-action=edit data-id="' +
        esc(id) +
        '">Edit profile</button>'
      : ''
    const notes = p.noteRows
      .map((n) => {
        const change = administrator || (canEdit && n.author_id === userId)
        return (
          '<article class=directory-note><p>' +
          esc(n.note_text) +
          '</p><small>' +
          esc(
            n.author_id === userId
              ? 'You'
              : n.author_id
                ? 'Member ' + n.author_id.slice(0, 8)
                : 'Unknown author',
          ) +
          ' · ' +
          new Date(n.created_at).toLocaleString() +
          (n.updated_at !== n.created_at
            ? ' · Edited ' + new Date(n.updated_at).toLocaleString()
            : '') +
          (change
            ? '<details><summary>Note ID</summary>' + esc(n.id) + '</details>'
            : '') +
          '</small>' +
          (change
            ? ' <button data-action=editNote data-id="' +
              esc(id) +
              '" data-note="' +
              esc(n.id) +
              '">Edit note</button>'
            : '') +
          '</article>'
        )
      })
      .join('')
    const addNote = canEdit
      ? '<button data-action=editNote data-id="' +
        esc(id) +
        '">Add note</button>'
      : ''
    const connections = edges(id)
      .map(
        (l) =>
          '<p><button data-action=profile data-id="' +
          esc(other(l, id)) +
          '">' +
          esc(displayName(person(other(l, id)))) +
          '</button> <button data-action=edge data-id="' +
          esc(l.id) +
          '">' +
          esc(closeness[+l.level - 1]) +
          ' · ' + esc(l.level) + '/5' + (l.tags.length ? ' · ' + esc(l.tags.join(', ')) : '') +
          '</button></p>',
      )
      .join('')
    const addLink = canEdit
      ? '<button data-action=connect data-id="' +
        esc(id) +
        '">＋ Connection</button> '
      : ''
    show(
      avatar(p) +
        '<h2>' +
        esc(displayName(p)) +
        '</h2>' +
        editButton +
        '<hr><div class=fields>' +
        Object.entries(fields)
          .filter(([k]) => k !== 'name' || !p.name)
          .map(
            ([k, n]) =>
              '<div><small>' +
              n +
              '</small><div>' +
              esc(p[k] || '—') +
              '</div></div>',
          )
          .join('') +
        '</div><section class=warm><h2>Notes</h2>' +
        notes +
        addNote +
        '</section><h2>Connections</h2>' +
        connections +
        addLink +
        '<button data-action=focus data-id="' +
        esc(id) +
        '">Show circle</button>',
      id,
    )
  }
  function editNote(personId, noteId) {
    const existing = person(personId)?.noteRows.find((n) => n.id === noteId)
    show(
      '<h2>' +
        (existing ? 'Edit note' : 'Add note') +
        '</h2><form id=noteForm><textarea name=note aria-label=Note required maxlength=10000>' +
        esc(existing?.note_text) +
        '</textarea><button class=primary>Save note</button> ' +
        (existing
          ? '<button type=button id=deleteNote>Delete note</button>'
          : '') +
        '</form>',
    )
    $('noteForm').onsubmit = (event) => {
      event.preventDefault()
      const text = new FormData(event.target).get('note').trim()
      if (!text) {
        event.target.elements.note.value = ''
        event.target.reportValidity()
        event.target.elements.note.focus()
        return
      }
      void save(people, links, personId, false, [
        {
          id: existing?.id || newId(),
          operation: 'upsert',
          person_id: personId,
          note_text: text,
        },
      ])
    }
    if (existing)
      $('deleteNote').onclick = () => {
        if (confirm('Delete this note?'))
          void save(people, links, personId, false, [
            { id: existing.id, operation: 'delete' },
          ])
      }
  }
  function edit(id) {
    if (!canEdit) return
    let p = person(id) || {}
    show(
      '<h2>' +
        (id ? 'Edit profile' : 'New person') +
        '</h2><form id=editor><div class=fields>' +
        Object.entries(fields)
          .map(
            ([k, n]) =>
              '<label>' +
              n +
              '<input name="' +
              k +
              '" value="' +
              esc(p[k]) +
              '" ' +
              (k === 'birthday'
                ? 'placeholder="MM-DD"'
                : k === 'birthYear'
                  ? 'pattern="[0-9]{4}"'
                  : k === 'nicknames' ? 'placeholder="Separate with commas"' : '') +
              '></label>',
          )
          .join('') +
        '</div><div id=preview>' +
        avatar(p) +
        '</div><p id=editorStatus role=status></p><label>Photo<input type=file id=pic accept="image/png,image/jpeg,image/webp"></label><input type=checkbox id=remove aria-label="Remove photo"> Remove photo<hr><button class=primary>Save profile</button> ' +
        (administrator && id
          ? '<button type=button id=del>Delete person</button>'
          : '') +
        '</form>',
    )
    const editor = $('editor'),
      pic = $('pic'),
      remove = $('remove'),
      status = $('editorStatus'),
      submit = editor.querySelector('button.primary')
    let resized
    remove.onchange = () => {
      submit.disabled = false
      status.textContent = ''
      if (remove.checked) {
        pic.value = ''
        resized = null
        $('preview').replaceChildren()
      } else $('preview').innerHTML = avatar(p)
    }
    pic.onchange = async () => {
      const file = pic.files[0]
      remove.checked = false
      resized = null
      $('preview').innerHTML = avatar(p)
      status.textContent = ''
      submit.disabled = !!file
      if (!file) return
      status.textContent = 'Preparing photo…'
      try {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
          throw Error()
        const img = await createImageBitmap(file)
        const canvas = document.createElement('canvas'),
          size = Math.min(img.width, img.height)
        canvas.width = canvas.height = 200
        canvas.className = 'avatar'
        canvas
          .getContext('2d')
          .drawImage(
            img,
            (img.width - size) / 2,
            (img.height - size) / 2,
            size,
            size,
            0,
            0,
            200,
            200,
          )
        img.close()
        const blob = await new Promise((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.85),
        )
        if (!blob) throw Error()
        if (!editor.isConnected || file !== pic.files[0]) return
        resized = blob
        submit.disabled = false
        $('preview').replaceChildren(canvas)
        status.textContent = 'Photo ready · 200 × 200'
      } catch {
        if (file === pic.files[0])
          status.textContent = 'Choose a valid JPEG, PNG or WebP photo.'
      }
    }
    if ($('del'))
      $('del').onclick = () => {
        if (confirm('Delete this person, notes and connections?'))
          save(
            people.filter((x) => x !== p),
            links.filter((l) => l.a !== id && l.b !== id),
          )
      }
    $('editor').onsubmit = async (e) => {
      e.preventDefault()
      let x = {
        ...p,
        ...Object.fromEntries(new FormData(e.target)),
        id: id || crypto.randomUUID(),
      }
      for (let k in fields) x[k] = x[k].trim()
      const problem = validateRows([x])
      if (
        problem ||
        (x.sid && people.some((y) => y !== p && y.sid === x.sid))
      ) {
        $('editorStatus').textContent =
          problem || 'Enter a unique student ID if known.'
        return
      }
      if ($('remove').checked) x.photoKey = null
      if (pic.files.length) {
        if (!resized) {
          status.textContent = 'Wait for the preview or choose a valid photo.'
          return
        }
        // Force a diff for photo-only edits. The server replaces this marker with a fresh key.
        x.photoKey = 'pending'
      }
      status.textContent = 'Saving…'
      await save(
        [...people.filter((y) => y !== p), x],
        links,
        x.id,
        false,
        [],
        resized,
      )
      status.textContent = ''
    }
  }
  function validateConnection(link) {
    if (!person(link.a) || !person(link.b) || link.a === link.b)
      throw Error('Choose two different people.')
    if (!/^[1-5]$/.test(link.level)) throw Error('Choose a closeness from 1 to 5.')
    if (link.tags.some(tag => derivedTypes.some(type => [norm(type), norm(type).slice(0, -1)].includes(norm(tag)))))
      throw Error('Roommates and classmates come from profile fields.')
    if (link.tags.length > 12 || link.tags.some(tag => [...tag].length > 60 || /[\p{Cc}]/u.test(tag)))
      throw Error('Enter up to 12 tags with at most 60 characters each.')
    if ([...link.description].length > 4000) throw Error('Use at most 4000 characters in the description.')
  }
  function edge(id, a) {
    if (people.length < 2) return alert('Add two people first.')
    const link = links.find(item => item.id === id)
    const first = link?.a || a || people[0].id
    const second = link?.b || people.find(p => p.id !== first).id
    if (!canEdit && link) {
      show('<h2>Connection</h2><p>' + esc(displayName(person(first))) + ' · ' + esc(displayName(person(second))) +
        '</p><p>' + esc(closeness[+link.level - 1]) + ' · ' + esc(link.level) + '/5</p>' +
        '<p>' + esc(link.tags.join(', ')) + '</p><p>' + esc(link.description) + '</p>')
      return
    }
    if (!canEdit) return
    show('<h2>Connection</h2><form id=connection><label>Person A<select name=a>' +
      choose(first) + '</select></label><label>Person B<select name=b>' + choose(second) +
      '</select></label><label>Closeness<select name=level>' +
      opts(closeness.map((name, index) => [String(index + 1), (index + 1) + ' · ' + name]), link?.level ?? '3') +
      '</select></label><label>Tags (optional)<input name=tags placeholder="Separate with commas" value="' +
      esc(link?.tags.join(', ')) + '"></label><label>Description<textarea name=description maxlength=4000>' +
      esc(link?.description) + '</textarea></label><p id=connectionError role=alert></p>' +
      '<button class=primary>Save connection</button> ' +
      (link && (administrator || link.author === userId) ? '<button type=button id=del>Remove</button>' : '') +
      '</form>')
    if ($('del')) $('del').onclick = () => {
      if (confirm('Remove this connection?')) save(people, links.filter(item => item !== link))
    }
    $('connection').onsubmit = event => {
      event.preventDefault()
      const row = Object.fromEntries(new FormData(event.target))
      const next = { ...row, id: id || newId(), tags: labels(row.tags) }
      try {
        validateConnection(next)
        if (links.some(item => item.id !== id && pairKey(item.a, item.b) === pairKey(next.a, next.b)))
          throw Error('This pair already has a connection. Open their existing connection to edit it.')
        save(people, [...links.filter(item => item !== link), next])
      } catch (error) {
        $('connectionError').textContent = error.message
      }
    }
  }
  function editGroup(id) {
    if (!canEdit) return
    const record = groups.find(group => group.id === id)
    const members = new Set(record?.members ?? [])
    show('<h2>' + (record ? 'Edit group' : 'Create group') + '</h2><form id=groupForm>' +
      '<label>Group name<input name=name required maxlength=100 value="' + esc(record?.name) + '"></label>' +
      '<label>Description<textarea name=description maxlength=1000>' + esc(record?.description) + '</textarea></label>' +
      '<fieldset><legend>Members</legend><label>Find members<input id=memberFilter type=search></label>' +
      '<div class=group-members>' + people.map(p =>
        '<label><input type=checkbox name=member value="' + esc(p.id) + '" ' + (members.has(p.id) ? 'checked' : '') +
        '> ' + esc([displayName(p), p.sid].filter(Boolean).join(' · ')) + '</label>'
      ).join('') + '</div></fieldset><p id=groupError role=alert></p><button class=primary>Save group</button> ' +
      (record ? '<button type=button id=del>Remove group</button>' : '') + '</form>')
    $('memberFilter').oninput = event => {
      const filter = normalize(event.target.value)
      for (const input of $('groupForm').querySelectorAll('[name=member]')) {
        const p = person(input.value)
        input.parentElement.hidden = ![p.name, p.cn, p.sid, ...labels(p.nicknames)].some(value => normalize(value).includes(filter))
      }
    }
    if ($('del')) $('del').onclick = () => {
      if (confirm('Remove this group?')) save(people, links, null, false, [], undefined, groups.filter(item => item !== record))
    }
    $('groupForm').onsubmit = async event => {
      event.preventDefault()
      const data = new FormData(event.target)
      const name = data.get('name').trim()
      const description = data.get('description').trim()
      if (!name || groups.some(item => item !== record && norm(item.name) === norm(name))) {
        $('groupError').textContent = 'Choose a unique group name.'
        return
      }
      const next = { id: id || newId(), name, description, members: data.getAll('member') }
      if (await save(people, links, null, false, [], undefined, [...groups.filter(item => item !== record), next]))
        network?.focusGroup(next.id)
    }
  }
  function networkStop() {
    network?.dispose()
    network = null
  }
  function flush(rebuild = false) {
    if (saveRejected && !draft && !modal.open && !closed) {
      saveRejected = false
      report('')
    }
    if (closed || saving || draft || (modal.open && !profileId) || !pending)
      return
    const next = pending
    pending = null
    const focusedProfile = profileId
    revision = next.revision
    ;({ people, links, groups } = fromSnapshot(next))
    if ($('results') && (!rebuild || view === 'Network')) {
      for (const select of app.querySelectorAll('[data-filter]')) {
        const key = select.dataset.filter
        select.innerHTML =
          '<option value="">All</option>' +
          options(
            [...new Set(people.map((p) => p[key]).filter(Boolean))].sort(),
            filters[key],
          )
      }
      draw()
    } else home()
    if (focusedProfile && modal.open) profile(focusedProfile)
    report('')
  }

  async function save(
    nextPeople,
    nextLinks,
    id,
    tableSaved = false,
    notes = [],
    photo,
    nextGroups = groups,
  ) {
    if (!canEdit || saving || closed) return
    const changes = directoryChanges(
      { people, links, groups },
      { people: nextPeople, links: nextLinks, groups: nextGroups },
      administrator,
      notes,
    )
    if (Object.values(changes).some((rows) => rows.length > 1000))
      return report('Save at most 1,000 changes of each kind at once.', true)
    if (!Object.values(changes).some((rows) => rows.length)) {
      if (tableSaved) leaveTableEdit()
      if (modal.open) modal.close()
      return report('No changes to save.')
    }
    saveRejected = false
    saving = true
    app.inert = true
    modal.inert = true
    report('Saving…')
    try {
      const committed = await apply(revision, changes, photo)
      if (closed) return
      if (!pending || BigInt(committed.revision) >= BigInt(pending.revision))
        pending = committed
      if (tableSaved) draft = null
      modal.close()
      profileId = ''
      saving = false
      flush(tableSaved || Boolean(id))
      if (id && person(id)) profile(id)
      report('Saved.')
      return true
    } catch (error) {
      saveRejected = true
      report(error.message, true)
      if (modal.open) {
        let message = modal.querySelector('[data-save-error]')
        if (!message) {
          message = document.createElement('p')
          message.dataset.saveError = ''
          message.setAttribute('role', 'alert')
          modal.append(message)
        }
        message.textContent = error.message
      }
    } finally {
      app.inert = false
      modal.inert = false
      saving = false
      flush()
    }
  }

  const actions = {
    previousPage: () => {
      offset = Math.max(0, offset - pageSize)
      draw()
    },
    nextPage: () => {
      offset += pageSize
      draw()
    },
    appendRow,
    leaveTableEdit,
    saveTable,
    enterTableEdit,
    setView: (element) => setView(element.dataset.view),
    profile: (element) => profile(element.dataset.id),
    edit: (element) => edit(element.dataset.id),
    editNote: (element) => editNote(element.dataset.id, element.dataset.note),
    edge: (element) => edge(element.dataset.id),
    connect: (element) => edge(null, element.dataset.id),
    close: () => modal.close(),
    clearFilters: () => {
      offset = 0
      filters = {}
      home()
    },
    sort: (element) => {
      offset = 0
      direction = order === element.dataset.id ? -direction : 1
      order = element.dataset.id
      draw()
    },
    focus: (element) => {
      view = 'Network'
      focusId = element.dataset.id
      groupFocus = ''
      query = ''
      filters = {}
      modal.close()
      home()
    },
    groupFocus: (element) => {
      view = 'Network'
      focusId = ''
      groupFocus = element.dataset.id
      query = ''
      home()
    },
  }
  const click = (event) => {
    const target = event.target.closest('[data-action]')
    if (target && Object.hasOwn(actions, target.dataset.action))
      actions[target.dataset.action](target)
  }
  const input = (event) => {
    if (event.target.dataset.input === 'command') commandInput()
    if (event.target.dataset.input === 'query') {
      offset = 0
      query = event.target.value
      draw()
    }
  }
  const change = (event) => {
    const element = event.target
    if (element.dataset.change === 'compare')
      selections[Number(element.dataset.index)] = element.value
    else if (element.dataset.change === 'filter') {
      offset = 0
      filters[element.dataset.filter] = element.value
    } else return
    draw()
  }
  const close = () => {
    if (!modal.open) profileId = ''
    flush()
  }
  app.addEventListener('click', click)
  app.addEventListener('input', input)
  app.addEventListener('change', change)
  modal.addEventListener('click', click)
  modal.addEventListener('close', close)

  return {
    receive(next) {
      if (
        BigInt(next.revision) <= BigInt(pending?.revision ?? revision) &&
        $('results')
      )
        return
      pending = next
      // A reload triggered by a failed write can arrive after the conflict message.
      if (!saving && !saveRejected && (draft || (modal.open && !profileId)))
        report('Updates are waiting. Finish or cancel this edit to see them.')
      flush()
    },
    photoReady() {
      if (!closed && !draft && (!modal.open || profileId)) {
        draw()
        if (profileId && modal.open) profile(profileId)
      }
    },
    dispose() {
      closed = true
      networkStop()
      app.removeEventListener('click', click)
      app.removeEventListener('input', input)
      app.removeEventListener('change', change)
      modal.removeEventListener('click', click)
      modal.removeEventListener('close', close)
      modal.close()
      modal.innerHTML = ''
      app.innerHTML = ''
    },
  }
}
