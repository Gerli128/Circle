import { createClient } from '@supabase/supabase-js'
import { dailyExpiry, dailyLogin } from '../scripts/daily-login.mjs'

const invalidSession = 'Sign in again to continue.'
const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map(part => {
  const [name, ...value] = part.trim().split('=')
  return [name, value.join('=')]
}))

function reply(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

async function body(req) {
  if (req.body !== undefined) {
    if (Buffer.byteLength(JSON.stringify(req.body)) > 4096) throw new Error('Body too large')
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4096) throw new Error('Body too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export default async function session(req, res) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return reply(res, 405, { error: 'Method not allowed.' })
  }
  const { CIRCLE_ORIGIN, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY } = process.env
  let origin
  try {
    origin = new URL(CIRCLE_ORIGIN)
    if (!VITE_SUPABASE_URL || !VITE_SUPABASE_PUBLISHABLE_KEY || origin.origin !== CIRCLE_ORIGIN ||
        (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))) {
      throw new Error('Bad configuration')
    }
  } catch {
    return reply(res, 503, { error: 'Circle sign-in has not been configured.' })
  }
  if (req.headers.origin !== origin.origin || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    return reply(res, 403, { error: 'Request origin or format is not permitted.' })
  }

  let input
  try {
    input = await body(req)
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected object')
  } catch {
    return reply(res, 400, { error: 'Invalid request.' })
  }

  const secure = origin.protocol === 'https:'
  const name = secure ? '__Host-circle-refresh' : 'circle-local-refresh'
  const writeCookie = (value, age) => {
    res.setHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`)
  }
  const auth = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth

  try {
    if (input.action === 'logout') {
      if (typeof input.accessToken !== 'string' || input.accessToken.length > 3500) {
        return reply(res, 400, { error: 'A Circle session is required.' })
      }
      const headers = {
        apikey: VITE_SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      }
      const revoked = await fetch(`${VITE_SUPABASE_URL}/rest/v1/rpc/circle_revoke_session`, {
        method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(10000),
      })
      if (!revoked.ok && revoked.status !== 401) {
        return reply(res, 503, { error: 'Sign-out could not be confirmed. Please retry.' })
      }
      const logout = await fetch(`${VITE_SUPABASE_URL}/auth/v1/logout?scope=local`, {
        method: 'POST', headers, signal: AbortSignal.timeout(10000),
      })
      if (!logout.ok && ![401, 403, 404].includes(logout.status)) {
        return reply(res, 503, { error: 'Sign-out could not be confirmed. Please retry.' })
      }
      writeCookie('', 0)
      return reply(res, 200, {})
    }

    const usernameMode = process.env.VITE_CIRCLE_DAILY_LOGIN === 'true'
    let result, dailyExpiresAt
    if (input.action === 'login' && usernameMode) {
      const login = await dailyLogin({
        username: input.username, dailyPassword: input.dailyPassword, password: input.password, url: VITE_SUPABASE_URL,
        key: VITE_SUPABASE_PUBLISHABLE_KEY, secret: process.env.CIRCLE_SUPABASE_ADMIN_KEY, auth,
      })
      if (!login.result) return reply(res, login.status, { error: login.message })
      result = login.result
      dailyExpiresAt = login.expires
    } else if (input.action === 'login') {
      const { email, password } = input
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email) ||
          typeof password !== 'string' || !password || password.length > 256) {
        return reply(res, 400, { error: 'Enter a valid email and password.' })
      }
      result = await auth.signInWithPassword({ email: email.trim(), password })
    } else if (input.action === 'refresh') {
      const refresh_token = cookies(req)[name]
      if (!refresh_token || !/^[A-Za-z0-9_-]{8,512}$/.test(refresh_token)) {
        return reply(res, 401, { error: invalidSession })
      }
      result = await auth.refreshSession({ refresh_token })
    } else {
      return reply(res, 400, { error: 'Unknown session action.' })
    }

    const { data, error } = result
    if (error?.status === 429) return reply(res, 429, { error: 'Too many attempts. Wait and try again.' })
    if (error && (!error.status || error.status >= 500)) {
      return reply(res, 503, { error: 'Sign-in is temporarily unavailable.' })
    }
    if (!data.session || !data.user) {
      if (input.action === 'refresh') writeCookie('', 0)
      return reply(res, 401, { error: input.action === 'login' ? 'Email or password was not accepted.' : invalidSession })
    }
    if (input.action === 'refresh') {
      let current
      if (usernameMode) {
        dailyExpiresAt = await dailyExpiry(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, data.session.access_token)
        current = Boolean(dailyExpiresAt)
      } else {
        const member = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, {
          accessToken: async () => data.session.access_token,
        })
        const validity = await member.rpc('circle_session_current')
        if (validity.error) throw Error('Could not verify session.')
        current = validity.data === true
      }
      if (!current) {
        writeCookie('', 0)
        await auth.signOut({ scope: 'local' }).catch(() => {})
        return reply(res, 401, { error: invalidSession })
      }
    }
    const member = createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, {
      accessToken: async () => data.session.access_token,
    })
    const { data: idle, error: idleError } = await member.rpc('circle_idle')
    if (idleError) throw idleError
    if (!idle?.remaining) {
      writeCookie('', 0)
      return reply(res, 401, { error: invalidSession })
    }
    const seconds = usernameMode ? Math.min(43200, dailyExpiresAt - Math.floor(Date.now() / 1000)) : 43200
    if (!(seconds > 0)) {
      writeCookie('', 0)
      return reply(res, 401, { error: invalidSession })
    }
    writeCookie(data.session.refresh_token, seconds)
    return reply(res, 200, {
      accessToken: data.session.access_token,
      expiresAt: usernameMode ? Math.min(data.session.expires_at, dailyExpiresAt) : data.session.expires_at,
      ...(usernameMode ? { dailyExpiresAt } : {}),
      userId: data.user.id, idle,
    })
  } catch {
    return reply(res, 503, { error: 'The session service is temporarily unavailable.' })
  }
}
