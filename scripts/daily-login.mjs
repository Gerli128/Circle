import { createClient } from '@supabase/supabase-js'

const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const rejected = 'Username or daily password was not accepted.'

export async function dailyLogin({ username, password, url, key, secret, auth }) {
  if (typeof username !== 'string' || username.length > 64 ||
      typeof password !== 'string' || !password || password.length > 256) {
    return { status: 400, message: 'Enter a username and daily password.' }
  }
  const login_name = username.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(login_name)) return { status: 401, message: rejected }
  if (!secret) return { status: 503, message: 'Username sign-in is unavailable.' }
  const admin = createClient(url, secret, options)
  const checked = await admin.rpc('circle_check_daily_login', { login_name, password })
  if (checked.error) return { status: 503, message: 'Username sign-in is unavailable.' }
  if (checked.data?.limited) return { status: 429, message: 'Too many attempts. Try again in 15 minutes.' }
  if (!checked.data) return { status: 401, message: rejected }

  const { email, user_id, access_day } = checked.data
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (link.error || !link.data?.properties?.hashed_token) {
    return { status: 503, message: 'Username sign-in is temporarily unavailable.' }
  }

  // Exchange the server-generated, one-time token directly with Supabase.
  const login = await auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: 'magiclink' })
  if (login.error?.status === 429) return { status: 429, message: 'Too many attempts. Wait and try again.' }
  const token = login.data.session?.access_token
  if (!token || login.data.user?.id !== user_id) return { status: 503, message: 'Username sign-in is temporarily unavailable.' }

  // GoTrue supplied this token in the authenticated response. The grant matches it to auth.sessions.
  const { session_id } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
  const granted = await admin.rpc('circle_grant_daily_session', {
    target_user: user_id, target_session: session_id, access_day,
  })
  if (granted.error || granted.data !== true) {
    await auth.signOut({ scope: 'local' })
    return { status: 401, message: 'Sign in again to continue.' }
  }
  const expires = await dailyExpiry(url, key, token)
  if (!expires) {
    await auth.signOut({ scope: 'local' })
    return { status: 401, message: 'Sign in again to continue.' }
  }
  return { result: login, expires }
}

export async function dailyExpiry(url, key, token) {
  const member = createClient(url, key, { accessToken: async () => token })
  const expiry = await member.rpc('circle_daily_expires')
  if (expiry.error) throw Error('Could not verify session expiry')
  return expiry.data == null ? null : Number(expiry.data)
}
