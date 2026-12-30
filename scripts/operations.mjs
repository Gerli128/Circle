import { createClient } from '@supabase/supabase-js'
import pg from 'pg'

export function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}.`)
  return value
}

export async function connect(name = 'CIRCLE_DATABASE_URL') {
  const connectionString = required(name)
  const url = new URL(connectionString)
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname.replace(/^\[|\]$/g, '')) &&
      url.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error(`${name} must include sslmode=verify-full for a remote database.`)
  }
  const db = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 })
  await db.connect()
  return db
}

export function adminClient(urlVar = 'VITE_SUPABASE_URL', keyVar = 'CIRCLE_SUPABASE_ADMIN_KEY') {
  return createClient(required(urlVar), required(keyVar), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function transaction(db, action) {
  await db.query('begin')
  try {
    const result = await action()
    await db.query('commit')
    return result
  } catch (error) {
    await db.query('rollback').catch(() => {})
    throw error
  }
}

export function reportFailure(error) {
  // PostgreSQL and HTTP errors may contain row contents or credentials.
  console.error(error.code ? `Operation failed (${error.code}).` : error.message)
  process.exitCode = 1
}
