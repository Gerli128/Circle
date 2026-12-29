import { createClient } from '@supabase/supabase-js'

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const rejected = { status: 401, message: 'Username or passwords were not accepted.' }

export async function dailyLogin({ username, dailyPassword, password, url, key, secret, auth }) {
  if (typeof username !== 'string' || username.length > 64 ||
      typeof dailyPassword !== 'string' || !dailyPassword || dailyPassword.length > 256 ||
      typeof password !== 'string' || !password || password.length > 256) {
    return { status: 400, message: 'Enter your username, personal password, and daily password.' }
  }
  const login_name = username.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(login_name)) return rejected
  if (!secret) return { status: 503, message: 'Username sign-in is unavailable.' }
  const admin = createClient(url, secret, options)
  const checked = await admin.rpc('circle_check_daily_login', { login_name, password: dailyPassword })
  if (checked.error) return { status: 503, message: 'Username sign-in is unavailable.' }
  if (!checked.data || checked.data.limited) return rejected

  const { email, user_id, checked_at } = checked.data
  if (!checked_at) return { status: 503, message: 'Username sign-in is unavailable.' }
  const login = await auth.signInWithPassword({ email, password })
  if (login.error?.status === 429) return { status: 429, message: 'Too many attempts. Wait and try again.' }
  if (login.error && (!login.error.status || login.error.status >= 500)) {
    return { status: 503, message: 'Username sign-in is temporarily unavailable.' }
  }
  const token = login.data?.session?.access_token
  if (!token) return rejected

  let authorized = false
  try {
    if (login.data.user?.id !== user_id) return rejected
    // The trusted Auth response binds this password-authenticated session to the roster UUID.
    const { session_id } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    const granted = await admin.rpc('circle_grant_daily_session', {
      target_user: user_id, target_session: session_id, login_name, checked_at,
    })
    if (granted.error || granted.data !== true) return rejected
    const expires = await dailyExpiry(url, key, token)
    if (!expires) return rejected
    authorized = true
    return { result: login, expires }
  } finally {
    if (!authorized) await auth.signOut({ scope: 'local' }).catch(() => {})
  }
}

export async function dailyExpiry(url, key, token) {
  const member = createClient(url, key, { accessToken: async () => token })
  const expiry = await member.rpc('circle_daily_expires')
  if (expiry.error) throw Error('Could not verify session expiry')
  return expiry.data == null ? null : Number(expiry.data)
}
