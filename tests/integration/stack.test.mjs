import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { resolve, join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { adminClient, connect, required } from '../../scripts/operations.mjs'
import { plan, readSources } from '../../scripts/migration-plan.mjs'
import { importPlan, rollbackImport } from '../../scripts/migrate-sqlite.mjs'
import { makeBackup, publishBackup, restoreBackup } from '../../scripts/backup.mjs'
import session from '../../api/session.mjs'

const url = required('VITE_SUPABASE_URL')
const key = required('VITE_SUPABASE_PUBLISHABLE_KEY')
const origin = required('CIRCLE_ORIGIN')
for (const address of [url, origin, required('CIRCLE_SUPABASE_RESTORE_URL')]) {
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(address).hostname),
    'Use disposable loopback Supabase instances for this test.')
}
const admin = adminClient()
const users = {}
const personA = randomUUID()
const personB = randomUUID()
const note = randomUUID()
const link = randomUUID()
const password = 'Fictional-Phase1-only-Test22!'
let db, revision, photoKey, photoBytes
const photo = id => `${id}/${randomUUID()}.jpg`
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const snapshot = client => client.rpc('circle_snapshot')
const save = (client, changes, expected = revision) =>
  client.rpc('circle_apply', { expected_revision: expected, changes })

async function provision(role) {
  const email = `fictional-${role}-${randomUUID()}@example.com`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  assert.ifError(error)
  if (role !== 'pending') {
    const result = await admin.from('circle_members').insert({ user_id: data.user.id, role: role === 'other' ? 'editor' : role })
    assert.ifError(result.error)
  }
  const client = createClient(url, key, options)
  const login = await client.auth.signInWithPassword({ email, password })
  assert.ifError(login.error)
  return { client, email, id: data.user.id, token: login.data.session.access_token }
}

async function successfulSave(client, changes) {
  const result = await save(client, changes)
  assert.ifError(result.error)
  revision = result.data
}

async function waitForRevision(observed, expected, timeout) {
  const deadline = Date.now() + timeout
  while (!observed.has(expected) && Date.now() < deadline) await pause(50)
  return observed.has(expected)
}

before(async () => {
  db = await connect()
  const initial = await db.query('select count(*)::int as size from public.people')
  assert.equal(initial.rows[0].size, 0, 'Start integration tests with an empty disposable directory.')
  for (const role of ['administrator', 'editor', 'viewer', 'other', 'pending']) users[role] = await provision(role)
  const first = await snapshot(users.editor.client)
  assert.ifError(first.error)
  revision = first.data.revision
})

after(async () => {
  for (const { client } of Object.values(users)) {
    await client.removeAllChannels()
    client.realtime.disconnect()
  }
  if (db) {
    try {
      await db.query('delete from public.people where id in ($1,$2)', [personA, personB])
      if (photoKey) await admin.storage.from('circle-photos').remove([photoKey])
    } finally {
      await db.end()
    }
  }
})

test('authentication, HttpOnly session, origin checks, rotation, logout and signup closure', async () => {
  const api = (input, extra = {}) => fetch(origin+'/api/session', {
    method: 'POST', headers: { Origin: origin, 'Content-Type':'application/json', ...extra },
    body: JSON.stringify(input),
  })
  const anonymous = createClient(url, key, options)
  assert.ok((await anonymous.auth.signUp({ email: 'fictional-closed@example.com', password })).error)
  assert.ok((await anonymous.from('people').select('*')).error)
  assert.ok((await snapshot(anonymous)).error)
  assert.equal((await api({ action: 'login' }, { Origin: 'https://example.com' })).status, 403)
  assert.equal((await api({ action: 'login', email: users.viewer.email, password: 'incorrect' })).status, 401)
  const response = await api({ action: 'login', email: users.viewer.email, password })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
  const access = await response.json()
  assert.equal(access.userId, users.viewer.id)
  assert.equal(Object.hasOwn(access, 'refreshToken'), false)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const refreshed = await api({ action:'refresh' }, { Cookie: cookie })
  assert.equal(refreshed.status, 200)
  const rotated = await refreshed.json()
  const signedOut = await api({ action: 'logout', accessToken: rotated.accessToken }, { Cookie: cookie })
  assert.equal(signedOut.status, 200)
  assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/)
  const revoked = createClient(url, key, { accessToken: async () => rotated.accessToken })
  assert.equal((await snapshot(revoked)).error?.code, 'PT403')
})

