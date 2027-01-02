import { createClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { mountDirectory } from './directory.mjs'
import { saveDirectoryChanges } from './directory-save.mjs'
import { deadline, watchIdle } from './inactivity.mjs'
import './circle.css'

type Idle = { id: string; version: string; remaining: number }
type Session = { idle: Idle; until: number; accessToken: string; expiresAt: number; userId: string; dailyExpiresAt?: number }
type Role = 'administrator' | 'editor' | 'viewer'
type Access = { role: Role | null; unlocked: boolean }
type Account = { user_id: string; email: string; role: Role | null; status: 'active' | 'disabled' | null }
type DailyLoginAccount = {
  user_id: string
  email: string | null
  status: 'active' | 'disabled'
  username: string | null
  email_confirmed: boolean
}
type Snapshot = { revision: string; people: { id: string }[]; notes: unknown[]; relationships: unknown[]; groups?: unknown[] }

const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const usernameMode = import.meta.env.VITE_CIRCLE_DAILY_LOGIN === 'true'
let session: Session | null = null
const client = url && publishableKey ? createClient(url, publishableKey, {
  global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  accessToken: async () => session?.accessToken ?? null,
}) : null
const sessionBus = typeof BroadcastChannel === 'function' ? new BroadcastChannel('circle-session') : null

async function sessionRequest(action: string, input: Record<string, string> = {}): Promise<Session | null> {
  const request = async () => {
    const started = Date.now()
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...input }),
    })
    if (response.status === 401 && action === 'refresh') return null
    const result = await response.json()
    if (!response.ok) throw new Error(result.error)
    if (action === 'logout') return null
    result.until = deadline(result.idle, started, result.dailyExpiresAt)
    if (!result.until || Date.now() >= result.until || localStorage.getItem('circle-idle:' + result.idle.id) === 'false') return null
    return result
  }
  return navigator.locks ? navigator.locks.request('circle-session', request) : request()
}

function rpcMessage(code = '', detail?: string, status?: number) {
  return code === 'PT409' ? 'Someone else saved changes while this draft was open. Copy your edits, close or cancel the draft, then reopen the latest record.'
      : status === 401 || ['PGRST301', 'PGRST303', 'PT401'].includes(code) ? 'Your session is no longer valid. Copy your edits and sign in again.'
      : code === '23505' ? 'That student ID, pair or group name is already in use.'
      : ['23502', '23503', '23514', '22P02', '22003'].includes(code) ? 'A value or reference is invalid. Check the form and try again.'
      : code?.startsWith('PT4') && detail ? detail
      : status === 403 || ['PT403', '42501'].includes(code) ? 'You do not have permission to make this change. Check your Circle access.'
      : 'Circle could not complete the request. Try again.'
}

const unknownSave = 'Circle could not confirm the save. Check the latest record before retrying.'

async function rpc<T>(name: string, args = {}): Promise<T> {
  if (!client) throw new Error('Circle is not configured.')
  const { data, error, status } = await client.rpc(name, args)
  if (error) {
    const message = name === 'circle_apply' && (status === 0 || status >= 500)
      ? unknownSave : rpcMessage(error.code, error.message, status)
    throw Object.assign(new Error(message), { code: error.code })
  }
  return data as T
}

