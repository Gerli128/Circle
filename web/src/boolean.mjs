// A null predicate means the field is unknown, including under negation.
export function expression(tokens) {
  const input = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if ((token.test || token === '(' || token === 'not') && (input.at(-1)?.test || input.at(-1) === ')'))
      input.push('and')
    input.push(token)
  }
  // A list of countries at the start of a scope shares a trailing entry cohort.
  for (let i = 0; i < input.length; i++) {
    if ((i && input[i - 1] !== '(') || input[i]?.key !== 'country') continue
    let j = i
    while (input[j + 1] === 'or' && input[j + 2]?.key === 'country') j += 2
    if (j > i && input[j + 1] === 'and' && input[j + 2]?.key === 'year') {
      input.splice(j + 1, 0, ')')
      input.splice(i, 0, '(')
      i = j + 2
    }
  }
  let index = 0
  function unary() {
    const token = input[index++]
    if (token === 'not') return { op: 'not', child: unary() }
    if (token === '(') {
      const group = or()
      if (input[index++] !== ')') throw Error('Close the filter parentheses.')
      return group
    }
    if (!token?.test) throw Error('Expected a filter near “' + (token ?? 'end of query') + '”.')
    return token
  }
  function chain(op, next) {
    let left = next()
    while (input[index] === op) {
      index++
      left = { op, left, right: next() }
    }
    return left
  }
  const and = () => chain('and', unary)
  const or = () => chain('or', and)
  const tree = or()
  if (index !== input.length) throw Error('Unexpected closing parenthesis.')
  return tree
}

export function evaluate(node, person) {
  if (!node.op) return node.test(person)
  if (node.op === 'not') {
    const result = evaluate(node.child, person)
    return result === null ? null : !result
  }
  const decisive = node.op === 'or'
  const a = evaluate(node.left, person)
  if (a === decisive) return decisive
  const b = evaluate(node.right, person)
  return b === decisive ? decisive : a === null || b === null ? null : !decisive
}

export function describe(node, omit, nested = false) {
  if (node === omit) return ''
  if (!node.op) return omit ? node.source : (node.description ?? node.label)
  if (node.op === 'not') {
    const child = describe(node.child, omit, true)
    return child && 'NOT ' + child
  }
  const left = describe(node.left, omit, true),
    right = describe(node.right, omit, true)
  if (!left || !right) return left || right
  const text = left + ' ' + node.op.toUpperCase() + ' ' + right
  return nested ? '(' + text + ')' : text
}
