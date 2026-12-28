export function mountThreeD(shell, open, onFailure) {
  let scene, worker, positions, signature, latest, previousView, disposed = false
  const loading = shell.querySelector('.loading')
  function fail() {
    if (disposed) return
    dispose()
    onFailure()
  }
  function render(refit) {
    if (!scene || !positions || disposed) return
    scene.update(latest.view, positions, latest.state, refit)
    loading.hidden = true
    shell.inert = false
  }
  import('./scene.mjs').then(({ createScene }) => {
    if (disposed) return
    const [canvas, overlay] = shell.querySelectorAll('canvas')
    scene = createScene(canvas, overlay, open, fail)
    render('initial')
  }).catch(fail)

  function dispose() {
    disposed = true
    worker?.terminate()
    scene?.dispose()
  }
  return {
    update(view, state) {
      if (disposed) return
      latest = { view, state }
      const ids = view.people.map(p => p.id)
      const edges = view.links.filter(edge => !edge.derived).map(({ a, b, type, level, tags }) => ({
        a, b, type: tags.some(tag => tag.toLowerCase() === 'conflict') ? 'Conflict' : type, level,
      }))
      const key = JSON.stringify([ids, edges])
      const viewKey = JSON.stringify([state.mode, state.selected, state.group, state.type, state.level, state.second,
        state.hideIsolates, state.between, state.mutual, state.attributes])
      const refit = viewKey !== previousView
      previousView = viewKey
      if (key === signature) return render(refit)
      const initial = signature === undefined
      signature = key
      worker?.terminate()
      const previous = positions
      positions = null
      loading.hidden = false
      shell.inert = true
      if (!ids.length) {
        positions = new Map()
        return render(true)
      }
      try {
        const task = new Worker(new URL('./layout.worker.mjs', import.meta.url), { type: 'module' })
        worker = task
        task.onerror = fail
        task.onmessage = ({ data }) => {
          if (disposed || worker !== task) return
          task.terminate()
          positions = data.positions
          render(initial ? 'initial' : refit ? true : 'update')
        }
        task.postMessage({ ids, edges, previous })
      } catch {
        fail()
      }
    },
    fit: () => scene?.fit(),
    dispose,
  }
}