function Accounts({ close, checkAccess }: { close: () => void; checkAccess: () => Promise<boolean> }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [notice, setNotice] = useState('Loading accounts…')
  const [roster, setRoster] = useState<DailyLoginAccount[] | null>(null)
  const [rosterNotice, setRosterNotice] = useState('Loading daily login accounts…')
  const [rosterFailed, setRosterFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const load = useCallback(() => rpc<Account[]>('circle_accounts').then(records => {
    setAccounts(records)
    setNotice('')
  }).catch(error => setNotice(error.message)), [])
  const loadRoster = useCallback(async (message = '') => {
    setRosterFailed(false)
    try {
      setRoster(await rpc<DailyLoginAccount[]>('circle_daily_login_roster'))
      setRosterNotice(message)
    } catch (error) {
      setRoster(null)
      setRosterFailed(true)
      setRosterNotice(error instanceof Error ? error.message : 'Could not load daily login accounts.')
    }
  }, [])
  useEffect(() => {
    void load()
    void loadRoster()
  }, [load, loadRoster])

  async function save(event: FormEvent<HTMLFormElement>, account: Account) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setSaving(true)
    try {
      await rpc('circle_manage_member', { target: account.user_id, new_role: fields.role, new_status: fields.status })
      await Promise.all([load(), loadRoster()])
      setNotice('Account saved.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Account update failed.')
    } finally {
      setSaving(false)
    }
  }

  async function saveUsername(account: DailyLoginAccount, username: string | null) {
    if (username !== null && !/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)) {
      setRosterNotice('Enter 3–32 lowercase letters, digits, dots, underscores or hyphens. Start with a letter or digit.')
      return
    }
    if (username === account.username) return
    setSaving(true)
    setRosterNotice('')
    try {
      await rpc('circle_manage_daily_login_account', { target_user: account.user_id, new_username: username })
      if (username === null && usernameMode && account.user_id === session?.userId && !await checkAccess()) return
      await loadRoster(username === null ? 'Username removed.' : 'Username saved.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Username update failed.'
      setRosterNotice(error instanceof Error && 'code' in error && error.code === '23505'
        ? 'That username is already in use.'
        : message)
    } finally {
      setSaving(false)
    }
  }

  return <main>
    <div className="row"><h1 className="grow">Accounts</h1><button onClick={close}>Back to directory</button></div>
    <p>Approve or manage accounts provisioned in Supabase Auth.</p>
    <p aria-live="polite">{notice}</p>
    {accounts.map(account => <form className="account-row" key={account.user_id} onSubmit={event => void save(event, account)}>
      <strong>{account.email}</strong>
      <label>Role<select name="role" defaultValue={account.role ?? 'viewer'}>
        <option value="viewer">Viewer</option><option value="editor">Editor</option><option value="administrator">Administrator</option>
      </select></label>
      <label>Status<select name="status" defaultValue={account.status ?? 'disabled'}>
        <option value="disabled">{account.role ? 'Disabled' : 'Pending approval'}</option><option value="active">Active</option>
      </select></label>
      <button disabled={saving}>Save account</button>
    </form>)}
    <section className="daily-login-accounts" aria-labelledby="daily-login-heading">
      <h2 id="daily-login-heading">Daily Login Accounts</h2>
      <p>Assign a username to a confirmed member with active Circle membership.</p>
      <p role="status">{rosterNotice}</p>
      {rosterFailed && <button type="button" disabled={saving} onClick={() => void loadRoster()}>Retry loading accounts</button>}
      {roster?.length === 0 && <p>No Circle members yet.</p>}
      {roster?.map(account => {
        const identity = account.email ?? account.user_id
        const eligible = account.status === 'active' && account.email_confirmed
        return <form className="account-row" aria-label={identity} key={account.user_id} onSubmit={event => {
          event.preventDefault()
          if (eligible && !saving) void saveUsername(account, String(new FormData(event.currentTarget).get('username') ?? ''))
        }}>
          <div className="daily-login-identity">
            <strong>{identity}</strong>
            <div>{account.username ? <>Username: <code>{account.username}</code></> : 'No username assigned'}</div>
            {account.status === 'disabled' && <div>Membership disabled</div>}
            {!account.email_confirmed && <div>Email unconfirmed</div>}
          </div>
          {eligible && <>
            <label>Username<input name="username" key={account.username ?? ''} defaultValue={account.username ?? ''}
              autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={saving} /></label>
            <button disabled={saving}>{account.username ? 'Rename username' : 'Add username'}</button>
          </>}
          {account.username && <button type="button" disabled={saving} onClick={() => {
            if (window.confirm(`Remove ${account.username}? This ends the member’s daily login access.`)) {
              void saveUsername(account, null)
            }
          }}>Remove username</button>}
        </form>
      })}
    </section>
  </main>
}

