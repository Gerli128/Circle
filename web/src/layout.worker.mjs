import { layout } from './layout.mjs'
self.onmessage = ({ data: { ids, edges, previous } }) => {
  const start = performance.now()
  const positions = layout(ids, edges, previous)
  self.postMessage({ positions, elapsed: performance.now() - start })
}
