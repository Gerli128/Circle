import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clipboardRows,
  exactPeople,
  validateRows,
} from '../../web/src/validation.mjs'

test('IDs retain punctuation, case and zeros and outrank names', () => {
  const people = [
    { sid: '00-A', name: 'Kim' },
    { sid: '00-B', name: 'kim' },
    { name: '00-A' },
  ]
  assert.deepEqual(exactPeople(people, '00-A'), [people[0]])
  assert.equal(exactPeople(people, 'KIM').length, 2)
  for (const partial of ['00A', 'Kim L', 'Ki', '00'])
    assert.deepEqual(exactPeople(people, partial), [])
})
test('batch errors retain draft positions and validate leap days and lengths', () => {
  assert.equal(
    validateRows([
      {},
      { sid: '007', birthday: '02-29' },
      { sid: '7', year: 'Unknown' },
    ]),
    '',
  )
  const errors = validateRows([
    { sid: '7' },
    {},
    { sid: '7', birthday: '02-29', birthYear: '2025' },
    { year: 'x'.repeat(81) },
    { birthYear: '0000' },
  ])
  for (const problem of [
    'Row 3 · Duplicate',
    'Row 3 · Use',
    'Row 4 · year',
    'Row 5 · Birth',
  ])
    assert.ok(errors.includes(problem))
})
test('spreadsheet delimiters, trailing blanks and escaped quoted notes', () => {
  assert.deepEqual(clipboardRows('001\t\r\n002\t"a\nb""c"\r\n'), [
    ['001', ''],
    ['002', 'a\nb"c'],
  ])
  assert.throws(() => clipboardRows('a\t"broken'))
  assert.throws(() => clipboardRows('"a"b\tc'))
})
