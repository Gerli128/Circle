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
    view = 'Cards',
    query = '',
    filters = {},
    order = 'name',
    direction = 1,
    focusId = ''
  const fields = {
    name: 'Name',
    cn: 'Chinese name',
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
  const types = [
    'Friends',
    'Dating',
    'Roommates',
    'Classmates',
    'Family',
    'Conflict',
    'Acquaintances',
  ]
  const colors = [
    '#357e6d',
    '#d95786',
    '#507ac4',
    '#ad8536',
    '#9164ba',
    '#d84a32',
    '#889890',
  ]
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
    notes: 'newNote',
    note: 'newNote',
    'replace note': 'replaceNote',
    'delete note': 'deleteNote',
  }
  const newId = () => crypto.randomUUID()
  let draft = null,
    networkStop = () => {}
  function parseCommand(input) {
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
        !['newNote', 'replaceNote'].includes(k) &&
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
    if (add) {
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
          ![found.name, found.cn].some((n) => n && norm(n) === norm(target)))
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
    const matches = exactPeople(people, target)
    if (matches.length !== 1)
      throw Error(
        matches.length
          ? 'Multiple people match. Use a unique student ID.'
          : 'Person not found. Use /add to create someone.',
      )
    if (!Object.keys(values).length)
      throw Error('Include a field to update, e.g. #room: 234.')
    const p = matches[0],
      notes = []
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
    return { add: false, values, p, notes }
  }
  function commandInput() {
    query = $('q').value
    if (!compareMode()) selections = ['', '', '']
    draw()
  }
  function commandMode() {
    return /^(?:#|\/|add(?: person)?\s|update\s)/i.test(query.trim())
  }
  function submitCommand() {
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
      const { add, values, p, notes } = parseCommand(query)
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
          '</div><button class=primary id=confirmCommand>Confirm ' +
          (add ? 'creation' : 'changes') +
          '</button>',
      )
      $('confirmCommand').onclick = () => {
        query = displayName(next)
        save(ps, links, next.id, false, notes)
      }
    } catch (e) {
      $('commandStatus').textContent = e.message
    }
  }
  const tableKeys = [...Object.keys(fields), 'newNote']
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
    const tabs = ['Cards', 'Table', 'Network']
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
          : '<div class=row><div class=grow><h1>Relationship network</h1><p class=muted>Explore social clusters. People with stronger connections are pulled closer together.</p></div>' +
            (canEdit
              ? '<button class=primary data-action="edge">＋ Add connection</button>'
              : '') +
            '</div><div id=results></div>')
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
    'a an the who what which is are was were be been people person persons ppl student students in on at of to from with for and that those show find me please list all born birthday birthdays takes take taking studies studying study reads doing doing currently have has anyone there room number name whose can you tell about compare versus vs'.split(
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
  function relationFilter(q) {
    const rel = q.match(
      /\b(roommates?|friends?|connected|dating|classmates?|partners?)\s+(?:(?:of|with|to|is)\s+)?(.+)/i,
    )
    if (!rel) return null
    const t = exactPeople(people, rel[2].trim().replace(/[?？]+$/, ''))
    if (t.length !== 1) return { test: () => false }
    let id = t[0],
      kind = rel[1].toLowerCase(),
      type = kind.startsWith('room')
        ? 'Roommates'
        : kind.startsWith('class')
          ? 'Classmates'
          : kind.startsWith('friend')
            ? 'Friends'
            : 'Dating'
    return {
      test: (p) =>
        p !== id &&
        ((type === 'Roommates' &&
          norm(id.room) &&
          norm(id.room) === norm(p.room)) ||
          (type === 'Classmates' &&
            norm(id.group) &&
            p.group === id.group &&
            p.year === id.year) ||
          edges(id.id).some(
            (l) =>
              other(l, id.id) === p.id &&
              (kind === 'connected' || l.type === type),
          )),
    }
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
    const rest = raw
      .replace(/\broom number\s+/gi, 'room ')
      .replace(/\bbirthday (?:in|on)\s+/gi, 'birthday ')
      .replace(/\bmissing birthdays?\b/gi, () => {
        criteria.push((p) => !p.birthday)
        terms.push('Missing birthdays')
        return ' '
      })
      .replace(
        /\b(student id|school year|room|birthday|year|id|class|country|major|track|name|gender)(?:\s*:\s*|\s+)("([^"]+)"|[^\s,]+)/gi,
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
              return [p.name, p.cn].some((v) => norm(v) === norm(term))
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
        }
      }
      i++
    }
    return {
      test: (p) => criteria.length > 0 && criteria.every((fn) => fn(p)),
      terms,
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
        people.flatMap((p) => [p.name, p.cn, p.sid]).filter(Boolean),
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
  function draw() {
    networkStop()
    const search =
      view === 'Network' ||
      draft ||
      (view === 'Cards' && (commandMode() || compareMode() || !query.trim()))
        ? null
        : makeSearch(query)
    const list = search ? match(search) : [],
      keys = Object.keys(fields),
      root = $('results')
    if (!root) return
    root.oninput = root.onpaste = root.onkeydown = null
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
      if (!search.terms.length) {
        root.innerHTML =
          '<p class=empty-hint>No recognized criteria. Try room 253, Japan 2026 or birthday November.</p>'
        return
      }
      const q = norm(query),
        direct = list.filter((p) =>
          [p.name, p.cn, p.sid].some((v) => norm(v) === q),
        )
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
          '</div><button data-action="profile" data-id="' +
          esc(p.id) +
          '" >View full card</button></div>'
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
        ' found</span><span>Tap a person to expand their card</span></div><div class=result-list>' +
        list
          .map(
            (p) =>
              '<button class=result-row data-action="profile" data-id="' +
              esc(p.id) +
              '" >' +
              avatar(p) +
              '<span class=result-main><b>' +
              esc(displayName(p)) +
              '</b><small>' +
              esc(
                [
                  p.cn,
                  p.country,
                  p.year ? 'Class of ' + p.year : '',
                  p.room ? 'Room ' + p.room : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
              ) +
              '</small></span><span class=pill>View</span></button>',
          )
          .join('') +
        '</div>'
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
    root.innerHTML = network(people)
    startNetwork3D()
  }
  function show(html, id = '') {
    profileId = id
    modal.innerHTML =
      '<div class=row><span class=grow></span><button aria-label=Close data-action=close>×</button></div>' +
      html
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
          esc(l.type) +
          ' · ' +
          esc(l.level) +
          '/5</button></p>',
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
                  : '') +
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
  function edge(id, a) {
    if (people.length < 2) return alert('Add two people first.')
    let l = links.find((x) => x.id === id) || {
      a: a || people[0].id,
      level: '3',
    }
    if (!canEdit) {
      show(
        '<h2>' +
          esc(l.type) +
          '</h2><p>' +
          esc(displayName(person(l.a))) +
          ' · ' +
          esc(displayName(person(l.b))) +
          '</p><p>Closeness ' +
          esc(l.level) +
          '/5</p><p>' +
          esc(l.description) +
          '</p>',
      )
      return
    }
    show(
      '<h2>Connection</h2><form id=connection><label>Person A<select name=a>' +
        choose(l.a) +
        '</select></label><label>Person B<select name=b>' +
        choose(l.b || people.find((p) => p.id !== l.a).id) +
        '</select></label><label>Relationship<select name=type>' +
        options(types, l.type) +
        '</select></label><label>Closeness · 1 distant to 5 closest<select name=level>' +
        options(['1', '2', '3', '4', '5'], l.level) +
        '</select></label><label>Description<textarea name=description maxlength=4000>' +
        esc(l.description) +
        '</textarea></label><p>Visible to all members. Only record connections both people agree to share.</p><button class=primary>Save connection</button> ' +
        (id && (administrator || l.author === userId)
          ? '<button type=button id=del>Remove</button>'
          : '') +
        '</form>',
    )
    let rest = links.filter((x) => x !== l)
    if ($('del'))
      $('del').onclick = () => {
        if (confirm('Remove this connection?')) save(people, rest)
      }
    $('connection').onsubmit = (e) => {
      e.preventDefault()
      let x = Object.fromEntries(new FormData(e.target))
      if (
        x.a === x.b ||
        rest.some(
          (y) =>
            y.type === x.type &&
            [y.a, y.b].includes(x.a) &&
            [y.a, y.b].includes(x.b),
        )
      )
        return alert('Choose two different people and a new connection.')
      save(people, [...rest, { ...x, id: id || crypto.randomUUID() }])
    }
  }
  function network(list) {
    list = list.filter(
      (p) =>
        !focusId ||
        p.id === focusId ||
        edges(focusId).some((l) => other(l, focusId) === p.id),
    )
    const filtered = new Map(list.map((p) => [p.id, p]))
    let nodes = [...filtered.values()],
      edgesNow = links.filter((l) => filtered.has(l.a) && filtered.has(l.b))
    const legend = types
      .map((t, i) => '<span style="color:' + colors[i] + '">● ' + t + '</span>')
      .join('')
    return (
      '<div class=network-tools><select aria-label="Focus person" data-change="focus"><option value="">All people</option>' +
      choose(focusId) +
      '</select><button data-action="resetNetwork">Reset view</button><span class=grow></span><span class=muted>' +
      nodes.length +
      ' people · ' +
      edgesNow.length +
      ' relationships</span></div><div class=legend>' +
      legend +
      '</div><div class=network-shell><canvas id=network3d aria-label="Interactive three-dimensional relationship network"></canvas></div><div class=network-note>Drag to rotate · scroll or pinch to zoom · select a node to open a profile. Closer relationships have thicker links. Groups form naturally from the manually recorded connections.</div>'
    )
  }
  function resetNetwork() {
    focusId = ''
    draw()
  }
  function startNetwork3D() {
    const canvas = $('network3d')
    if (!canvas) return
    const ctx = canvas.getContext('2d'),
      box = canvas.getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = box.width * dpr
    canvas.height = box.height * dpr
    ctx.scale(dpr, dpr)
    const W = box.width,
      H = box.height,
      ps = people.filter(
        (p) =>
          !focusId ||
          p.id === focusId ||
          edges(focusId).some((l) => other(l, focusId) === p.id),
      ),
      ids = new Set(ps.map((p) => p.id)),
      es = links.filter((l) => ids.has(l.a) && ids.has(l.b))
    const n = ps.length,
      pts = ps.map((p, i) => {
        let a = i * 2.399963,
          r = 105 + Math.sqrt(i + 1) * 23
        return {
          p,
          x: Math.cos(a) * r,
          y: Math.sin(a * 1.31) * r * 0.7,
          z: Math.sin(a) * r * 0.8,
          vx: 0,
          vy: 0,
          vz: 0,
        }
      }),
      byId = new Map(pts.map((v) => [v.p.id, v]))
    let rotX = -0.28,
      rotY = 0.25,
      zoom = 1,
      drag = null,
      raf = 0,
      selected = null,
      dirty = true
    const pointers = new Map()
    let pinch = 0
    // Seed the layout by graph communities, then relax connected nodes toward one another.
    for (
      let k = 0;
      k < Math.min(150, Math.max(20, Math.floor(18000000 / (n * n || 1))));
      k++
    ) {
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          let a = pts[i],
            b = pts[j],
            dx = a.x - b.x,
            dy = a.y - b.y,
            dz = a.z - b.z,
            d2 = dx * dx + dy * dy + dz * dz + 1,
            f = 5000 / d2 / Math.sqrt(d2)
          a.vx += dx * f * 0.12
          a.vy += dy * f * 0.12
          a.vz += dz * f * 0.12
          b.vx -= dx * f * 0.12
          b.vy -= dy * f * 0.12
          b.vz -= dz * f * 0.12
        }
      for (const e of es) {
        let a = byId.get(e.a),
          b = byId.get(e.b)
        if (!a || !b) continue
        let dx = b.x - a.x,
          dy = b.y - a.y,
          dz = b.z - a.z,
          d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1,
          target =
            e.type === 'Conflict' ? 240 : 45 + (5 - Number(e.level)) * 30,
          f = ((d - target) * 0.075) / d
        a.vx += dx * f
        a.vy += dy * f
        a.vz += dz * f
        b.vx -= dx * f
        b.vy -= dy * f
        b.vz -= dz * f
      }
      for (const a of pts) {
        a.vx += -a.x * 0.0008
        a.vy += -a.y * 0.0008
        a.vz += -a.z * 0.0008
        let speed = Math.hypot(a.vx, a.vy, a.vz),
          cap = Math.min(1, 12 / (speed || 1))
        a.x += a.vx * cap
        a.y += a.vy * cap
        a.z += a.vz * cap
        a.vx *= 0.82
        a.vy *= 0.82
        a.vz *= 0.82
      }
    }
    const radius = Math.max(1, ...pts.map((a) => Math.hypot(a.x, a.y, a.z))),
      fit = Math.min(
        1,
        Math.max(0.03, (Math.min(W, H) / 2 - 40) / (radius * 1.35)),
      )
    function project(a) {
      let cy = Math.cos(rotY),
        sy = Math.sin(rotY),
        cx = Math.cos(rotX),
        sx = Math.sin(rotX),
        x = a.x * cy - a.z * sy,
        z = a.x * sy + a.z * cy,
        y = a.y * cx - z * sx
      z = a.y * sx + z * cx
      let depth = 1 / (1 + z / (radius * 3))
      return {
        x: W / 2 + x * depth * zoom * fit,
        y: H / 2 + y * depth * zoom * fit,
        z,
        scale: depth * zoom * Math.sqrt(fit),
      }
    }
    function frame() {
      if (!canvas.isConnected) return
      if (!dirty) {
        raf = requestAnimationFrame(frame)
        return
      }
      dirty = false
      ctx.clearRect(0, 0, W, H)
      let projected = new Map(pts.map((a) => [a.p.id, project(a)]))
      // soft depth grid / ambient points
      for (let i = 0; i < 70; i++) {
        let x = (i * 97) % W,
          y = (i * 151) % H
        ctx.fillStyle = 'rgba(190,210,195,.10)'
        ctx.fillRect(x, y, 1, 1)
      }
      for (const e of es) {
        let a = projected.get(e.a),
          b = projected.get(e.b)
        if (!a || !b) continue
        let c = colors[types.indexOf(e.type)] || '#8b9991'
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.strokeStyle = c
        ctx.globalAlpha = 0.22 + Number(e.level) * 0.095
        ctx.lineWidth =
          (0.6 + Number(e.level) * 0.62) * Math.min(a.scale, b.scale)
        ctx.stroke()
        ctx.globalAlpha = 1
      }
      let sorted = [...pts].sort(
        (a, b) => projected.get(b.p.id).z - projected.get(a.p.id).z,
      )
      for (const a of sorted) {
        let q = projected.get(a.p.id),
          r = Math.max(4.5, 8 * q.scale),
          active = selected === a.p.id || focusId === a.p.id
        ctx.beginPath()
        ctx.arc(q.x, q.y, r + (active ? 3 : 0), 0, Math.PI * 2)
        ctx.fillStyle = active ? '#d7f5a5' : '#c5d4cc'
        ctx.shadowColor = active ? '#d7f5a5' : '#8ab4a0'
        ctx.shadowBlur = active ? 20 : 10
        ctx.fill()
        ctx.shadowBlur = 0
        ctx.lineWidth = 1.3
        ctx.strokeStyle = '#263a32'
        ctx.stroke()
        if (q.scale > 0.58) {
          ctx.font = 11 * q.scale + 1 + 'px Inter,system-ui'
          ctx.textAlign = 'center'
          ctx.fillStyle = '#e0e7e2'
          ctx.fillText(
            displayName(a.p).length > 19
              ? displayName(a.p).slice(0, 18) + '…'
              : displayName(a.p),
            q.x,
            q.y + r + 14 * q.scale,
          )
        }
      }
      raf = requestAnimationFrame(frame)
    }
    frame()
    canvas.onpointerdown = (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 1)
        drag = { x: e.clientX, y: e.clientY, moved: false }
      else {
        drag = null
        const [a, b] = pointers.values()
        pinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove = (e) => {
      if (!pointers.has(e.pointerId)) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 2) {
        const [a, b] = pointers.values(),
          d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch > 0) zoom = Math.max(0.45, Math.min(3, (zoom * d) / pinch))
        pinch = d
        dirty = true
        return
      }
      if (!drag) return
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
      rotY += dx * 0.008
      rotX = Math.max(-1.4, Math.min(1.4, rotX + dy * 0.008))
      drag.x = e.clientX
      drag.y = e.clientY
      dirty = true
    }
    canvas.onpointerup = (e) => {
      if (pointers.size === 1 && drag && !drag.moved) {
        let rect = canvas.getBoundingClientRect(),
          x = e.clientX - rect.left,
          y = e.clientY - rect.top,
          best = null,
          dist = 24
        for (const a of pts) {
          let q = project(a),
            d = Math.hypot(q.x - x, q.y - y)
          if (d < dist) {
            dist = d
            best = a.p
          }
        }
        if (best) {
          selected = best.id
          dirty = true
          profile(best.id)
        }
      }
      pointers.delete(e.pointerId)
      drag = null
      pinch = 0
    }
    canvas.onpointercancel = () => {
      pointers.clear()
      drag = null
      pinch = 0
    }
    canvas.onwheel = (e) => {
      e.preventDefault()
      zoom = Math.max(0.45, Math.min(3, zoom * (e.deltaY > 0 ? 0.92 : 1.08)))
      dirty = true
    }
    canvas.oncontextmenu = (e) => e.preventDefault()
    const resize = () => {
      if (canvas.isConnected) {
        networkStop()
        startNetwork3D()
      }
    }
    window.addEventListener('resize', resize)
    networkStop = () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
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
    ;({ people, links } = fromSnapshot(next))
    if ($('results') && !rebuild) {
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
  ) {
    if (!canEdit || saving || closed) return
    const changes = directoryChanges(
      { people, links },
      { people: nextPeople, links: nextLinks },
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
    resetNetwork,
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
      query = ''
      filters = {}
      modal.close()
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
    } else if (element.dataset.change === 'focus') focusId = element.value
    else return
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