test('schema, approval, roles and RLS enforce restrictions in database and storage', async () => {
  const { editor, viewer, administrator, pending } = users
  const rls = await db.query(`select relname,relrowsecurity from pg_class
    where relname in ('people','person_notes','relationships','circle_audit','circle_members','circle_revision',
      'circle_groups','circle_group_members','relationship_archive')`)
  assert.equal(rls.rows.length, 9)
  assert.ok(rls.rows.every(row => row.relrowsecurity))
  assert.deepEqual((await pending.client.from('people').select('*')).data, [])
  assert.equal((await snapshot(pending.client)).error?.code, 'PT403')
  assert.equal((await save(viewer.client, { people: [{ id: personA, operation:'upsert' }] })).error?.code, 'PT403')
  assert.ok((await editor.client.from('people').insert({ id: personA })).error)
  assert.ok((await editor.client.rpc('circle_accounts')).error)
  assert.deepEqual((await viewer.client.from('circle_audit').select('*')).data, [])
  assert.equal((await editor.client.rpc('circle_manage_member', {
    target: pending.id, new_role: 'viewer', new_status: 'active',
  })).error?.code, 'PT403')
  const approval = await administrator.client.rpc('circle_manage_member', {
    target: pending.id, new_role: 'viewer', new_status: 'active',
  })
  assert.ifError(approval.error)
  assert.ifError((await snapshot(pending.client)).error)
  revision = (await snapshot(editor.client)).data.revision
  assert.ok((await viewer.client.storage.from('circle-photos').upload(photo(viewer.id), Buffer.from([255,216,255,217]),
    { contentType: 'image/jpeg' })).error)
  assert.ok((await editor.client.storage.from('circle-photos').upload(photo(viewer.id), Buffer.from([255,216,255,217]),
    { contentType: 'image/jpeg' })).error)
})

