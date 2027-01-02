import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { adminClient, connect, required, reportFailure } from './operations.mjs'

const legacyTables = [
  'auth.users', 'auth.identities', 'public.circle_members', 'public.people',
  'circle_private.person_contacts', 'public.person_notes', 'public.relationships',
  'circle_private.legacy_sources', 'circle_private.import_batches',
  'circle_private.gate_settings', 'public.circle_audit',
]
const previousTables = [
  ...legacyTables, 'circle_private.relationship_archive', 'public.circle_groups', 'public.circle_group_members',
  'circle_private.daily_login_settings', 'circle_private.daily_login_accounts',
]
const tables = [...previousTables, 'circle_private.directory_fields']
const photoPattern = /^[a-f0-9-]{36}\/[a-f0-9-]{36}\.jpg$/
const archivePattern = /^circle-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ-[a-f0-9]{8}\.tar\.age$/
const hashPattern = /^[a-f0-9]{64}$/

function command(binary, args, { env, cwd, onChunk } = {}) {
  return new Promise((resolveCommand, reject) => {
    const child = spawn(binary, args, {
      cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15 * 60 * 1000,
    })
    const chunks = []
    child.stdout.on('data', bytes => {
      if (onChunk) onChunk(bytes)
      else chunks.push(bytes)
    })
    child.once('error', reject)
    child.once('close', code => {
      if (code === 0) resolveCommand(Buffer.concat(chunks).toString())
      else reject(new Error(`${binary} ${args[0]} failed (exit ${code ?? 'timeout'}).`))
    })
  })
}

function postgresEnvironment(name) {
  const url = new URL(required(name))
  const sslmode = url.searchParams.get('sslmode') ?? 'prefer'
  return {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: sslmode,
    PGCONNECT_TIMEOUT: '10',
    ...(sslmode === 'verify-full' ? { PGSSLROOTCERT: url.searchParams.get('sslrootcert') ?? 'system' } : {}),
  }
}

