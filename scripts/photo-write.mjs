import { randomUUID } from 'node:crypto'

// The key is never supplied by, or disclosed to, the caller before commit.
// Only this invocation can attach this fresh object. Never clean up a collision.
export async function writePhoto({
  userId,
  member,
  remove,
  profile,
  revision,
  jpeg,
}) {
  const key = userId + '/' + randomUUID() + '.jpg'
  const upload = await member.storage
    .from('circle-photos')
    .upload(key, jpeg, { contentType: 'image/jpeg', upsert: false })
  if (upload.error) return { status: 400, code: 'UPLOAD' }
  const result = await member.rpc('circle_apply', {
    expected_revision: revision,
    changes: { people: [{ ...profile, operation: 'upsert', photo_key: key }] },
  })
  if (!result.error) return { status: 200, revision: result.data }
  const code = result.error.code
  // A transport timeout is not proof of rollback. A retry could race an in-flight commit.
  if (
    !/^(PT4\d\d|22[A-Z0-9]{3}|23[A-Z0-9]{3}|40001|40P01|42501)$/.test(
      code ?? '',
    )
  )
    return { status: 503, code: 'UNKNOWN' }
  const failure = {
    status: result.status === 409 ? 409 : 400,
    code,
    cleanupPending: true,
  }
  try {
    const { data, error } = await member.rpc('circle_snapshot')
    if (
      error ||
      !Array.isArray(data?.people) ||
      data.people.some((row) => row.photo_key === key)
    )
      return failure
    const removed = await remove(key)
    if (!removed.error && removed.data?.some((row) => row.name === key))
      failure.cleanupPending = false
  } catch {
    // Preserve the transaction error, including stale revision errors.
  }
  return failure
}