test('two simultaneous sessions synchronize adds, table/profile updates, notes, relationships and deletes', async () => {
  const { editor, viewer, administrator } = users
  const second = viewer.client
  const observed = new Set()
  const systemMessages = new Set()
  const channel = second.channel('phase1-test-'+randomUUID())
    .on('postgres_changes', { event:'UPDATE', schema:'public', table:'circle_revision' }, payload => {
      observed.add(String(payload.new.revision))
    })
    .on('system', {}, payload => systemMessages.add(payload.extension+': '+payload.status+' '+payload.message))
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Supabase Realtime channel did not join.')), 12000)
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer)
        resolve()
      } else if (status === 'CHANNEL_ERROR') {
        clearTimeout(timer)
        reject(new Error('Could not join Supabase Realtime.'))
      }
    })
  })
  try {
    // A channel can join before the project's logical replication slot starts on a cold stack.
    let ready = false
    for (let attempt = 0; attempt < 12 && !ready; attempt++) {
      const advanced = await db.query('update public.circle_revision set revision=revision+1 where singleton returning revision')
      revision = advanced.rows[0].revision
      ready = await waitForRevision(observed, revision, 1250)
    }
    assert.ok(ready, 'Supabase Realtime did not deliver a warm-up revision. '+[...systemMessages].join(' | '))

    async function seen(write) {
      const expected = String(BigInt(revision)+1n)
      await write()
      assert.ok(await waitForRevision(observed, expected, 10000),
        'Supabase Realtime did not deliver revision '+expected+'. '+[...systemMessages].join(' | '))
      const current = await snapshot(second)
      assert.ifError(current.error)
      assert.equal(current.data.revision, expected)
      return current.data
    }
    photoKey = photo(editor.id)
    photoBytes = Buffer.from([255, 216, 255, 217])
    const upload = await editor.client.storage.from('circle-photos').upload(photoKey, photoBytes, { contentType: 'image/jpeg' })
    assert.ifError(upload.error)
    assert.ok((await viewer.client.storage.from('circle-photos').download(photoKey)).error)
    const profile = { id: personA, operation:'upsert', english_name:'Fictional Primary', student_id:'000021',
      birthday_month:'2', birthday_day:'29', photo_key: photoKey }
    const people = { people: [profile, { id: personB, operation:'upsert', chinese_name:'示例' }] }
    const created = await seen(() => successfulSave(editor.client, people))
    assert.equal(created.people.length, 2)
    assert.equal(created.people.find(row => row.id === personA).student_id, '000021')
    assert.equal(created.people.find(row => row.id === personA).birth_year, null)
    // Storage may report an empty deletion instead of a permission error for RLS-hidden rows.
    const denied = await editor.client.storage.from('circle-photos').remove([photoKey])
    assert.ok(denied.error || denied.data?.length === 0)
    const picture = await viewer.client.storage.from('circle-photos').download(photoKey)
    assert.ifError(picture.error)
    assert.deepEqual(Buffer.from(await picture.data.arrayBuffer()), photoBytes)
    assert.ok((await createClient(url, key, options).storage.from('circle-photos').download(photoKey)).error)
    assert.ok((await fetch(url+'/storage/v1/object/public/circle-photos/'+photoKey)).status >= 400)

    const updated = await seen(() => successfulSave(administrator.client, {
      people: [{ ...profile, room: 'A-253', phone: '000-000-0000', nicknames: 'Alias A, Alias B, alias a' }],
      notes: [{ id: note, operation:'upsert', person_id: personA, note_text:'Fictional note' }],
      relationships: [{ id: link, operation:'upsert', person_a_id: personB, person_b_id: personA,
        relationship_type:'Friends', closeness:'5', description:'Fictional connection' }],
    }))
    assert.equal(updated.people.find(row => row.id === personA).room, 'A-253')
    assert.deepEqual(updated.people.find(row => row.id === personA).nicknames, ['Alias A','Alias B'])
    assert.equal(Object.hasOwn(updated.people.find(row => row.id === personA), 'phone'), false)
    assert.equal(updated.notes[0].author_id, administrator.id)
    assert.deepEqual([updated.relationships[0].person_a_id, updated.relationships[0].person_b_id], [personA, personB].sort())
    assert.equal((await snapshot(administrator.client)).data.people.find(row => row.id === personA).phone, '000-000-0000')
    assert.equal((await save(editor.client, { people: [{ ...profile, phone:'123' }] })).error?.code, 'PT403')
    assert.equal((await save(editor.client, { notes: [{ id: note, operation:'upsert', person_id: personA, note_text:'Overwrite' }] })).error?.code, 'PT403')
    assert.equal((await save(editor.client, { notes: [{ id: note, operation:'delete' }] })).error?.code, 'PT403')
    assert.equal((await snapshot(editor.client)).data.notes[0].note_text, 'Fictional note')
    assert.equal((await save(editor.client, { people: [{ id: personB, operation:'delete' }] })).error?.code, 'PT403')

    const changeLink = { id: link, operation:'upsert', person_a_id:personA, person_b_id:personB,
      relationship_type:'Conflict', closeness:'2' }
    const batch = { relationships:[changeLink] }
    assert.equal((await save(viewer.client, batch)).error?.code, 'PT403')
    assert.equal((await save(editor.client, {relationships:[{id:link, operation:'delete'}]})).error?.code, 'PT403')
    const oldRevision = revision
    const edited = await seen(() => successfulSave(editor.client, batch))
    assert.equal(edited.relationships[0].relationship_type, 'Conflict')
    assert.equal(edited.relationships[0].author_id, administrator.id)
    const groupA = randomUUID(), groupB = randomUUID()
    const group = (id, name, members) => ({ id, operation:'upsert', name, member_ids: members.join(',') })
    const createdGroups = await seen(() => successfulSave(editor.client, {
      groups: [group(groupA,'Fictional Chess',[personA,personB]), group(groupB,'Fictional Art',[personA])],
    }))
    assert.deepEqual(createdGroups.groups.map(row => row.name), ['Fictional Art','Fictional Chess'])
    assert.deepEqual(createdGroups.groups.map(row => row.member_ids.length), [1,2])
    assert.equal((await save(viewer.client, { groups: [group(groupA,'Denied',[])] })).error?.code, 'PT403')
    assert.equal((await save(editor.client, { groups: [group(groupA,'Stale',[])] }, oldRevision)).error?.code, 'PT409')
    assert.equal((await save(editor.client, { groups: [group(groupA,'Bad member',[randomUUID()])] })).error?.code, '23503')
    assert.equal((await save(editor.client, { relationships: [{ ...changeLink, id:randomUUID(), tags:'Music' }] })).error?.code, '23505')
    const groupChanges = await seen(() => successfulSave(administrator.client, {
      groups: [group(groupA,'Fictional Games',[personB]), {id:groupB,operation:'delete'}],
    }))
    assert.deepEqual(groupChanges.groups.map(row => [row.name, row.member_ids]), [['Fictional Games',[personB]]])
    const groupAudit = await db.query("select changed_fields from public.circle_audit where entity_type='circle_group_members' and entity_id=$1", [groupA])
    assert.ok(groupAudit.rows.some(row => row.changed_fields.includes('person_id')))
    await seen(() => successfulSave(editor.client, { groups:[{id:groupA,operation:'delete'}] }))

    assert.equal((await save(administrator.client, {relationships:[{...changeLink, closeness:'5'}]}, oldRevision)).error?.code, 'PT409')
    for (const invalid of [
      {id:randomUUID(),person_a_id:personB,person_b_id:personA},
      {person_b_id:personA}, {person_b_id:randomUUID()}, {closeness:'6'},
    ]) assert.ok((await save(editor.client, {relationships:[{...changeLink,...invalid}]})).error)
    assert.equal((await snapshot(viewer.client)).data.relationships[0].closeness, 2)

    const stale = revision
    const changes = { people: [{ ...profile, room:'A-254' }] }
    const sameMoment = await Promise.all([
      save(editor.client, changes, stale),
      save(administrator.client, { people: [{ ...profile, room:'A-255' }] }, stale),
    ])
    assert.equal(sameMoment.filter(result => result.error?.code === 'PT409').length, 1)
    revision = sameMoment.find(result => !result.error).data
    assert.equal(typeof revision, 'string')
    const rejected = await save(editor.client, { people: [{ ...profile, student_id:'000022' },
      { id: personB, operation:'upsert', student_id:'000022' }] })
    assert.equal(rejected.error?.code, '23505')
    assert.equal((await snapshot(editor.client)).data.revision, revision)

    const noRelationship = await seen(() => successfulSave(administrator.client, {
      relationships: [{ id: link, operation:'delete' }],
    }))
    assert.equal(noRelationship.relationships.length, 0)
    const gone = await seen(() => successfulSave(administrator.client, {
      people: [{ id: personB, operation:'delete' }],
    }))
    assert.equal(gone.people.length, 1)
    const audit = await administrator.client.from('circle_audit').select('*').eq('entity_id', personA)
    assert.ifError(audit.error)
    assert.ok(audit.data.some(event => event.actor_id === administrator.id && event.changed_fields.includes('room')))
    assert.ok(!JSON.stringify(audit.data).includes('000-000-0000'))
  } finally {
    await second.removeChannel(channel)
  }
})