async function sha(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function workspace(action) {
  const root = resolve(process.env.CIRCLE_BACKUP_WORK_DIR ?? 'backups')
  await mkdir(root, { mode: 0o700, recursive: true })
  const work = await mkdtemp(join(root, '.work-'))
  try { return await action(work) }
  finally { await rm(work, { recursive: true, force: true }) }
}

function retentionDays() {
  const days = Number(process.env.CIRCLE_BACKUP_RETENTION_DAYS ?? 14)
  if (!Number.isSafeInteger(days) || days < 14) throw new Error('Backup retention must be at least 14 days.')
  return days
}

async function dumpEntries(path, expected = tables) {
  const listing = await command('pg_restore', ['--list', path])
  const entries = new Map()
  for (const line of listing.split('\n')) {
    if (!/^\d+;/.test(line)) continue
    const entry = /^\d+; \d+ \d+ TABLE DATA (\w+) (\w+) /.exec(line)
    if (!entry) throw new Error('Archive contains an unexpected PostgreSQL entry.')
    const name = `${entry[1]}.${entry[2]}`
    if (!expected.includes(name) || entries.has(name)) throw new Error('Archive contains an unexpected PostgreSQL table.')
    entries.set(name, line)
  }
  if (entries.size !== expected.length) throw new Error('Archive is missing a PostgreSQL table.')
  return expected.map(table => entries.get(table)).join('\n')+'\n'
}

export async function makeBackup(directory) {
  const recipient = required('CIRCLE_BACKUP_AGE_RECIPIENT')
  if (!/^age1[a-z0-9]+$/.test(recipient)) throw new Error('Use an age X25519 public recipient.')
  const target = resolve(directory)
  await mkdir(target, { mode: 0o700, recursive: true })
  return workspace(async work => {
    const file = join(work, 'database.dump')
    const source = await connect()
    let revision, photoKeys
    try {
      await source.query('begin isolation level repeatable read read only')
      // A v4 manifest must never describe a pre-01200 dump.
      await source.query('select classifications from public.relationships limit 0')
      const snapshot = (await source.query('select pg_export_snapshot() as id')).rows[0].id
      revision = (await source.query('select revision::text from public.circle_revision')).rows[0].revision
      photoKeys = (await source.query('select photo_key from public.people where photo_key is not null order by photo_key'))
        .rows.map(row => row.photo_key)
      await command('pg_dump', ['--format=custom', '--data-only', '--no-owner', '--no-privileges',
        '--snapshot='+snapshot, '--file='+file, ...tables.map(table => '--table='+table)], {
        env: postgresEnvironment('CIRCLE_DATABASE_URL'),
      })
      await source.query('commit')
    } finally { await source.end() }

    await dumpEntries(file)
    await command('pg_restore', ['--data-only', '--file=/dev/null', file])
    const bucket = photoKeys.length ? adminClient().storage.from('circle-photos') : null
    const photographs = []
    for (const key of photoKeys) {
      if (!photoPattern.test(key)) throw new Error('Invalid photo reference in the database snapshot.')
      const { data, error } = await bucket.download(key)
      if (error || data.size > 1048576) throw new Error('Could not archive a referenced photograph.')
      const name = 'photos/'+key
      const path = join(work, name)
      await mkdir(join(path, '..'), { recursive: true, mode: 0o700 })
      await writeFile(path, Buffer.from(await data.arrayBuffer()), { mode: 0o600 })
      photographs.push({ key, sha256: await sha(path) })
    }

    const manifest = { version: 4, createdAt: new Date().toISOString(), revision,
      sourceUrl: new URL(required('VITE_SUPABASE_URL')).origin,
      databaseSha256: await sha(file), photographs }
    await writeFile(join(work, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
    const archive = `circle-${manifest.createdAt.slice(0,19).replaceAll(':','-')}Z-${randomUUID().slice(0,8)}.tar.age`
    const tar = join(work, 'circle.tar')
    await command('tar', ['-cf', tar, '--', 'manifest.json', 'database.dump',
      ...photographs.map(photo => 'photos/'+photo.key)], { cwd: work })
    const staging = join(target, '.'+archive)
    const destination = join(target, archive)
    try {
      await command('age', ['-r', recipient, '-o', staging, tar])
      const digest = await sha(staging)
      await rename(staging, destination)
      await writeFile(destination+'.sha256', digest+'\n', { mode: 0o600, flag: 'wx' })
      return { destination, digest }
    } finally { await rm(staging, { force: true }) }
  })
}

export async function publishBackup() {
  const retention = retentionDays()
  const remote = required('CIRCLE_BACKUP_REMOTE').replace(/\/+$/, '')
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*:[^\r\n]+$/.test(remote)) {
    throw new Error('Set a dedicated rclone remote and path for encrypted backups.')
  }
  return workspace(async work => {
    const { destination, digest } = await makeBackup(work)
    const filename = basename(destination)
    const remotePath = remote+'/'+filename
    await command('rclone', ['copyto', '--immutable', destination, remotePath])
    const remoteDigest = createHash('sha256')
    await command('rclone', ['cat', remotePath], { onChunk: chunk => remoteDigest.update(chunk) })
    if (remoteDigest.digest('hex') !== digest) throw new Error('Remote archive checksum did not match.')
    await command('rclone', ['copyto', '--immutable', destination+'.sha256', remotePath+'.sha256'])
    const expired = (await command('rclone', ['lsf', '--files-only', '--min-age', `${retention}d`, remote])).split('\n')
    for (const name of expired) {
      if (archivePattern.test(name) || (name.endsWith('.sha256') && archivePattern.test(name.slice(0, -7)))) {
        await command('rclone', ['deletefile', remote+'/'+name])
      }
    }
    return filename
  })
}

function validateManifest(manifest) {
  if (![1, 2, 3, 4].includes(manifest.version) || !/^\d+$/.test(manifest.revision) || !hashPattern.test(manifest.databaseSha256) ||
      !Array.isArray(manifest.photographs) || manifest.photographs.some(photo =>
        !photoPattern.test(photo.key) || !hashPattern.test(photo.sha256)) ||
      new Set(manifest.photographs.map(photo => photo.key)).size !== manifest.photographs.length) {
    throw new Error('Invalid backup manifest.')
  }
}

export async function restoreBackup(archive, verifyOnly = false) {
  const sourceFile = resolve(archive)
  const digest = (await readFile(sourceFile+'.sha256', 'utf8')).trim()
  if (!hashPattern.test(digest) || digest !== await sha(sourceFile)) throw new Error('Encrypted archive checksum did not match.')

  return workspace(async work => {
    const tar = join(work, 'circle.tar')
    await command('age', ['-d', '-i', required('CIRCLE_BACKUP_AGE_IDENTITY_FILE'), '-o', tar, sourceFile])
    const entries = (await command('tar', ['-tf', tar])).trimEnd().split('\n')
    if (entries.length < 2 || new Set(entries).size !== entries.length || entries.some(name =>
      !['manifest.json','database.dump'].includes(name) && !(name.startsWith('photos/') && photoPattern.test(name.slice(7))))) {
      throw new Error('Archive contains an unexpected path.')
    }
    const types = (await command('tar', ['-tvf', tar])).trimEnd().split('\n')
    if (types.some(line => !line.startsWith('-'))) throw new Error('Archive contains a non-regular file.')
    await command('tar', ['--no-same-owner', '--no-same-permissions', '-xf', tar], { cwd: work })
    const manifest = JSON.parse(await readFile(join(work, 'manifest.json'), 'utf8'))
    validateManifest(manifest)
    if (entries.length !== manifest.photographs.length + 2) throw new Error('Photo inventory did not match the archive.')
    const dump = join(work, 'database.dump')
    if (manifest.databaseSha256 !== await sha(dump)) throw new Error('Database checksum did not match.')
    const order = await dumpEntries(dump, manifest.version === 1 ? legacyTables : manifest.version === 2 ? previousTables : tables)
    for (const photo of manifest.photographs) {
      if (photo.sha256 !== await sha(join(work, 'photos', photo.key))) throw new Error('Photo checksum did not match.')
    }
    if (verifyOnly) return { revision: manifest.revision, photographs: manifest.photographs.length }

    if (manifest.version === 1)
      throw new Error('Restore this Phase 3 archive using Phase 3, then apply the directory migration.')
    const restoreUrl = new URL(required('CIRCLE_SUPABASE_RESTORE_URL')).origin
    if (restoreUrl === manifest.sourceUrl) throw new Error('Restore into a separate Supabase project.')
    const target = await connect('CIRCLE_RESTORE_DATABASE_URL')
    const bucket = adminClient('CIRCLE_SUPABASE_RESTORE_URL', 'CIRCLE_SUPABASE_RESTORE_ADMIN_KEY')
      .storage.from('circle-photos')
    const uploaded = []
    let databaseLoadStarted = false
    try {
      const checks = await target.query(`select exists(select 1 from auth.users) or
        exists(select 1 from public.circle_audit) or exists(select 1 from public.people) or
        exists(select 1 from circle_private.gate_settings) or
        exists(select 1 from circle_private.directory_fields) or exists(select 1 from circle_private.relationship_archive) or exists(select 1 from public.circle_groups) or
        exists(select 1 from circle_private.daily_login_accounts) or
        exists(select 1 from storage.objects where bucket_id='circle-photos') as occupied`)
      if (checks.rows[0].occupied) throw new Error('Restore requires a fresh project with migrations applied and an empty photo bucket.')
      for (const photo of manifest.photographs) {
        const bytes = await readFile(join(work, 'photos', photo.key))
        const result = await bucket.upload(photo.key, bytes, { upsert: false, contentType: 'image/jpeg' })
        if (result.error) throw new Error('A restore photo upload failed.')
        uploaded.push(photo.key)
        const check = await bucket.download(photo.key)
        if (check.error || !Buffer.from(await check.data.arrayBuffer()).equals(bytes)) {
          throw new Error('A restored photo did not match the backup.')
        }
      }
      const list = join(work, 'restore.list')
      const sql = join(work, 'restore.sql')
      await writeFile(list, order, { mode: 0o600 })
      await command('pg_restore', ['--data-only', '--no-owner', '--no-privileges', '--use-list='+list, '--file='+sql, dump])
      // Skip application audit triggers while replaying the original audit rows. Foreign keys remain active.
      const before = join(work, 'before.sql')
      const after = join(work, 'after.sql')
      const watched = ['circle_private.directory_fields', 'public.people', 'public.person_notes', 'public.relationships', 'public.circle_members', 'circle_private.person_contacts', 'public.circle_groups', 'public.circle_group_members']
      await writeFile(before, `select revision from public.circle_revision where singleton for update;
        do $$ begin
          if exists (select 1 from auth.users) or exists (select 1 from public.people)
            or exists (select 1 from public.circle_audit) or exists (select 1 from public.circle_groups)
            or exists (select 1 from circle_private.relationship_archive) then
            raise exception 'Restore target has changed';
          end if;
        end $$;
        delete from circle_private.daily_login_settings;
        `+watched.map(table => `alter table ${table} disable trigger user;`).join('\n')+'\n')
      const upgrade = manifest.version < 4
        ? 'update public.relationships set classifications = circle_private.relationship_labels(tags || array[relationship_type::text]);\n'
        : ''
      await writeFile(after, upgrade + watched.map(table => `alter table ${table} enable trigger user;`).join('\n')+
        `\nupdate public.circle_revision set revision = ${manifest.revision} where singleton;\n`)
      databaseLoadStarted = true
      await command('psql', ['-X', '--single-transaction', '--set=ON_ERROR_STOP=1',
        '--file='+before, '--file='+sql, '--file='+after], { env: postgresEnvironment('CIRCLE_RESTORE_DATABASE_URL') })
    } catch (error) {
      if (uploaded.length) {
        // A lost commit response must not remove objects that are already referenced.
        try {
          const removable = databaseLoadStarted ? (await target.query(`
            select key from unnest($1::text[]) as keys(key)
            where not exists (select 1 from public.people where photo_key = key)`, [uploaded])).rows.map(row => row.key) : uploaded
          if (removable.length) {
            const cleanup = await bucket.remove(removable)
            if (cleanup.error) throw cleanup.error
          }
        } catch {
          console.error('Restore cleanup needs attention. Keep the target isolated and under maintenance.')
        }
      }
      throw error
    } finally { await target.end() }
    return { revision: manifest.revision, photographs: manifest.photographs.length }
  })
}

async function main() {
  const [action, value] = process.argv.slice(2)
  switch (action) {
    case 'create': console.log((await makeBackup(value ?? 'backups')).destination); break
    case 'daily': console.log(await publishBackup()); break
    case 'verify':
    case 'restore':
      if (!value) throw new Error('Provide the encrypted archive path and its sibling .sha256 file.')
      console.log(await restoreBackup(value, action === 'verify'))
      break
    default: throw new Error('Usage: backup create [directory] | daily | verify ARCHIVE | restore ARCHIVE.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(reportFailure)
