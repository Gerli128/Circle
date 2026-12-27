import { createClient } from '@supabase/supabase-js'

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

    let result
    if (input.action === 'login') {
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
    writeCookie(data.session.refresh_token, 60 * 60 * 12)
    return reply(res, 200, {
      accessToken: data.session.access_token,
      expiresAt: data.session.expires_at,
      userId: data.user.id,
    })
  } catch {
    return reply(res, 503, { error: 'The session service is temporarily unavailable.' })
  }
}
