import assert from 'node:assert/strict'
import test from 'node:test'
import { saveDirectoryChanges } from '../../web/src/directory-save.mjs'

const baseline = [{ id: 'a', room: '101', photo_key: 'existing' }, { id: 'b', room: '102' }]
const profile = { id: 'a', operation: 'upsert', room: '201' }
const stale = Object.assign(new Error('Stale revision'), { code: 'PT409' })

function attempt({
  error = stale,
  changes = { people: [profile] },
  latest = { revision: '8', people: [baseline[0], { id: 'b', room: '202' }] },
  retryError,
} = {}) {
  const revisions = []
  const loads = []
  const save = saveDirectoryChanges({
    revision: '7', changes, baseline,
    async write(revision) {
      revisions.push(revision)
      if (revision === '7') throw error
      if (retryError) throw retryError
      return '9'
    },
    async loadSnapshot() {
      loads.push(true)
      if (latest instanceof Error) throw latest
      return latest
    },
  })
  return { save, revisions, loads }
}

test('retries unchanged profile updates and absent new profiles at the latest revision', async () => {
  const changes = { people: [profile, { id: 'new', operation: 'upsert' }], notes: [] }
  const { save, revisions } = attempt({ changes })
  assert.equal(await save, '9')
  assert.deepEqual(revisions, ['7', '8'])
})

test('keeps the entire batch pending when a target changes, is deleted or already exists', async () => {
  const changes = { people: [profile, { id: 'new', operation: 'upsert' }] }
  for (const people of [
    [{ ...baseline[0], photo_key: 'replacement' }, baseline[1]],
    [baseline[1]],
    [...baseline, { id: 'new' }],
  ]) {
    const { save, revisions } = attempt({ changes, latest: { revision: '8', people } })
    await assert.rejects(save, error => error === stale)
    assert.deepEqual(revisions, ['7'])
  }
})

test('leaves destructive and mixed writes, access failures and unconfirmed cleanup alone', async () => {
  const denied = Object.assign(new Error('Editor access is required'), { code: 'PT403' })
  const cleanupPending = Object.assign(new Error('Cleanup unconfirmed'), { code: 'PT409', cleanupPending: true })
  for (const [error, changes] of [
    [stale, { people: [{ ...profile, operation: 'delete' }] }],
    [stale, { people: [profile], notes: [{ id: 'note' }] }],
    [denied, { people: [profile] }],
    [cleanupPending, { people: [profile] }],
  ]) {
    const { save, revisions, loads } = attempt({ error, changes })
    await assert.rejects(save, original => original === error)
    assert.deepEqual(revisions, ['7'])
    assert.deepEqual(loads, [])
  }
})

test('preserves the conflict if the snapshot fails or another write wins the retry', async () => {
  for (const latest of [new Error('Snapshot unavailable'), { revision: '7', people: baseline }]) {
    const { save, revisions } = attempt({ latest })
    await assert.rejects(save, error => error === stale)
    assert.deepEqual(revisions, ['7'])
  }
  const { save, revisions, loads } = attempt({ retryError: stale })
  await assert.rejects(save, error => error === stale)
  assert.deepEqual(revisions, ['7', '8'])
  assert.equal(loads.length, 1)
})
