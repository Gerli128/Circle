// The server returns a duration so a device's timezone and clock offset don't
// matter. Count transport time against the budget, never add it to the grant.
export function deadline(idle, started, daily) {
  if (!idle?.id || !idle.version || !Number.isFinite(idle.remaining)) return 0
  return Math.min(started + Math.min(300000, idle.remaining), daily ? daily * 1000 : Infinity)
}

export function meaningful(event) {
  return event.isTrusted && !event.repeat &&
    ['pointerdown', 'click', 'keydown', 'input', 'wheel', 'touchstart', 'touchmove'].includes(event.type)
}

export function watchIdle(initial, report, expire) {
  const { id } = initial.idle
  const key = 'circle-idle:' + id
  let version = initial.idle.version
  let until = initial.until
  let stopped = false
  let timer, trailing, pending, sending = false, nextSend = 0
  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true }
  function sync() {
    const shared = JSON.parse(localStorage.getItem(key) || 'null')
    if (shared === false) until = 0
    else if (shared && Date.parse(shared.version) > Date.parse(version)) {
      version = shared.version
      until = Math.min(shared.until, initial.dailyExpiresAt * 1000 || Infinity)
    }
    if (Date.now() >= until) {
      stopped = true
      expire()
      return false
    }
    clearTimeout(timer)
    timer = setTimeout(sync, until - Date.now())
    return true
  }
  async function send() {
    if (stopped || sending || !pending || !sync()) return
    const now = Date.now()
    if (now < nextSend) {
      clearTimeout(trailing)
      trailing = setTimeout(send, nextSend - now)
      return
    }
    const at = pending
    pending = undefined
    nextSend = now + 1100
    sending = true
    try {
      const idle = await report(version, Math.max(0, now - at))
      if (stopped) return
      if (!idle || idle.id !== id) {
        until = 0
      } else if (Date.parse(idle.version) > Date.parse(version)) {
        version = idle.version
        until = Math.min(deadline(idle, now, initial.dailyExpiresAt), at + 300000)
        const shared = JSON.parse(localStorage.getItem(key) || 'null')
        if (shared !== false && (!shared || Date.parse(shared.version) < Date.parse(version)))
          localStorage.setItem(key, JSON.stringify({ version, until }))
      }
      sync()
    } catch {
      // No acknowledgement means no extension, even offline.
    } finally {
      sending = false
      if (pending) void send()
    }
  }
  function input(event) {
    if (stopped || !sync()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (!document.hidden && meaningful(event)) {
      pending = Date.now()
      void send()
    }
  }
  function cover() {
    document.documentElement.classList.add('concealed')
  }
  function resume() {
    if (!document.hidden && sync()) document.documentElement.classList.remove('concealed')
  }
  for (const type of ['pointerdown','click','keydown','input','wheel','touchstart','touchmove'])
    window.addEventListener(type, input, { ...options, passive: false })
  window.addEventListener('storage', sync, options)
  window.addEventListener('pagehide', cover, options)
  window.addEventListener('pageshow', resume, options)
  window.addEventListener('focus', resume, options)
  document.addEventListener('freeze', cover, options)
  document.addEventListener('resume', resume, options)
  document.addEventListener('visibilitychange', () => document.hidden ? cover() : resume(), options)
  if (document.hidden) cover()
  sync()
  return () => {
    stopped = true
    controller.abort()
    clearTimeout(timer)
    clearTimeout(trailing)
    document.documentElement.classList.remove('concealed')
  }
}
