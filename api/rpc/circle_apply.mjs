import { createClient } from '@supabase/supabase-js'
import { writePhoto } from '../../scripts/photo-write.mjs'

async function readBody(req) {
  const limit = 1500000
  if (req.body !== undefined) {
    if (Buffer.byteLength(JSON.stringify(req.body)) > limit) throw Error()
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Error()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Photo-only bridge. Both writes run with the member's JWT. No arbitrary delete route.
export default async function photo(req, res) {
  const {
    CIRCLE_ORIGIN,
    VITE_SUPABASE_URL: url,
    VITE_SUPABASE_PUBLISHABLE_KEY: anon,
    CIRCLE_SUPABASE_ADMIN_KEY: secret,
  } = process.env
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('Content-Type', 'application/json')
  function reply({ status, ...body }) {
    res.statusCode = status
    res.end(JSON.stringify(body))
  }
  if (
    req.method !== 'POST' ||
    !CIRCLE_ORIGIN ||
    req.headers.origin !== CIRCLE_ORIGIN ||
    !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
  )
    return reply({ status: 403 })
  const token = req.headers.authorization?.match(/^Bearer ([^\s]+)$/)?.[1]
  if (!token) return reply({ status: 401 })
  let input
  try {
    input = await readBody(req)
  } catch {
    return reply({ status: 400 })
  }
  const { profile, revision, image } = input ?? {}
  if (
    typeof image !== 'string' ||
    typeof profile?.id !== 'string' ||
    typeof revision !== 'string' ||
    !/^\d+$/.test(revision)
  )
    return reply({ status: 400 })
  const jpeg = Buffer.from(image, 'base64')
  if (jpeg.length > 1048576 || jpeg[0] !== 255 || jpeg[1] !== 216)
    return reply({ status: 400 })
  try {
    const auth = {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    }
    const { data, error } = await createClient(url, anon, {
      auth,
    }).auth.getUser(token)
    if (error || !data.user) return reply({ status: 401 })
    const member = createClient(url, anon, { accessToken: async () => token })
    const result = await writePhoto({
      member,
      userId: data.user.id,
      profile,
      revision,
      jpeg,
      remove: (key) =>
        createClient(url, secret, { auth })
          .storage.from('circle-photos')
          .remove([key]),
    })
    reply(result)
  } catch {
    reply({ status: 503, code: 'UNKNOWN' })
  }
}
