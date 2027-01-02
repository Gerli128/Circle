import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { connect, required } from '../../scripts/operations.mjs'

test('a populated 00600 database keeps its mapping, attempts, data, and verifier through the upgrade', async () => {
  const url = new URL(required('CIRCLE_RESTORE_DATABASE_URL'))
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a disposable loopback database.')
  const db = await connect('CIRCLE_RESTORE_DATABASE_URL')
  try {
    await db.query('begin')
    const baseline = await db.query(`select
      to_regprocedure('public.circle_grant_daily_session(uuid,uuid,date)') is not null as has_old_grant,
      to_regprocedure('public.circle_daily_login_roster()') is null as has_no_roster,
      not exists (select 1 from auth.users)
        and not exists (select 1 from public.people)
        and not exists (select 1 from circle_private.daily_login_accounts) as empty`)
    assert.deepEqual(baseline.rows, [{ has_old_grant: true, has_no_roster: true, empty: true }])

    const member = randomUUID()
    const session = randomUUID()
    const sessionWithoutGrant = randomUUID()
    await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'fictional-upgrade@example.com',now())", [member])
    await db.query("insert into public.circle_members(user_id,role) values ($1,'editor')", [member])
    await db.query("insert into circle_private.daily_login_accounts(username,user_id) values ('li-jc26',$1)", [member])
    await db.query('insert into circle_private.daily_login_attempts(user_id,opened_at,attempts) values ($1,now(),2)', [member])
    await db.query('insert into auth.sessions(id,user_id,created_at) values ($1,$2,now()), ($3,$2,now())',
      [session, member, sessionWithoutGrant])
    await db.query("insert into circle_private.daily_login_sessions(session_id,user_id,expires_at) values ($1,$2,now()+interval '1 day')", [session, member])
    const [first,second] = [randomUUID(),randomUUID()].sort()
    const group = randomUUID()
    await db.query(`insert into public.people(id,english_name,student_id) values
      ($1,'Fictional retained profile','001'),($2,'Fictional friend','002')`, [first,second])
    await db.query("insert into circle_private.person_contacts values ($1,'000-000')",[first])
    await db.query("insert into public.person_notes(person_id,note_text) values ($1,'Fictional note')",[first])
    await db.query("insert into public.relationships(person_a_id,person_b_id,closeness,tags) values ($1,$2,4,'{Friends,Chess,Dating}')",[first,second])
    await db.query("insert into public.circle_groups(id,name) values ($1,'Fictional group')",[group])
    await db.query("insert into public.circle_group_members values ($1,$2),($1,$3)",[group,first,second])
    await db.query(`create or replace function circle_private.verify_daily_password(password text, shanghai_day date)
      returns boolean language sql stable set search_path = '' as $$
        select password = 'Fixture8' and shanghai_day = date '2027-01-01'
      $$`)
    const verifier = () => db.query("select pg_get_functiondef('circle_private.verify_daily_password(text,date)'::regprocedure) as definition")
    const before = await verifier()

    const dir = new URL('../../supabase/migrations/', import.meta.url)
    const pending = (await readdir(dir)).filter(name => /^\d{14}_.+\.sql$/.test(name) && name.slice(0, 14) > '20261120000600')
    const archived = randomUUID()
    for (const name of pending.sort()) {
      if (name.startsWith('20261120001200')) {
        await db.query("insert into public.people(id,english_name,deleted_at) values ($1,'Fictional archived',now())",[archived])
        await db.query(`insert into public.relationships(person_a_id,person_b_id,closeness,tags,description)
          values (least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),5,'{Mentor}','A advised B')`,[first,archived])
        await db.query(`insert into public.relationships(person_a_id,person_b_id,closeness,relationship_type)
          values (least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),1,'Acquaintances')`,[second,archived])
      }
      await db.query(await readFile(new URL(name, dir), 'utf8'))
    }
    const hidden = await db.query(`select classifications,description,tags,closeness from public.relationships
      where $1 in (person_a_id,person_b_id) order by closeness`,[archived])
    assert.deepEqual(hidden.rows, [
      {classifications:['Acquaintance'],description:null,tags:[],closeness:1},
      {classifications:[],description:'A advised B',tags:['Mentor'],closeness:5},
    ])

    assert.deepEqual((await verifier()).rows, before.rows)
    const retained = await db.query(`select p.custom,p.deleted_at,c.phone,n.note_text,r.closeness,r.tags,r.classifications,m.group_id
      from public.people p join circle_private.person_contacts c on c.person_id=p.id
      join public.person_notes n on n.person_id=p.id join public.relationships r on r.person_a_id=p.id
      join public.circle_group_members m on m.person_id=p.id where p.id=$1 and r.person_b_id=$2`,[first,second])
    assert.deepEqual(retained.rows,[{custom:{},deleted_at:null,phone:'000-000',note_text:'Fictional note',closeness:4,tags:['Friends','Chess','Dating'],classifications:['Friend','Partner'],group_id:group}])
    const preserved = await db.query(`select a.user_id, t.attempts, m.role,
      (select enabled from circle_private.daily_login_settings where singleton) as enabled,
      circle_private.session_is_current(a.user_id,$1) as old_session_current,
      circle_private.session_is_current(a.user_id,$2) as old_session_without_grant_current,
      exists(select 1 from auth.sessions where id=$1) as auth_session_retained,
      exists(select 1 from public.people where english_name='Fictional retained profile') as profile_retained
      from circle_private.daily_login_accounts a
      join circle_private.daily_login_attempts t using (user_id)
      join public.circle_members m using (user_id)
      where a.username='li-jc26'`, [session, sessionWithoutGrant])
    assert.deepEqual(preserved.rows, [{
      user_id: member, attempts: 2, role: 'editor', enabled: false,
      old_session_current: false, old_session_without_grant_current: false,
      auth_session_retained: true, profile_retained: true,
    }])
  } finally {
    await db.query('rollback').finally(() => db.end())
  }
})