test('Shanghai gate is enforced on direct requests, per real session and across date rollover', async () => {
  const phrase = 'fictional-daily-phrase-only'
  const editor = users.editor.client
  const viewer = users.viewer.client
  await db.query("insert into circle_private.gate_settings(phrase_hash) values (extensions.crypt($1,extensions.gen_salt('bf',4)))", [phrase])
  try {
    assert.equal((await snapshot(editor)).error?.code, 'PT403')
    assert.deepEqual((await editor.from('people').select('*')).data, [])
    assert.ok((await editor.storage.from('circle-photos').download(photoKey)).error)
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai' }).format().replaceAll('-','')
    for (let count = 0; count < 5; count++) {
      assert.equal((await viewer.rpc('circle_unlock', { password: 'wrong-fictional-phrase-'+day })).data, false)
    }
    assert.equal((await viewer.rpc('circle_unlock', { password: phrase+'-'+day })).data, false)
    assert.equal((await editor.rpc('circle_unlock', { password: phrase+'-'+day })).data, true)
    assert.ifError((await snapshot(editor)).error)
    assert.equal((await snapshot(viewer)).error?.code, 'PT403')
    await db.query('update circle_private.gate_sessions set access_day=access_day-1 where access_day is not null')
    assert.equal((await snapshot(editor)).error?.code, 'PT403')
  } finally {
    await db.query('delete from circle_private.gate_settings where singleton')
  }
})

