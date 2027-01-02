import { columns } from './sheet.mjs'

export function sheetLayout({ userId, esc, show, modal, redraw, manage, report }) {
  const storageKey = 'circle:columns:v1:' + userId
  let saved, labels, custom, layout, dragged
  try {
    saved = JSON.parse(localStorage.getItem(storageKey))
  } catch {
    /* optional storage */
  }

  function reconcile(names, definitions) {
    labels = names
    custom = definitions
    layout = columns(Object.keys(labels), saved)
    return layout.filter((col) => !col.hidden)
  }
  function persist(next) {
    saved = next
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved))
    } catch {
      report('Column preferences are temporary in this browser.', true)
    }
    redraw()
  }
  function move(source, target) {
    if (source < 0 || target < 0 || target >= layout.length || source === target) return
    layout.splice(target, 0, ...layout.splice(source, 1))
    persist(layout)
  }
  function wire(root) {
    for (const th of root.querySelectorAll('th[draggable]')) {
      th.ondragstart = (e) => {
        dragged = th.dataset.id
        e.dataTransfer.setData('text/plain', dragged)
      }
      th.ondragend = () => {
        dragged = null
      }
      th.ondragover = (e) => {
        if (dragged) e.preventDefault()
      }
      th.ondrop = (e) => {
        e.preventDefault()
        move(
          layout.findIndex((c) => c.key === dragged),
          layout.findIndex((c) => c.key === th.dataset.id),
        )
        dragged = null
      }
    }
  }
  function open(focus) {
    const scroll = modal.scrollTop
    show(`<h2>Columns</h2><p class="muted">Visibility, order and width apply to your account on this browser. Name stays visible.</p>
      <button id="resetColumns">Reset layout</button>
      ${
        manage
          ? `<form class="row" id="addColumn"><input aria-label="Column name" placeholder="Column name" maxlength="48" required>
        <select aria-label="Field type"><option>text</option><option>number</option><option>date</option></select>
        <button class="primary">Add column</button></form><small>Shared values are visible to every member. Keep private numbers in Phone.</small>`
          : ''
      }
      <div class="column-list">${layout
        .map(({ key, width, hidden }, i) => {
          const label = esc(labels[key])
          return `<div class="row" data-index="${i}">
          <label class="grow"><input type="checkbox" ${hidden ? '' : 'checked'} ${key === 'name' ? 'disabled' : ''}> ${label}</label>
          <input type="number" min="96" max="480" value="${width}" aria-label="${label} width">
          <button aria-label="Move ${label} up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button aria-label="Move ${label} down" ${i === layout.length - 1 ? 'disabled' : ''}>↓</button>
          ${manage && custom.some((f) => f.id === key) ? '<button>Rename</button><button>Delete</button>' : ''}</div>`
        })
        .join('')}</div>`)
    if (focus) {
      modal.scrollTop = scroll
      modal.querySelector(focus)?.focus({ preventScroll: true })
    }
    modal.querySelector('#resetColumns').onclick = () => {
      persist([])
      open()
    }
    const form = modal.querySelector('#addColumn')
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault()
        manage({
          id: crypto.randomUUID(),
          name: form.querySelector('input').value.trim(),
          kind: form.querySelector('select').value,
          operation: 'upsert',
        })
      }
    for (const row of modal.querySelectorAll('[data-index]')) {
      const i = Number(row.dataset.index),
        col = layout[i]
      const [toggle, width] = row.querySelectorAll('input')
      toggle.onchange = () => {
        layout[i].hidden = !toggle.checked
        persist(layout)
      }
      width.onchange = () => {
        if (!width.value || !width.checkValidity()) width.value = layout[i].width
        layout[i].width = Number(width.value)
        persist(layout)
      }
      const [up, down, rename, remove] = row.querySelectorAll('button')
      for (const [button, delta] of [
        [up, -1],
        [down, 1],
      ])
        button.onclick = () => {
          move(i, i + delta)
          open(`[data-index="${i + delta}"] button:nth-of-type(${delta === 1 ? 2 : 1})`)
        }
      if (!rename) continue
      const field = custom.find((f) => f.id === col.key)
      rename.onclick = () => {
        const name = prompt('Rename shared column', field.name)
        if (name !== null && name.trim() !== field.name)
          manage({ ...field, name: name.trim(), operation: 'upsert' })
      }
      remove.onclick = () => {
        if (
          confirm(
            'Permanently delete “' + field.name + '” and all its values, including those in Trash?',
          )
        )
          manage({ id: field.id, operation: 'delete' })
      }
    }
  }
  return { reconcile, wire, open }
}
