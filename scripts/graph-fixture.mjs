import { createServer } from 'vite'
import { palette } from '../web/src/graph.mjs'

export async function fixtureServer() {
  const server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false, open: false },
  })
  await server.listen()
  return server
}
export function fixture(count, dense = false) {
  const names = [
    'Mira',
    'Leo',
    'Noor',
    'Kai',
    'Sora',
    'Remy',
    'Aria',
    'Kit',
    'Jules',
    'Zia',
  ]
  const people = Array.from({ length: count }, (_, i) => ({
    id: 'fixture-' + i,
    english_name:
      names[i % 10] +
      ' ' +
      String.fromCharCode(65 + (Math.floor(i / 10) % 26)) +
      '.',
    student_id: String(i).padStart(5, '0'),
  }))
  const relationships = []
  const types = Object.keys(palette)
  function link(i, j) {
    const k = relationships.length
    relationships.push({
      id: 'link-' + k,
      person_a_id: people[j].id,
      person_b_id: people[i].id,
      classifications: k % 7 ? ['Friend', types[k % 7]] : ['Friend'],
      author_id: 'editor',
    })
  }
  for (let i = 1; i < count; i++) {
    const local = i % 20
    if (!local || local === 19) continue
    link(i, i - 1)
    if (local > 1) link(i, i - 2)
    if (dense && local > 3) link(i, i - 4)
    if (dense && local === 1 && i > 20 && i < count * 0.8) link(i, i - 21)
  }
  return { people, relationships, revision: '1', notes: [] }
}
export async function mount(page, server, snapshot, role = 'editor') {
  const origin = server.resolvedUrls.local[0]
  await page.route(origin, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><link rel=stylesheet href="/src/circle.css"><header><strong>◌ Circle</strong><span class=grow></span><button>Sign out</button></header><div class=sync-line>Live</div><main id=app></main><dialog></dialog>`,
    }),
  )
  await page.goto(origin)
  await page.evaluate(
    async ({ snapshot, role }) => {
      const { mountDirectory } = await import('/src/directory.mjs')
      window.snapshot = snapshot
      window.directory = mountDirectory({
        app: document.querySelector('main'),
        modal: document.querySelector('dialog'),
        role,
        userId: role,
        report: () => {},
        apply: async (revision, changes) => {
          if (
            revision === '1' &&
            changes.relationships.length === 1 &&
            changes.relationships[0].classifications === 'Friend, Family'
          )
            throw Error('Stale revision')
          throw Error('Unexpected write')
        },
      })
      directory.receive(snapshot)
    },
    { snapshot, role },
  )
}
