import { shanghaiDay } from './search-dates.mjs'
import { cell } from './sheet.mjs'
import { clipboardRows } from './validation.mjs'

export function grid({
  rows,
  visible,
  labels,
  stack,
  selected,
  offset,
  pageSize,
  esc,
  editing,
  original,
  rejected,
}) {
  const today = shanghaiDay(new Date())
  const heading = visible
    .map(({ key, width }) => {
      const priority = stack.findIndex((rule) => rule.key === key)
      const arrow =
        priority < 0 ? '' : (stack[priority].direction === 'asc' ? ' ↑' : ' ↓') + (priority + 1)
      const sort = key === 'newNote' ? '' : 'data-action="sort" tabindex="0"'
      return `<th draggable="true" data-id="${key}" ${sort} style="width:${width}px" title="${esc(labels[key])}">${esc(labels[key])}${arrow}</th>`
    })
    .join('')
  const body = rows
    .slice(offset, offset + pageSize)
    .map((row, i) => {
      const r = offset + i
      const before = original.get(row.id)
      const cells = visible
        .map(({ key }, c) => {
          const value = cell(row, key, today)
          const attrs = `data-r="${r}" data-c="${c}" data-field="${key}"`
          if (!editing) return `<td tabindex="0" ${attrs}>${esc(value === '' ? '—' : value)}</td>`
          const dirty = key !== 'age' && value !== (before?.[key] ?? '')
          return `<td><input aria-label="${esc(labels[key])} row ${r + 1}" ${attrs}
        class="${dirty ? (rejected ? 'rejected' : 'pending') : ''}" value="${esc(value)}" ${key === 'age' ? 'readonly' : ''}></td>`
        })
        .join('')
      return `<tr data-person="${esc(row.id)}" ${editing ? '' : 'data-action="profile" data-id="' + esc(row.id) + '"'}>
      <td><input type="checkbox" data-select aria-label="Select row ${r + 1}" ${selected.has(row.id) ? 'checked' : ''}> ${r + 1}</td>${cells}</tr>`
    })
    .join('')
  const width = 80 + visible.reduce((total, col) => total + col.width, 0)
  return `<div class="scroll sheet ${editing ? 'editgrid' : ''}"><table style="width:${width}px"><thead><tr>
    <th><input type="checkbox" aria-label="Select filtered rows" data-all ${rows.length && rows.every((p) => selected.has(p.id)) ? 'checked' : ''}> #</th>
    ${heading}</tr></thead><tbody>${body}</tbody></table></div>`
}

export function wireGrid(root, { rows, visible, original, editing, select, redraw, navigate, stage }) {
  const keys = visible.map((col) => col.key)
  const sheet = root.querySelector('.sheet')
  const rowOf = (el) => rows[Number(el.dataset.r)]
  const error = (message) => {
    root.querySelector('#rowErrors').textContent = message
  }
  sheet.querySelector('[data-all]').onchange = (e) => select(rows, e.target.checked)
  for (const box of sheet.querySelectorAll('[data-select]')) {
    box.onclick = (e) => e.stopPropagation()
    box.onchange = () => select([{ id: box.closest('tr').dataset.person }], box.checked)
  }
  function begin(el) {
    if (!editing || el.readOnly || el.dataset.edit !== undefined) return
    el.dataset.edit = rowOf(el)[el.dataset.field] ?? ''
    el.select()
  }
  sheet.onfocusin = ({ target }) => {
    if (editing && target.dataset.r !== undefined) target.select()
  }
  sheet.onfocusout = ({ target }) => {
    delete target.dataset.edit
  }
  sheet.ondblclick = ({ target }) => {
    if (target.dataset.r !== undefined) begin(target)
  }
  sheet.oninput = ({ target: el }) => {
    if (!editing || el.dataset.r === undefined || el.readOnly) return
    const row = rowOf(el),
      key = el.dataset.field
    el.dataset.edit ??= row[key] ?? ''
    row[key] = el.value
    el.className = el.value === (original.get(row.id)?.[key] ?? '') ? '' : 'pending'
  }
  sheet.oncopy = (e) => {
    const el = e.target
    if (
      el.dataset.r === undefined ||
      (el.dataset.edit !== undefined && el.selectionStart !== el.selectionEnd)
    )
      return
    e.preventDefault()
    e.clipboardData.setData('text/plain', String(cell(rowOf(el), el.dataset.field)))
  }
  sheet.onpaste = (e) => {
    const el = e.target
    if (!editing || el.dataset.r === undefined || el.readOnly) return
    const text = e.clipboardData.getData('text/plain')
    if (el.dataset.edit !== undefined && !/[\t\r\n]/.test(text)) return
    e.preventDefault()
    const r = +el.dataset.r,
      c = +el.dataset.c
    let block
    try {
      block = /[\t\r\n]/.test(text) ? clipboardRows(text) : [[text]]
    } catch (err) {
      return error(err.message)
    }
    if (
      block.some((row) => row.length > keys.length - c || keys.slice(c, c + row.length).includes('age'))
    )
      return error('Paste within editable columns. Age is calculated.')
    if (block.length > 1000) return error('Paste at most 1,000 rows.')
    if (block.length === 1 && block[0].length === 1) {
      begin(el)
      el.value = block[0][0]
      sheet.oninput({ target: el })
      return
    }
    stage(block, r, c, keys, rows)
    redraw(r, c)
  }
  sheet.onkeydown = (e) => {
    const el = e.target
    if (e.isComposing) return
    if (el.matches('th[data-action]') && ['Enter', ' '].includes(e.key)) {
      e.preventDefault()
      el.click()
      return
    }
    if (el.dataset.r === undefined) return
    const active = el.dataset.edit !== undefined
    if (editing && !el.readOnly) {
      if (e.key === 'Escape' && active) {
        e.preventDefault()
        el.value = el.dataset.edit
        sheet.oninput({ target: el })
        delete el.dataset.edit
        el.select()
        return
      }
      if (e.key === 'F2') {
        e.preventDefault()
        begin(el)
        return
      }
      if (
        !active &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.length === 1 || ['Backspace', 'Delete'].includes(e.key))
      )
        begin(el)
    }
    let r = +el.dataset.r,
      c = +el.dataset.c
    const step = e.shiftKey ? -1 : 1
    if (e.key === 'Enter') {
      if (!editing) return el.click()
      r += step
    } else if (e.key === 'Tab' && editing) {
      do {
        c += step
        if (c === keys.length) {
          c = 0
          r++
        }
        if (c < 0) {
          c = keys.length - 1
          r--
        }
      } while (keys[c] === 'age')
    } else if (!active && e.key.startsWith('Arrow')) {
      if (e.key === 'ArrowDown') r++
      if (e.key === 'ArrowUp') r--
      if (e.key === 'ArrowRight') c++
      if (e.key === 'ArrowLeft') c--
    } else return
    if (!rows[r] || !keys[c]) {
      if (e.key === 'Tab' && !active) return
      r = +el.dataset.r
      c = +el.dataset.c
    }
    e.preventDefault()
    navigate(rows[r].id, keys[c], el)
  }
}
