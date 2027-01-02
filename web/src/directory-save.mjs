// The RPC serializes writes using a directory-wide revision. Retry a rejected
// profile-only batch once if every target still matches the draft's baseline.
export async function saveDirectoryChanges({ revision, changes, baseline, write, loadSnapshot }) {
  try {
    return await write(revision)
  } catch (error) {
    if (error?.code !== 'PT409' || error.cleanupPending || !changes.people.length ||
        changes.people.some(row => row.operation !== 'upsert') ||
        Object.entries(changes).some(([kind, rows]) => kind !== 'people' && rows.length)) throw error

    const latest = await loadSnapshot().catch(() => null)
    if (!latest || BigInt(latest.revision) <= BigInt(revision)) throw error
    const byId = rows => new Map(rows.map(row => [row.id, JSON.stringify(row)]))
    const before = byId(baseline)
    const now = byId(latest.people)
    if (changes.people.some(({ id }) => before.get(id) !== now.get(id))) throw error

    return write(latest.revision)
  }
}
