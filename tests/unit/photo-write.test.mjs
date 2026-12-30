import test from 'node:test'
import assert from 'node:assert/strict'
import { writePhoto } from '../../scripts/photo-write.mjs'

async function exercise({
  code,
  attached,
  cleanupError,
  uploadFailed,
  snapshotFailed,
} = {}) {
  const removed = [],
    uploads = []
  const profile = { id: 'fixture', photo_key: 'somebody/previous.jpg' }
  const member = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'circle-photos')
        return {
          upload: async (key, bytes, options) => {
            assert.equal(options.upsert, false)
            uploads.push(key)
            return { error: uploadFailed }
          },
        }
      },
    },
    async rpc(name, args) {
      if (name === 'circle_apply') {
        assert.equal(args.expected_revision, '4')
        assert.equal(args.changes.people[0].photo_key, uploads[0])
        return code ? { error: { code }, status: 409 } : { data: '5' }
      }
      assert.equal(name, 'circle_snapshot')
      if (snapshotFailed) throw Error('unavailable')
      return {
        data: {
          people: [
            profile,
            {
              id: 'other',
              photo_key: attached ? uploads[0] : 'other/photo.jpg',
            },
          ],
        },
      }
    },
  }
  const result = await writePhoto({
    member,
    userId: 'editor',
    profile,
    revision: '4',
    jpeg: Buffer.from('sample'),
    remove: async (key) => {
      removed.push(key)
      if (cleanupError) throw Error('Storage failure')
      return { data: [{ name: key }] }
    },
  })
  assert.match(uploads[0], /^editor\/[a-f0-9-]{36}\.jpg$/)
  assert.equal(profile.photo_key, 'somebody/previous.jpg')
  return { result, removed, uploads }
}
test('successful save attaches the fresh key and never removes photos', async () => {
  const { result, removed } = await exercise()
  assert.deepEqual(result, { revision: '5', status: 200 })
  assert.deepEqual(removed, [])
})
test('stale write cleans only the fresh upload, preserving old and unrelated objects', async () => {
  const { result, removed, uploads } = await exercise({ code: 'PT409' })
  assert.deepEqual(removed, uploads)
  assert.deepEqual(result, {
    status: 409,
    code: 'PT409',
    cleanupPending: false,
  })
})
test('failed cleanup retains the original database error', async () => {
  const { result, removed } = await exercise({
    code: 'PT409',
    cleanupError: true,
  })
  assert.equal(removed.length, 1)
  assert.deepEqual(result, { status: 409, code: 'PT409', cleanupPending: true })
})
test('never delete on upload collision, uncertain commit, failed reference check or another attachment', async () => {
  for (const options of [
    { uploadFailed: true },
    { code: 'TIMEOUT' },
    { code: '23505', snapshotFailed: true },
    { code: 'PT409', attached: true },
  ]) {
    const { removed, result } = await exercise(options)
    assert.deepEqual(removed, [])
    assert.notEqual(result.status, 200)
  }
})