test('username login authorizes two Supabase identities and enforces the Shanghai session boundary', async () => {
  const { editor, viewer, administrator } = users
  const fixturePassword = 'Fictional-Username-Test-Only'
  const server = createServer(session).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const usernameOrigin = 'http://127.0.0.1:' + server.address().port
  const previousOrigin = process.env.CIRCLE_ORIGIN
  const previousMode = process.env.VITE_CIRCLE_DAILY_LOGIN
  process.env.CIRCLE_ORIGIN = usernameOrigin
  delete process.env.VITE_CIRCLE_DAILY_LOGIN

  const api = (input, cookie) => fetch(usernameOrigin + '/api/session', {
    method: 'POST', headers: { Origin: usernameOrigin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(input),
  })
  const login = (username, password) => api({ action:'login', username, password })
  const getCookie = response => response.headers.get('set-cookie').split(';')[0]
  const asMember = token => createClient(url, key, { accessToken: async () => token })

  try {
    await db.query("insert into circle_private.daily_login_accounts(username,user_id) values ('fictional-editor',$1)", [editor.id])
    await db.query('update circle_private.daily_login_settings set enabled=true')
    assert.equal((await login('fictional-editor', fixturePassword)).status, 503)
    await db.query("insert into circle_private.daily_login_accounts(username,user_id) values ('fictional-viewer',$1)", [viewer.id])

    const time = await db.query(`select
      circle_private.daily_login_day('2026-12-31T15:59:59Z')::text as before,
      circle_private.daily_login_day('2026-12-31T16:00:00Z')::text as after`)
    assert.deepEqual(time.rows[0], { before: '2026-12-31', after: '2027-01-01' })
    assert.equal((await login('fictional-editor', fixturePassword)).status, 401)
    assert.ok((await editor.client.rpc('circle_check_daily_login', { login_name:'fictional-editor', password:fixturePassword })).error)
    await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
      returns boolean language sql stable set search_path = '' as $$
        select password = 'Fictional-Username-Test-Only' and shanghai_day = (now() at time zone 'Asia/Shanghai')::date
      $$`)
    const unknown = await login('unknown-user', fixturePassword)
    assert.equal(unknown.status, 401)
    assert.equal(unknown.headers.get('set-cookie'), null)
    assert.equal((await snapshot(editor.client)).error?.code, 'PT403')
    assert.equal((await snapshot(administrator.client)).error?.code, 'PT403')

    for (let i = 0; i < 4; i++) {
      const rejected = await login('fictional-editor','Wrong fictional password')
      assert.equal(rejected.status, 401)
      assert.equal(rejected.headers.get('set-cookie'), null)
    }
    const limited = await login('fictional-editor', fixturePassword)
    assert.equal(limited.status, 401)
    assert.deepEqual(await limited.json(), await unknown.json())

    const signedInViewer = await login('fictional-viewer', fixturePassword)
    assert.equal(signedInViewer.status, 200)
    const view = await signedInViewer.json()
    assert.equal(view.userId, viewer.id)
    const gatedViewer = asMember(view.accessToken)
    assert.ifError((await snapshot(gatedViewer)).error)
    assert.equal((await save(gatedViewer, {})).error?.code, 'PT403')

    await db.query("update circle_private.daily_login_attempts set opened_at = now() - interval '16 minutes'")
    const signedIn = await login('Fictional-Editor', fixturePassword)
    assert.equal(signedIn.status, 200)
    assert.match(signedIn.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
    const editorSession = await signedIn.json()
    assert.equal(editorSession.userId, editor.id)
    assert.equal(Object.hasOwn(editorSession, 'refreshToken'), false)
    const gatedEditor = asMember(editorSession.accessToken)
    assert.ifError((await snapshot(gatedEditor)).error)
    assert.deepEqual((await gatedEditor.rpc('circle_access')).data, { role:'editor', unlocked:true })
    assert.equal((await gatedEditor.rpc('circle_accounts')).error?.code, 'PT403')
    const expected = await db.query(`select extract(epoch from
      (((now() at time zone 'Asia/Shanghai')::date + 1)::timestamp at time zone 'Asia/Shanghai'))::bigint as expires`)
    assert.equal(editorSession.dailyExpiresAt, Number(expected.rows[0].expires))
    const rotated = await api({ action:'refresh' }, getCookie(signedIn))
    assert.equal(rotated.status, 200)
    const refreshed = await rotated.json()
    assert.equal(refreshed.dailyExpiresAt, editorSession.dailyExpiresAt)
    const recreated = await admin.rpc('circle_grant_daily_session', {
      target_user: editor.id,
      target_session: JSON.parse(Buffer.from(editorSession.accessToken.split('.')[1], 'base64url')).session_id,
      access_day: '2000-01-01',
    })
    assert.ifError(recreated.error)
    assert.equal(recreated.data, false)

    await db.query("update circle_private.daily_login_sessions set expires_at = now() - interval '1 second' where user_id=$1", [editor.id])
    assert.deepEqual((await gatedEditor.from('people').select('id')).data, [])
    assert.equal((await snapshot(gatedEditor)).error?.code, 'PT403')
    const expired = await api({ action:'refresh' }, getCookie(rotated))
    assert.equal(expired.status, 401)
    assert.match(expired.headers.get('set-cookie'), /Max-Age=0/)
    assert.ifError((await snapshot(gatedViewer)).error)
  } finally {
    await new Promise(resolve => server.close(resolve))
    process.env.CIRCLE_ORIGIN = previousOrigin
    if (previousMode === undefined) delete process.env.VITE_CIRCLE_DAILY_LOGIN
    else process.env.VITE_CIRCLE_DAILY_LOGIN = previousMode
    await db.query('update circle_private.daily_login_settings set enabled=false')
    await db.query('delete from circle_private.daily_login_accounts where user_id in ($1,$2)', [editor.id, viewer.id])
    await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
      returns boolean language sql stable set search_path = '' as $$ select false $$`)
  }
})

