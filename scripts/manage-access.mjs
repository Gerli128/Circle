import { createInterface } from 'node:readline/promises'
import { connect, reportFailure, transaction } from './operations.mjs'

async function main() {
  const [command, target] = process.argv.slice(2)
  const db = await connect()
  try {
    if (command === 'bootstrap' && target) {
      await transaction(db, async () => {
        await db.query('select revision from public.circle_revision where singleton for update')
        const existing = await db.query("select 1 from public.circle_members where role='administrator' and status='active'")
        if (existing.rowCount) throw new Error('An active administrator already exists. Use the Accounts view.')
        const updated = await db.query(`insert into public.circle_members(user_id,role,status)
          select id,'administrator','active' from auth.users where id=$1
          on conflict (user_id) do update set role='administrator', status='active'`, [target])
        if (updated.rowCount !== 1) throw new Error('Auth account does not exist.')
        await db.query('update public.circle_revision set revision=revision+1 where singleton')
      })
      console.log('Administrator approved.')
    } else if (command === 'gate-disable') {
      await db.query('delete from circle_private.gate_settings where singleton')
      console.log('Daily access gate disabled.')
    } else {
      throw new Error('Usage: manage-access bootstrap AUTH_USER_UUID | gate-disable. For gate-enable, pipe a private phrase on stdin.')
    }
  } finally { await db.end() }
}

async function gateEnable() {
  const input = createInterface({ input: process.stdin, terminal: false })
  let phrase
  for await (const line of input) {
    phrase = line
    break
  }
  if (!phrase || Buffer.byteLength(phrase) < 20 || Buffer.byteLength(phrase) > 72) {
    throw new Error('The phrase must be 20–72 UTF-8 bytes.')
  }
  const db = await connect()
  try {
    await db.query(`insert into circle_private.gate_settings (phrase_hash)
      values (extensions.crypt($1, extensions.gen_salt('bf', 11)))
      on conflict (singleton) do update set phrase_hash=excluded.phrase_hash`, [phrase])
    console.log('Daily access gate enabled. Prior gate grants expired.')
  } finally { await db.end() }
}

const run = process.argv[2] === 'gate-enable' ? gateEnable : main
run().catch(reportFailure)
