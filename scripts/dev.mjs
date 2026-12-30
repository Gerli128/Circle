import photo from '../api/rpc/circle_apply.mjs'
import { createServer } from 'node:http'
import { createServer as createVite, loadEnv } from 'vite'
import session from '../api/session.mjs'

const env = loadEnv('development', process.cwd(), '')
for (const key of ['CIRCLE_ORIGIN', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_CIRCLE_DAILY_LOGIN', 'CIRCLE_SUPABASE_ADMIN_KEY']) {
  if (!process.env[key] && env[key]) process.env[key] = env[key]
}
const host = process.env.CIRCLE_HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 3000)
const server = createServer()
const vite = await createVite({ server: { middlewareMode: true, hmr: { server } } })
server.on('request', (req, res) => {
  if (req.url?.split('?')[0] === '/api/rpc/circle_apply') return void photo(req,res)
  if (req.url?.split('?')[0] === '/api/session') return void session(req, res)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const supabase = process.env.VITE_SUPABASE_URL
  const connect = supabase ? `${new URL(supabase).origin} ${new URL(supabase).origin.replace(/^http/, 'ws')}` : ''
  res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ${connect} ws://${host}:${port}; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`)
  vite.middlewares(req, res)
})
server.listen(port, host, () => console.log(`Circle development server listening on http://${host}:${port}`))
