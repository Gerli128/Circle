import {profileDisposition} from '../../web/src/sheet.mjs'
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
for (const address of [url, origin, required('CIRCLE_SUPABASE_RESTORE_URL'),
  required('CIRCLE_DATABASE_URL'), required('CIRCLE_RESTORE_DATABASE_URL')]) {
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
const administratorPassword = 'Fictional-Administrator-Only27!'
let db, revision, photoKey, photoBytes
const photo = id => `${id}/${randomUUID()}.jpg`
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const snapshot = client => client.rpc('circle_snapshot')
const save = (client, changes, expected = revision) =>
  client.rpc('circle_apply', { expected_revision: expected, changes })

async function provision(role) {
  const email = `fictional-${role}-${randomUUID()}@example.com`
  const personalPassword = role === 'administrator' ? administratorPassword : password
  const { data, error } = await admin.auth.admin.createUser({ email, password: personalPassword, email_confirm: true })
  assert.ifError(error)
  if (role !== 'pending') {
    const result = await admin.from('circle_members').insert({ user_id: data.user.id, role: role === 'other' ? 'editor' : role })
    assert.ifError(result.error)
  }
  const client = createClient(url, key, options)
  const login = await client.auth.signInWithPassword({ email, password: personalPassword })
  assert.ifError(login.error)
  return { client, email, personalPassword, id: data.user.id, token: login.data.session.access_token }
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
  const initial = await db.query(`select exists (select 1 from public.people)
    or exists (select 1 from circle_private.daily_login_accounts)
    or exists (select 1 from circle_private.daily_login_settings where enabled) as configured`)
  assert.equal(initial.rows[0].configured, false, 'Start integration tests with a fresh disposable Circle database.')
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

test('idle authorization survives rotation, isolates devices and rejects stale reports', async () => {
  const api = (input, cookie = '') => fetch(origin+'/api/session', {
    method: 'POST', headers: { Origin: origin, 'Content-Type':'application/json', Cookie: cookie },
    body: JSON.stringify(input),
  })
  const login = await api({ action:'login', email:users.editor.email, password })
  const { accessToken, idle } = await login.json()
  const device = createClient(url, key, { accessToken: async () => accessToken })
  const activity = previous => device.rpc('circle_idle', { previous })
  const next = await activity(idle.version)
  assert.ifError(next.error)
  assert.notEqual(next.data.version, idle.version)
  assert.equal((await activity(next.data.version)).data.version, next.data.version)
  await pause(1050)
  assert.equal((await activity(idle.version)).data.version, next.data.version)
  const refresh = await api({action:'refresh'}, login.headers.get('set-cookie').split(';')[0])
  assert.equal((await refresh.json()).idle.version, next.data.version)
  const aged = await db.query(`update circle_private.session_activity
    set last_input=clock_timestamp()-interval '300 seconds' where session_id=$1
    returning last_input::text`, [idle.id])
  assert.equal((await activity(aged.rows[0].last_input)).data, null)
  assert.equal((await device.rpc('circle_session_current')).data, false)
  assert.equal((await snapshot(device)).error.code, 'PT403')
  assert.ok((await save(device, {})).error)
  assert.equal((await save(device,{relationships:[{id:link,operation:'delete'}]})).error.code,'PT403')
  assert.deepEqual((await device.from('relationships').select('*')).data, [])
  for (const restore of [true,false])
    assert.equal((await save(device,profileDisposition([personA],restore))).error.code,'PT403')
  assert.deepEqual((await device.from('circle_revision').select('*')).data, [])
  assert.equal((await api({action:'refresh'}, refresh.headers.get('set-cookie').split(';')[0])).status,401)
  assert.ifError((await snapshot(users.editor.client)).error)
  assert.ifError((await snapshot(users.administrator.client)).error)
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
    const unattended = createClient(url, key, options)
    assert.ifError((await unattended.auth.signInWithPassword({ email: viewer.email, password })).error)
    const { data: grant } = await unattended.rpc('circle_idle')
    assert.ifError((await unattended.storage.from('circle-photos').download(photoKey)).error)
    await db.query(`insert into circle_private.session_activity values
      ($1,now()-interval '301 seconds',now()-interval '301 seconds')`, [grant.id])
    assert.ok((await unattended.storage.from('circle-photos').download(photoKey)).error)
    assert.ifError((await viewer.client.storage.from('circle-photos').download(photoKey)).error)
    assert.ok((await createClient(url, key, options).storage.from('circle-photos').download(photoKey)).error)
    assert.ok((await fetch(url+'/storage/v1/object/public/circle-photos/'+photoKey)).status >= 400)

    const updated = await seen(() => successfulSave(administrator.client, {
      people: [{ ...profile, room: 'A-253', phone: '000-000-0000', nicknames: 'Alias A, Alias B, alias a' }],
      notes: [{ id: note, operation:'upsert', person_id: personA, note_text:'Fictional note' }],
      relationships: [{ id: link, operation:'upsert', person_a_id: personB, person_b_id: personA,
        classifications:'Friend, Roommate', description:'Fictional connection' }],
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
      classifications:'Conflict', description:'Updated context' }
    const batch = { relationships:[changeLink] }
    assert.equal((await save(viewer.client, batch)).error?.code, 'PT403')
    assert.equal((await save(editor.client, {relationships:[{id:link, operation:'delete'}]})).error?.code, 'PT403')
    const oldRevision = revision
    const edited = await seen(() => successfulSave(editor.client, batch))
    assert.deepEqual(updated.relationships[0].classifications, ['Friend','Roommate'])
    assert.deepEqual(edited.relationships[0].classifications, ['Conflict'])
    assert.equal(edited.relationships[0].author_id, administrator.id)
    const groupA = randomUUID(), groupB = randomUUID()
    const group = (id, name, members) => ({ id, operation:'upsert', name, member_ids: members.join(',') })
    const createdGroups = await seen(() => successfulSave(editor.client, {
      groups: [group(groupA,'Fictional Chess',[personA,personB]), group(groupB,'Fictional Art',[personA])],
    }))
    assert.deepEqual(createdGroups.groups.map(row => row.name), ['Fictional Art','Fictional Chess'])
    assert.deepEqual(createdGroups.groups.map(row => row.member_ids.length), [1,2])
    const field = {id:randomUUID(),operation:'upsert',name:'Credits',kind:'number'}
    for (const client of [viewer.client,editor.client])
      assert.equal((await save(client,{fields:[field]})).error?.code,'PT403')
    for (const name of ['  ','Phone','Student ID','x'.repeat(49)])
      assert.ok((await save(administrator.client,{fields:[{...field,name}]})).error)
    await seen(() => successfulSave(administrator.client,{fields:[field]}))
    const custom = {[field.id]:'12.5'}
    for (const bad of [{phone:'123'},{[field.id]:'oops'}])
      assert.equal((await save(editor.client,{people:[{...profile,custom:bad}]})).error?.code,'PT400')
    await seen(() => successfulSave(editor.client,{people:[{...profile,custom}]}))
    const renamed = await seen(() => successfulSave(administrator.client,{fields:[{...field,name:'Points'}]}))
    assert.equal(renamed.fields[0].name,'Points')
    assert.deepEqual(renamed.people.find(p=>p.id===personA).custom,custom)
    const deletion = profileDisposition([personA])
    assert.equal((await save(viewer.client,deletion)).error.code,'PT403')
    assert.equal((await save(administrator.client,deletion,String(Number(revision)-1))).error.code,'PT409')
    const archived = await seen(() => successfulSave(administrator.client,deletion))
    assert.deepEqual(archived.people.map(p=>p.id),[personB])
    assert.deepEqual(archived.notes,[])
    assert.deepEqual(archived.relationships,[])
    assert.deepEqual(archived.trash,[])
    assert.equal((await snapshot(administrator.client)).data.trash[0].id,personA)
    for (const [table,key,value] of [['people','id',personA],['person_notes','id',note],
      ['relationships','id',link],['circle_group_members','person_id',personA]])
      assert.deepEqual((await editor.client.from(table).select('*').eq(key,value)).data,[])
    assert.ok((await viewer.client.storage.from('circle-photos').download(photoKey)).error)
    for (const forbidden of [{people:[profile]},{people:[{id:personA,operation:'restore'}]},
      {groups:[{id:groupA,operation:'delete'}]},{relationships:[changeLink]}])
      assert.equal((await save(editor.client,forbidden)).error?.code,'PT403')
    await seen(()=>successfulSave(editor.client,{groups:[group(groupA,'Chess',[personB])]}))
    const restored = await seen(()=>successfulSave(administrator.client,profileDisposition([personA],true)))
    assert.equal(restored.notes[0].id,note)
    assert.equal(restored.relationships[0].id,link)
    assert.deepEqual(restored.groups.find(g=>g.id===groupA).member_ids,[personA,personB].sort())
    assert.deepEqual(restored.people.find(p=>p.id===personA).custom,custom)
    assert.equal((await snapshot(administrator.client)).data.people.find(p=>p.id===personA).phone,'000-000-0000')
    assert.ifError((await viewer.client.storage.from('circle-photos').download(photoKey)).error)
    const removed = await seen(()=>successfulSave(administrator.client,{fields:[{id:field.id,operation:'delete'}]}))
    assert.deepEqual(removed.people.find(p=>p.id===personA).custom,{})
    await seen(()=>successfulSave(administrator.client,{fields:[{...field,id:randomUUID()}]}))
    assert.equal((await save(viewer.client, { groups: [group(groupA,'Denied',[])] })).error?.code, 'PT403')
    assert.equal((await save(editor.client, { groups: [group(groupA,'Stale',[])] }, oldRevision)).error?.code, 'PT409')
    assert.equal((await save(editor.client, { groups: [group(groupA,'Bad member',[randomUUID()])] })).error?.code, '23503')
    assert.equal((await save(editor.client, { relationships: [{ ...changeLink, id:randomUUID(), classifications:'Family' }] })).error?.code, '23505')
    const groupChanges = await seen(() => successfulSave(administrator.client, {
      groups: [group(groupA,'Fictional Games',[personB]), {id:groupB,operation:'delete'}],
    }))
    assert.deepEqual(groupChanges.groups.map(row => [row.name, row.member_ids]), [['Fictional Games',[personB]]])
    const groupAudit = await db.query("select changed_fields from public.circle_audit where entity_type='circle_group_members' and entity_id=$1", [groupA])
    assert.ok(groupAudit.rows.some(row => row.changed_fields.includes('person_id')))
    await seen(() => successfulSave(editor.client, { groups:[{id:groupA,operation:'delete'}] }))

    assert.equal((await save(administrator.client, {relationships:[{...changeLink, classifications:'Friend'}]}, oldRevision)).error?.code, 'PT409')
    for (const invalid of [
      {id:randomUUID(),person_a_id:personB,person_b_id:personA},
      {person_b_id:personA}, {person_b_id:randomUUID()}, {closeness:'6'}, {classifications:'Friend, Friend'}, {classifications:'Chess'}, {classifications:''},
    ]) assert.ok((await save(editor.client, {relationships:[{...changeLink,...invalid}]})).error)
    assert.equal((await snapshot(viewer.client)).data.relationships[0].description, 'Updated context')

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

    const baseRevision = revision
    const racing = await Promise.all([editor, administrator].map(({client},index) =>
      save(client,{relationships:[{...changeLink, classifications:index ? 'Family' : 'Ex-partner, Conflict'}]},baseRevision)))
    assert.equal(racing.filter(result => result.error?.code === 'PT409').length,1)
    revision = racing.find(result => !result.error).data
    assert.deepEqual((await snapshot(viewer.client)).data.relationships[0].classifications,
      racing[0].error ? ['Family'] : ['Ex-partner','Conflict'])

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

test('username login scales with the private roster and enforces the Shanghai session boundary', async () => {
  const { editor, viewer, administrator, other } = users
  const editorName = 'fictional-editor'
  const viewerName = 'fictional-viewer'
  const administratorName = 'fictional-administrator'
  const fixturePassword = 'R0st3r!7'
  const server = createServer(session).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const usernameOrigin = 'http://127.0.0.1:' + server.address().port
  const previousOrigin = process.env.CIRCLE_ORIGIN
  const previousMode = process.env.VITE_CIRCLE_DAILY_LOGIN
  process.env.CIRCLE_ORIGIN = usernameOrigin
  process.env.VITE_CIRCLE_DAILY_LOGIN = 'true'

  const api = (input, cookie) => fetch(usernameOrigin + '/api/session', {
    method: 'POST', headers: { Origin: usernameOrigin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(input),
  })
  const login = (username, dailyPassword = fixturePassword, personalPassword = password) =>
    api({ action:'login', username, dailyPassword, password: personalPassword })
  const getCookie = response => response.headers.get('set-cookie').split(';')[0]
  const asMember = token => createClient(url, key, { accessToken: async () => token })
  const manage = (client, user, username) =>
    client.rpc('circle_manage_daily_login_account', { target_user: user.id, new_username: username })
  const check = username => admin.rpc('circle_check_daily_login', { login_name: username, password: fixturePassword })
  const sessionId = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).session_id
  const grant = (account, token, checkedAt, name) => admin.rpc('circle_grant_daily_session', {
    target_user: account.id, target_session: sessionId(token), login_name: name, checked_at: checkedAt,
  })
  async function personalSession(account) {
    const auth = createClient(url, key, options).auth
    const result = await auth.signInWithPassword({ email: account.email, password: account.personalPassword })
    assert.ifError(result.error)
    return result.data.session.access_token
  }
  async function waitForBlocked(backend) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await db.query('select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) as blocked', [backend])
      if (rows[0].blocked) return
      await pause(25)
    }
    assert.fail('Expected the competing transaction to wait for the authorization lock.')
  }
  async function signIn(name, account) {
    const response = await login(name, fixturePassword, account.personalPassword)
    assert.equal(response.status, 200, name)
    assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/)
    const data = await response.json()
    assert.equal(data.userId, account.id)
    assert.equal(Object.hasOwn(data, 'refreshToken'), false)
    const client = asMember(data.accessToken)
    assert.ifError((await snapshot(client)).error)
    const stored = await db.query('select user_id from auth.sessions where id=$1', [sessionId(data.accessToken)])
    assert.deepEqual(stored.rows, [{ user_id: account.id }])
    return { ...data, client, cookie: getCookie(response) }
  }

  try {
    const time = await db.query(`select
      circle_private.daily_login_day('2026-12-31T15:59:59Z')::text as before,
      circle_private.daily_login_day('2026-12-31T16:00:00Z')::text as after`)
    assert.deepEqual(time.rows[0], { before: '2026-12-31', after: '2027-01-01' })

    assert.equal((await login(editorName)).status, 503)
    await db.query('update circle_private.daily_login_settings set enabled=true')
    assert.equal((await login(editorName)).status, 401)
    await db.query('insert into circle_private.daily_login_accounts(username,user_id) values ($1,$2)', [editorName, editor.id])
    assert.equal((await login(editorName)).status, 401, 'The default verifier fails closed.')
    // Exercise the private verifier contract with a fictional password and an independent Shanghai date check.
    await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
      returns boolean language sql stable set search_path = '' as $$
        select password = 'R0st3r!7' and shanghai_day = (now() at time zone 'Asia/Shanghai')::date
      $$`)
    const unknown = await login('unmapped-user')
    assert.equal(unknown.status, 401)
    assert.equal(unknown.headers.get('set-cookie'), null)
    const rejection = await unknown.json()
    assert.equal((await snapshot(editor.client)).error?.code, 'PT403')
    assert.equal((await snapshot(administrator.client)).error?.code, 'PT403')
    assert.equal((await manage(administrator.client, other, 'fictional-other')).error?.code, 'PT403')

    const anonymous = createClient(url, key, options)
    assert.ok((await manage(anonymous, other, 'fictional-other')).error)
    const privileges = await db.query(`select
      has_table_privilege('authenticated', 'circle_private.daily_login_accounts', 'INSERT,UPDATE,DELETE') as roster_write,
      has_function_privilege('authenticated', 'circle_private.verify_daily_password(text,date)', 'EXECUTE') as verifier_access`)
    assert.deepEqual(privileges.rows, [{ roster_write: false, verifier_access: false }])
    assert.ok((await editor.client.rpc('circle_check_daily_login', { login_name:editorName, password:fixturePassword })).error)

    const gatedEditor = await signIn('Fictional-Editor', editor)
    assert.deepEqual((await gatedEditor.client.rpc('circle_access')).data, { role:'editor', unlocked:true })
    assert.equal((await gatedEditor.client.rpc('circle_accounts')).error?.code, 'PT403')
    assert.equal((await manage(gatedEditor.client, editor, null)).error?.code, 'PT403')
    assert.ok((await gatedEditor.client.rpc('circle_grant_daily_session', {
      target_user: editor.id, target_session: sessionId(gatedEditor.accessToken),
      login_name: editorName, checked_at: '2026-12-31T16:00:00Z',
    })).error)

    // Bootstrap a viewer and administrator as a database operator, as in initial deployment.
    await db.query('insert into circle_private.daily_login_accounts(username,user_id) values ($1,$2)', [viewerName, viewer.id])
    await signIn(editorName, editor)
    const gatedViewer = await signIn(viewerName, viewer)
    assert.equal((await save(gatedViewer.client, {})).error?.code, 'PT403')
    await db.query('insert into circle_private.daily_login_accounts(username,user_id) values ($1,$2)', [administratorName, administrator.id])
    await signIn(editorName, editor)
    await signIn(viewerName, viewer)
    const sharedOnly = await api({ action:'login', username: administratorName, dailyPassword: fixturePassword })
    assert.equal(sharedOnly.status, 400)
    assert.equal(sharedOnly.headers.get('set-cookie'), null)
    const wrongIdentity = await login(administratorName, fixturePassword, editor.personalPassword)
    assert.equal(wrongIdentity.status, 401)
    assert.equal(wrongIdentity.headers.get('set-cookie'), null)
    assert.deepEqual(await wrongIdentity.json(), rejection)
    const gatedAdmin = await signIn(administratorName, administrator)

    assert.equal((await manage(gatedAdmin.client, other, editorName)).error?.code, '23505')
    assert.equal((await manage(gatedAdmin.client, other, 'Invalid!')).error?.code, 'PT400')
    await assert.rejects(db.query('insert into circle_private.daily_login_accounts(username,user_id) values ($1,$2)',
      ['second-editor-name', editor.id]), { code: '23505' })
    await assert.rejects(db.query('insert into circle_private.daily_login_accounts(username,user_id) values ($1,$2)',
      ['missing-user', randomUUID()]), { code: '23503' })

    const count = async () => Number((await db.query('select count(*) from circle_private.daily_login_accounts')).rows[0].count)
    assert.equal(await count(), 3)
    for (let number = 4; number <= 100; number++) {
      const name = 'fictional-roster-' + number
      const personalPassword = number === 10 || number === 100 ? `Fictional-Roster-${number}-Password!` : undefined
      const created = await admin.auth.admin.createUser({ email: name + '@example.com', email_confirm: true, password: personalPassword })
      assert.ifError(created.error)
      const account = { ...created.data.user, personalPassword }
      assert.ifError((await admin.from('circle_members').insert({ user_id: account.id, role: 'viewer' })).error)
      assert.ifError((await manage(gatedAdmin.client, account, name)).error)
      if (number === 10 || number === 100) {
        assert.equal(await count(), number)
        await signIn(name, account)
        await signIn(editorName, editor)
        await signIn(viewerName, viewer)
      }
    }

    const viewerCheck = await check(viewerName)
    assert.ifError(viewerCheck.error)
    const checkedAt = viewerCheck.data.checked_at
    const changeViewerStatus = status => gatedAdmin.client.rpc('circle_manage_member', {
      target: viewer.id, new_role: 'viewer', new_status: status,
    })
    assert.ifError((await changeViewerStatus('disabled')).error)
    assert.equal((await snapshot(gatedViewer.client)).error?.code, 'PT403')
    assert.equal((await manage(gatedAdmin.client, viewer, 'disabled-viewer')).error?.code, 'PT400')
    assert.equal((await login(viewerName)).status, 401)
    assert.equal((await grant(viewer, viewer.token, checkedAt, viewerName)).data, false)
    assert.ifError((await changeViewerStatus('active')).error)
    assert.equal((await snapshot(gatedViewer.client)).error?.code, 'PT403')
    revision = (await snapshot(gatedAdmin.client)).data.revision
    const activeViewer = await signIn(viewerName, viewer)

    await db.query('update auth.users set email_confirmed_at=null where id=$1', [viewer.id])
    assert.equal((await manage(gatedAdmin.client, viewer, 'unconfirmed-viewer')).error?.code, 'PT400')
    assert.equal((await login(viewerName)).status, 401)
    assert.equal((await grant(viewer, viewer.token, checkedAt, viewerName)).data, false)
    await db.query('update auth.users set email_confirmed_at=now() where id=$1', [viewer.id])

    const renamedViewer = 'fictional-renamed-viewer'
    for (let i = 0; i < 5; i++) assert.equal((await login(viewerName, 'Wrong fictional daily password')).status, 401)
    assert.ifError((await manage(gatedAdmin.client, viewer, renamedViewer)).error)
    assert.deepEqual((await check(renamedViewer)).data, { limited: true })
    await db.query("update circle_private.daily_login_attempts set opened_at = now() - interval '15 minutes' where user_id=$1", [viewer.id])
    assert.equal((await login(viewerName)).status, 401)
    assert.equal((await grant(viewer, viewer.token, checkedAt, viewerName)).data, false)
    assert.ifError((await snapshot(activeViewer.client)).error)
    const beforeRemoval = await signIn(renamedViewer, viewer)
    const racingCheck = await check(renamedViewer)
    assert.ifError(racingCheck.error)
    const racingToken = await personalSession(viewer)
    const revocation = await connect()
    let competingGrant
    try {
      await revocation.query('begin')
      const { rows: [holder] } = await revocation.query('select pg_backend_pid() as pid')
      await revocation.query('delete from circle_private.daily_login_accounts where user_id=$1', [viewer.id])
      competingGrant = Promise.resolve(grant(viewer, racingToken, racingCheck.data.checked_at, renamedViewer))
      await waitForBlocked(holder.pid)
      await revocation.query('commit')
    } finally {
      await revocation.end()
    }
    const deniedGrant = await competingGrant
    assert.ifError(deniedGrant.error)
    assert.equal(deniedGrant.data, false)
    assert.equal((await snapshot(asMember(racingToken))).error?.code, 'PT403')
    assert.equal(await count(), 99)
    assert.equal((await login(renamedViewer)).status, 401)
    assert.equal((await grant(viewer, viewer.token, checkedAt, renamedViewer)).data, false)
    assert.equal((await snapshot(beforeRemoval.client)).error?.code, 'PT403')
    assert.deepEqual((await activeViewer.client.from('people').select('id')).data, [])
    const removed = await api({ action:'refresh' }, activeViewer.cookie)
    assert.equal(removed.status, 401)
    assert.match(removed.headers.get('set-cookie'), /Max-Age=0/)
    assert.ifError((await manage(gatedAdmin.client, viewer, renamedViewer)).error)
    assert.equal((await snapshot(beforeRemoval.client)).error?.code, 'PT403')
    const afterReAddToken = await personalSession(viewer)
    assert.equal((await grant(viewer, afterReAddToken, racingCheck.data.checked_at, renamedViewer)).data, false)
    await signIn(renamedViewer, viewer)

    for (let i = 0; i < 5; i++) {
      const wrong = await login(editorName, 'Wrong fictional password')
      assert.equal(wrong.status, 401)
      assert.equal(wrong.headers.get('set-cookie'), null)
      assert.deepEqual(await wrong.json(), rejection)
    }
    const limited = await login(editorName)
    assert.equal(limited.status, 401)
    assert.deepEqual(await limited.json(), rejection)
    assert.deepEqual((await check(editorName)).data, { limited: true })
    await signIn(renamedViewer, viewer)
    await db.query("update circle_private.daily_login_attempts set opened_at = now() - interval '15 minutes' where user_id=$1", [editor.id])

    const signedIn = await signIn(editorName, editor)
    const expected = await db.query(`select extract(epoch from
      (((now() at time zone 'Asia/Shanghai')::date + 1)::timestamp at time zone 'Asia/Shanghai'))::bigint as expires`)
    assert.equal(signedIn.dailyExpiresAt, Number(expected.rows[0].expires))
    const rotated = await api({ action:'refresh' }, signedIn.cookie)
    assert.equal(rotated.status, 200)
    assert.equal((await rotated.json()).dailyExpiresAt, signedIn.dailyExpiresAt)
    const staleGrant = await grant(editor, signedIn.accessToken, '2000-01-01', editorName)
    assert.ifError(staleGrant.error)
    assert.equal(staleGrant.data, false)

    await db.query("update circle_private.daily_login_sessions set expires_at = now() - interval '1 second' where user_id=$1", [editor.id])
    assert.deepEqual((await signedIn.client.from('people').select('id')).data, [])
    assert.equal((await snapshot(signedIn.client)).error?.code, 'PT403')
    const expired = await api({ action:'refresh' }, getCookie(rotated))
    assert.equal(expired.status, 401)
    assert.match(expired.headers.get('set-cookie'), /Max-Age=0/)
    assert.ifError((await snapshot(gatedAdmin.client)).error)

    // Leave this removed user's Auth session unrefreshed until after switching back to legacy mode.
    const beforeRollback = await signIn(renamedViewer, viewer)
    assert.ifError((await manage(gatedAdmin.client, viewer, null)).error)
    const finalCheck = await check(administratorName)
    assert.ifError(finalCheck.error)
    const finalToken = await personalSession(administrator)
    const issuance = await connect()
    const rollback = await connect()
    let changeMode
    try {
      await issuance.query('begin')
      const { rows: [holder] } = await issuance.query('select pg_backend_pid() as pid')
      const { rows: [issued] } = await issuance.query(
        'select public.circle_grant_daily_session($1,$2,$3,$4) as granted',
        [administrator.id, sessionId(finalToken), administratorName, finalCheck.data.checked_at],
      )
      assert.equal(issued.granted, true)
      changeMode = rollback.query('update circle_private.daily_login_settings set enabled=false where singleton')
      await waitForBlocked(holder.pid)
      await issuance.query('commit')
      await changeMode
    } finally {
      await issuance.end()
      await rollback.end()
    }
    process.env.VITE_CIRCLE_DAILY_LOGIN = 'false'
    assert.equal((await snapshot(beforeRemoval.client)).error?.code, 'PT403')
    assert.equal((await snapshot(beforeRollback.client)).error?.code, 'PT403')
    assert.equal((await snapshot(asMember(finalToken))).error?.code, 'PT403')
    assert.equal((await api({ action:'refresh' }, beforeRollback.cookie)).status, 401)

    const legacy = await api({ action:'login', email: viewer.email, password: viewer.personalPassword })
    assert.equal(legacy.status, 200)
    assert.ifError((await snapshot(asMember((await legacy.json()).accessToken))).error)
  } finally {
    await new Promise(resolve => server.close(resolve))
    process.env.CIRCLE_ORIGIN = previousOrigin
    if (previousMode === undefined) delete process.env.VITE_CIRCLE_DAILY_LOGIN
    else process.env.VITE_CIRCLE_DAILY_LOGIN = previousMode
    await db.query('update circle_private.daily_login_settings set enabled=false')
    await db.query('delete from circle_private.daily_login_accounts')
    await db.query("delete from auth.users where email ~ '^fictional-roster-[0-9]+@example[.]com$'")
    await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
      returns boolean language sql stable set search_path = '' as $$ select false $$`)
    assert.ifError((await editor.client.auth.signInWithPassword({ email: editor.email, password })).error)
  }
})

test('encrypted backup creates, verifies, publishes with retention and restores database, Auth and photo', async () => {
  // Keep a real pair in the encrypted dump and verify it through the restored snapshot.
  await db.query("update public.people set deleted_at=null where id=$1",[personB])
  await successfulSave(users.editor.client,{relationships:[{id:randomUUID(),operation:'upsert',
    person_a_id:personA,person_b_id:personB,classifications:'Acquaintance, Partner',description:'Fictional backup pair'}]})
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
  assert.deepEqual(restored.data.relationships[0].classifications,['Acquaintance','Partner'])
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