function Directory({ role, userId, checkAccess }: { role: Role; userId: string; checkAccess: () => Promise<boolean> }) {
  const surface = useRef<HTMLElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [notice, setNotice] = useState({ message: '', error: false })
  const [sync, setSync] = useState('Connecting…')
  const [loaded, setLoaded] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!client || !surface.current || !dialog.current) return
    const supabase = client
    const sessionId = session?.idle.id
    let disposed = false
    let request: Promise<void> | undefined
    let reloadAgain = false
    let subscribed = false
    let hasSnapshot = false
    const photos = new Map<string, string | null>()
    const report = (message: string, error = false) => { if (!disposed) setNotice({ message, error }) }
    const directory = mountDirectory({
      app: surface.current, modal: dialog.current, role, userId, report,
      getPhoto(key: string) {
        if (!photos.has(key)) {
          photos.set(key, null)
          void supabase.storage.from('circle-photos').download(key).then(({ data }) => {
            if (!disposed && data) {
              photos.set(key, URL.createObjectURL(data))
              directory.photoReady()
            } else if (!disposed) {
              // Retry after the next refresh, without repeatedly requesting the key while drawing.
              setTimeout(() => { if (!disposed && photos.get(key) === null) photos.delete(key) }, 5000)
            }
          })
        }
        return photos.get(key)
      },
      async apply(revision: string, changes: { people: unknown[] }, photo: Blob | undefined, baseline: Snapshot['people']) {
        let committed: string
        const loadSnapshot = async () => {
          if (disposed || session?.idle.id !== sessionId) throw new Error('Session ended.')
          return rpc<Snapshot>('circle_snapshot')
        }
        try {
          let image: string | undefined
          if (photo) {
            if (changes.people.length !== 1) throw new Error('Choose one profile for the photo.')
            image = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result).split(',')[1])
              reader.onerror = () => reject(new Error('The photo could not be read. Choose the file again.'))
              reader.readAsDataURL(photo)
            })
          }
          const write = async (expected_revision: string) => {
            if (disposed || session?.idle.id !== sessionId || session?.userId !== userId)
              throw new Error('Your session is no longer valid. Copy your edits and sign in again.')
            if (!image) return rpc<string>('circle_apply', { expected_revision, changes })
            const response = await fetch('/api/rpc/circle_apply', {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + session?.accessToken, 'Content-Type': 'application/json' },
              body: JSON.stringify({ profile: changes.people[0], revision: expected_revision, image }),
            }).catch(() => { throw new Error(unknownSave) })
            const result = (await response.json().catch(() => null)) ?? {}
            if (response.ok && typeof result.revision === 'string') return result.revision
            const cleanupPending = result.cleanupPending ?? (result.code === 'PT409')
            const message = result.code === 'UPLOAD' ? 'The photo could not be uploaded. Check your connection and Circle access.'
              : result.code === 'UNKNOWN' || response.ok || response.status >= 500 ? unknownSave
              : response.status === 400 && !result.code ? 'The photo could not be saved. Choose a valid photo and try again.'
              : rpcMessage(result.code, result.message, response.status)
            throw Object.assign(new Error(message + (cleanupPending ? ' Private photo cleanup could not be confirmed.' : '')), {
              code: result.code,
              cleanupPending,
            })
          }
          committed = await saveDirectoryChanges({ revision, changes, baseline, write, loadSnapshot })
        } catch (error) {
          void reload()
          throw error
        }
        const snapshot = await loadSnapshot().catch(() => null)
        if (snapshot && BigInt(snapshot.revision) >= BigInt(committed)) return snapshot
        void reload()
        return { revision: committed }
      },
    })

    function reload(): Promise<void> {
      if (disposed) return Promise.resolve()
      if (request) {
        reloadAgain = true
        return request
      }
      request = (async () => {
        try {
          const snapshot = await rpc<Snapshot>('circle_snapshot')
          if (disposed) return
          directory.receive(snapshot)
          hasSnapshot = true
          setLoaded(true)
          setSync(subscribed ? 'Live' : 'Reconnecting…')
        } catch {
          if (disposed) return
          setSync('Sync unavailable')
          if (!hasSnapshot) report('Could not load the directory.', true)
          await checkAccess()
        }
      })().finally(() => {
        request = undefined
        if (reloadAgain && !disposed) {
          reloadAgain = false
          void reload()
        }
      })
      return request
    }

    setLoaded(false)
    setSync('Connecting…')
    report('')
    const channel = supabase.channel('circle-directory')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'circle_revision' }, () => { void reload() })
      .on('system', {}, event => {
        if (!disposed && event.status === 'ok' && event.extension === 'postgres_changes') void reload()
      })
    void supabase.realtime.setAuth(session?.accessToken).then(() => {
      if (disposed) return
      channel.subscribe(status => {
        if (disposed) return
        subscribed = status === 'SUBSCRIBED'
        setSync(subscribed ? 'Live' : 'Reconnecting…')
        if (subscribed) void reload()
      })
    })
    void reload()
    const fallback = window.setInterval(() => {
      void checkAccess().then(ok => { if (ok && !disposed) void reload() })
    }, 15000)
    const online = () => { void reload() }
    const offline = () => { if (!disposed) setSync('Offline') }
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => {
      disposed = true
      clearInterval(fallback)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      void supabase.removeChannel(channel)
      for (const value of photos.values()) if (value) URL.revokeObjectURL(value)
      photos.clear()
      directory.dispose()
    }
  }, [role, userId, checkAccess, retry])

  return <>
    <div className="sync-line">
      <span aria-live="polite">{loaded ? sync : 'Loading directory…'}</span>
      {notice.message && <span role={notice.error ? 'alert' : 'status'}>{notice.message}</span>}
      {!loaded && notice.error && <button onClick={() => setRetry(value => value + 1)}>Retry</button>}
    </div>
    <main id="app" ref={surface} />
    <dialog ref={dialog} />
  </>
}