test('encrypted backup creates, verifies, publishes with retention and restores database, Auth and photo', async () => {
  const working = resolve(process.env.CIRCLE_BACKUP_WORK_DIR ?? 'backups')
  const folder = await mkdtemp(join(working, 'round-trip-'))
  const { destination, digest } = await makeBackup(folder)
  assert.equal((await readFile(destination+'.sha256', 'utf8')).trim(), digest)
  const verified = await restoreBackup(destination, true)
  assert.equal(verified.revision, revision)
  assert.equal(verified.photographs, 1)
  const config = join(folder, 'rclone.conf')
  const offsite = join(folder, 'offsite', 'circle')
  await mkdir(offsite, { recursive: true })
  const expired = join(offsite, 'circle-2020-01-01T00-00-00Z-00000000.tar.age')
  await writeFile(expired, 'expired fixture')
  await writeFile(expired+'.sha256', 'expired fixture checksum')
  const old = new Date('2020-01-01T00:00:00Z')
  await utimes(expired, old, old)
  await utimes(expired+'.sha256', old, old)
  await writeFile(config, '[circle-test]\ntype = alias\nremote = '+folder+'/offsite\n')
  process.env.RCLONE_CONFIG = config
  process.env.CIRCLE_BACKUP_REMOTE = 'circle-test:circle'
  const uploaded = await publishBackup()
  assert.match(uploaded, /^circle-.*\.tar\.age$/)
  assert.ok((await readFile(join(offsite, uploaded))).length > 0)
  await assert.rejects(() => readFile(expired), { code: 'ENOENT' })
  await assert.rejects(() => readFile(expired+'.sha256'), { code: 'ENOENT' })
  await writeFile(destination+'.sha256', '0'.repeat(64)+'\n')
  await assert.rejects(() => restoreBackup(destination, true), /checksum/)
  await writeFile(destination+'.sha256', digest+'\n')
  const recovered = await restoreBackup(destination)
  assert.deepEqual(recovered, verified)

  const restoredUrl = required('CIRCLE_SUPABASE_RESTORE_URL')
  const restoredKey = required('CIRCLE_SUPABASE_RESTORE_PUBLISHABLE_KEY')
  const replica = createClient(restoredUrl, restoredKey, options)
  assert.ifError((await replica.auth.signInWithPassword({ email: users.editor.email, password })).error)
  const original = await snapshot(users.editor.client)
  const restored = await snapshot(replica)
  assert.ifError(restored.error)
  assert.deepEqual(restored.data, original.data)
  const download = await replica.storage.from('circle-photos').download(photoKey)
  assert.ifError(download.error)
  assert.deepEqual(Buffer.from(await download.data.arrayBuffer()), photoBytes)
})

