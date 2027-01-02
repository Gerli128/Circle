import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { adminClient, connect, reportFailure, transaction } from './operations.mjs'
import { plan, readSources } from './migration-plan.mjs'

export async function importPlan(db, source) {
  return transaction(db, async () => {
    await db.query('select revision from public.circle_revision where singleton for update')
    const prior = await db.query('select id from circle_private.import_batches where fingerprint = $1', [source.fingerprint])
    if (prior.rowCount) return { batchId: prior.rows[0].id, alreadyImported: true }
    const occupied = await db.query('select exists(select 1 from public.people) as occupied')
    if (occupied.rows[0].occupied) throw new Error('Import requires a directory with no people. Use a new staging database.')
    const batchId = randomUUID()
    if (source.photos.length) {
      const bucket = adminClient().storage.from('circle-photos')
      for (const { key, bytes } of source.photos) {
        const stored = await bucket.upload(key, bytes, { contentType: 'image/jpeg', upsert: false })
        if (stored.error) {
          const existing = await bucket.download(key)
          if (existing.error || !Buffer.from(await existing.data.arrayBuffer()).equals(bytes)) {
            throw new Error('A migrated photograph failed upload or verification.')
          }
        }
      }
    }
    for (const { id, row, raw } of source.people) {
      await db.query(`insert into public.people select
        p.id,p.student_id,p.english_name,p.chinese_name,p.country,p.gender,p.domestic_status,
        p.birthday_month,p.birthday_day,p.birth_year,p.school_year,p.class_name,p.room,p.major,
        p.academic_track,p.photo_key
        from jsonb_populate_record(null::public.people,$1::jsonb) p`, [JSON.stringify(row)])
      if (raw.phone) {
        await db.query('insert into circle_private.person_contacts(person_id,phone) values ($1,$2)', [id, raw.phone])
      }
      await db.query(`insert into circle_private.legacy_sources values ('person',$1,$2,$3,$4)`,
        [raw.id, id, batchId, JSON.stringify(raw)])
    }
    for (const { id, person_id, note_text } of source.notes) {
      await db.query('insert into public.person_notes(id,person_id,note_text) values ($1,$2,$3)', [id, person_id, note_text])
    }
    const byPair = new Map()
    for (const { id, row, raw } of source.relationships) {
      await db.query(`insert into circle_private.legacy_sources values ('relationship',$1,$2,$3,$4)`,
        [raw.id, id, batchId, JSON.stringify(raw)])
      if (['Roommates', 'Classmates'].includes(row.relationship_type)) continue
      const key = row.person_a_id + '/' + row.person_b_id
      if (!byPair.has(key)) byPair.set(key, [])
      byPair.get(key).push(row)
    }
    for (const candidates of byPair.values()) {
      candidates.sort((a, b) => Number(a.relationship_type === 'Conflict') - Number(b.relationship_type === 'Conflict') ||
        b.closeness - a.closeness || a.id.localeCompare(b.id))
      const row = { ...candidates[0], tags: [...new Set(candidates.map(item => item.relationship_type))].sort() }
      await db.query(`insert into public.relationships(id,person_a_id,person_b_id,relationship_type,closeness,description,tags,classifications)
        select r.id,r.person_a_id,r.person_b_id,r.relationship_type,r.closeness,r.description,r.tags,circle_private.relationship_labels(r.tags)
        from jsonb_populate_record(null::public.relationships,$1::jsonb) r`, [JSON.stringify(row)])
    }
    const counts = (await db.query(`select (select count(*)::int from public.people) as people,
      (select count(*)::int from public.person_notes) as notes,
      (select count(*)::int from public.relationships) as relationships,
      (select count(*)::int from circle_private.legacy_sources where batch_id=$1) as original`, [batchId])).rows[0]
    if (counts.people !== source.people.length || counts.notes !== source.notes.length ||
        counts.relationships !== byPair.size || counts.original !== source.people.length + source.relationships.length) {
      throw new Error('Migrated rows did not match the source counts.')
    }
    const revision = (await db.query('update public.circle_revision set revision=revision+1 where singleton returning revision')).rows[0].revision
    await db.query('insert into circle_private.import_batches (id,fingerprint,applied_revision) values ($1,$2,$3)',
      [batchId, source.fingerprint, revision])
    return { batchId, revision }
  })
}

export async function rollbackImport(db, batchId) {
  return transaction(db, async () => {
    const revision = (await db.query('select revision from public.circle_revision where singleton for update')).rows[0].revision
    const batch = await db.query('select applied_revision from circle_private.import_batches where id=$1', [batchId])
    if (batch.rows[0]?.applied_revision !== revision) {
      throw new Error('The batch is missing or the directory has changed since import. Recover into a clean database from backup.')
    }
    await db.query(`delete from public.people where id in
      (select entity_id from circle_private.legacy_sources where batch_id=$1 and entity_type='person')`, [batchId])
    await db.query('delete from circle_private.legacy_sources where batch_id=$1', [batchId])
    await db.query('delete from circle_private.import_batches where id=$1', [batchId])
    await db.query('update public.circle_revision set revision=revision+1 where singleton')
  })
}

async function main() {
  const args = process.argv.slice(2)
  if (args[0] === 'rollback' && args.length === 2) {
    const db = await connect()
    try { await rollbackImport(db, args[1]) } finally { await db.end() }
    console.log('Batch rolled back. Storage objects are kept private for recovery.')
    return
  }
  if (args.length > 2 || !['apply', 'plan', undefined].includes(args[0])) {
    throw new Error('Usage: migrate-sqlite [plan [SQLITE_PATH] | apply --demo | apply --fictional=SQLITE_PATH | rollback BATCH_ID].')
  }
  const apply = args[0] === 'apply'
  const input = args[1]
  const path = !apply ? input : input?.startsWith('--fictional=') ? input.slice('--fictional='.length) : undefined
  if (apply && input !== '--demo' && !path) throw new Error('Confirm a fictional source using --demo or --fictional=SQLITE_PATH.')
  const source = plan(readSources(path))
  if (!apply) {
    console.log(JSON.stringify({ mode: 'dry run', ...source.summary }, null, 2))
    return
  }
  const db = await connect()
  try { console.log(JSON.stringify({ ...source.summary, ...await importPlan(db, source) }, null, 2)) }
  finally { await db.end() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(reportFailure)