function App() {
  const [current, setCurrent] = useState<Session | null>(null)
  const [access, setAccess] = useState<Access | null>(null)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [accounts, setAccounts] = useState(false)

  const setSession = useCallback((value: Session | null) => {
    if (value?.dailyExpiresAt && Date.now() >= value.dailyExpiresAt * 1000) value = null
    session = value
    setCurrent(value)
    if (!value) {
      setAccess(null)
      setAccounts(false)
    }
    void client?.realtime.setAuth(value?.accessToken)
  }, [])

  const checkAccess = useCallback(async () => {
    if (!session) return false
    const active = session.idle.id
    try {
      const next = await rpc<Access>('circle_access')
      if (session?.idle.id !== active) return false
      if (usernameMode && !next.unlocked) {
        setSession(null)
        return false
      }
      setAccess(next)
      return next.unlocked
    } catch {
      return false
    }
  }, [setSession])

  const refresh = useCallback(async () => {
    const before = session
    const next = await sessionRequest('refresh')
    if (session !== before) return
    if (before && next && before.idle.id !== next.idle.id) return setSession(null)
    setSession(next)
    if (next) await checkAccess()
  }, [checkAccess, setSession])

  useEffect(() => {
    if (!client) {
      setNotice('Set the Supabase URL and publishable key to use Circle.')
      setBusy(false)
      return
    }
    void refresh().catch(error => setNotice(error.message)).finally(() => setBusy(false))
    const signOutOtherTab = (event: MessageEvent) => {
      if (session && event.data === session.idle.id) { setSession(null); setNotice('Signed out.') }
    }
    sessionBus?.addEventListener('message', signOutOtherTab)
    return () => sessionBus?.removeEventListener('message', signOutOtherTab)
  }, [refresh, setSession])

  useEffect(() => {
    if (!current || current.expiresAt === current.dailyExpiresAt) return
    const timer = window.setInterval(() => {
      if (Date.now() < (current.expiresAt - 60) * 1000) return
      void refresh().catch(error => setNotice(error.message))
    }, 15000)
    return () => clearInterval(timer)
  }, [current, refresh])

  useEffect(() => {
    if (!current) return
    return watchIdle(current, (previous?: string, queued_ms?: number) =>
      rpc<Idle | null>('circle_idle', previous ? { previous, queued_ms } : {}), () => {
      if (session !== current) return
      const id = current.idle.id
      try { localStorage.setItem('circle-idle:' + id, 'false') } catch { /* Storage unavailable */ }
      sessionBus?.postMessage(id)
      // Revoke only this JWT's session. A later login may own the cookie.
      void client?.rpc('circle_revoke_session').setHeader('Authorization', 'Bearer ' + current.accessToken).then(() => {})
      setSession(null)
      setBusy(false)
      setNotice(current.dailyExpiresAt && Date.now() >= current.dailyExpiresAt * 1000
        ? 'Your daily session expired. Sign in with today’s password.' : 'Session expired. Sign in again.')
    })
  }, [current, setSession])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const input = new FormData(form)
    setBusy(true)
    setNotice('')
    try {
      const key = usernameMode ? 'username' : 'email'
      setSession(await sessionRequest('login', {
        [key]: String(input.get(key)), password: String(input.get('password')),
        ...(usernameMode ? { dailyPassword: String(input.get('dailyPassword')) } : {}),
      }))
      form.reset()
      await checkAccess()
    } catch (error) {
      for (const name of ['password', 'dailyPassword']) {
        const field = form.elements.namedItem(name)
        if (field instanceof HTMLInputElement) field.value = ''
      }
      setNotice(error instanceof Error ? error.message : 'Sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setNotice('')
    try {
      const ok = await rpc<boolean>('circle_unlock', { password: new FormData(form).get('password') })
      form.reset()
      if (!ok) setNotice('Password rejected or attempt limit reached.')
      else await checkAccess()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Directory could not be unlocked.')
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    if (!session) return
    setBusy(true)
    setNotice('')
    try {
      if (Date.now() >= (session.expiresAt - 15) * 1000) await refresh()
      if (session) await sessionRequest('logout', { accessToken: session.accessToken })
      if (session) {
        localStorage.setItem('circle-idle:' + session.idle.id, 'false')
        sessionBus?.postMessage(session.idle.id)
      }
      setSession(null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Sign-out could not be confirmed.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <header><strong>◌ Circle</strong><span className="grow" />
      {access?.role === 'administrator' && access.unlocked && !accounts && <button onClick={() => setAccounts(true)}>Accounts</button>}
      {current && <button disabled={busy} onClick={() => void logout()}>Sign out</button>}
    </header>
    {notice && <p className="session-notice" role="status">{notice}</p>}
    {current && access?.role && access.unlocked ? (
      accounts && access.role === 'administrator' ? <Accounts close={() => setAccounts(false)} checkAccess={checkAccess} />
        : <Directory key={current.idle.id} role={access.role} userId={current.userId} checkAccess={checkAccess} />
    ) : <main>
      {!current || (usernameMode && !access?.unlocked) ? <form id="gate" onSubmit={event => void signIn(event)}>
        <h1>Sign in to Circle</h1>
        {usernameMode ? <>
          <p>Use your approved username, personal password, and today’s shared password. Sessions end at midnight in Shanghai.</p>
          <label>Username<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={32} /></label>
          <label>Personal password<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
          <label>Today’s shared password<input name="dailyPassword" type="password" autoComplete="off" required maxLength={256} /></label>
        </> : <>
          <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
        </>}

        <button className="primary" disabled={busy || !client}>{busy ? 'Connecting…' : 'Sign in'}</button>
      </form> : access?.role ? <form id="gate" onSubmit={event => void unlock(event)}>
        <h1>Unlock the directory</h1>
        <label>Daily password<input name="password" type="password" required maxLength={81} /></label>
        <button className="primary" disabled={busy}>Unlock</button>
      </form> : <section id="gate">
        <h1>Membership required</h1>
        <p>Ask a Circle administrator to approve your account.</p>
        <button disabled={busy} onClick={() => void checkAccess()}>Check access</button>
      </section>}
      <details className="signin-help"><summary>Sign-in help</summary><p>Circle accounts are approved by an administrator. {usernameMode
        ? 'Use your individual Supabase account password and the shared password for the current Shanghai date. Contact your Circle administrator for account recovery. After too many attempts, wait 15 minutes.'
        : 'Use the credentials you were given. If Circle prompts for a daily password, use the current Shanghai date.'}</p></details>
    </main>}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