test('legacy database migration is transactional, idempotent, preserves originals and supports guarded rollback', async () => {
  // The backup test exercises the populated directory first. Only this disposable fixture is cleared.
  await db.query('delete from public.people where id in ($1,$2)', [personA, personB])
  const fixture = plan(readSources())
  const applied = await importPlan(db, fixture)
  assert.deepEqual((await importPlan(db, fixture)), { batchId: applied.batchId, alreadyImported: true })
  const { rows } = await db.query(`select source_id, entity_id, original
    from circle_private.legacy_sources where batch_id=$1 and entity_type='person'`, [applied.batchId])
  assert.equal(rows.length, 12)
  for (const record of rows) {
    const expected = fixture.people.find(person => person.id === record.entity_id)
    assert.equal(record.source_id, expected.raw.id)
    assert.deepEqual(record.original, expected.raw)
  }
  const current = (await snapshot(users.editor.client)).data
  assert.equal(current.relationships.length, 11)
  const originals = await db.query(`select original from circle_private.legacy_sources
    where batch_id=$1 and entity_type='relationship'`, [applied.batchId])
  assert.equal(originals.rowCount, 15)
  assert.equal(originals.rows.filter(row => row.original.type === 'Roommates').length, 4)
  assert.equal(current.notes.length, 1)
  await rollbackImport(db, applied.batchId)
  assert.equal((await snapshot(users.editor.client)).data.people.length, 0)
  await assert.rejects(() => rollbackImport(db, applied.batchId), /batch is missing/)
})
