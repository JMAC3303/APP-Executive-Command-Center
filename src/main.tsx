import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Center, configured, db, go, Provider, show, typeName, useApp, usePrefs, useRoute, useSession, when } from './core.tsx'
import { Dashboard } from './dashboard.tsx'
import { Finance } from './scenario.tsx'
import { Activity, Assistant, Capacity, Connections, Decisions, Everything, Money, Plan, Products, Reviews, Sales, Settings, Tasks } from './pages.tsx'
import { Knowledge } from './knowledge.tsx'
import { Empty, SidePanel } from './records.tsx'
import { ENTITIES } from './entities.ts'
import './styles.css'

const PAGES: [string, string, () => ReactNode, 'finance' | 'exec' | ''][] = [['dashboard', 'Dashboard', Dashboard, ''], ['knowledge', 'Knowledge base', Knowledge, 'exec'], ['reviews', 'Agenda and reviews', Reviews, ''], ['assistant', 'Assistant', Assistant, ''], ['decisions', 'Decisions', Decisions, ''], ['tasks', 'Tasks', Tasks, ''], ['calendar', 'Calendar', Everything, ''], ['finance', 'Finance', Finance, 'finance'], ['money', 'Financial records', Money, 'finance'], ['plan', 'Official plan', Plan, 'finance'], ['sales', 'Sales and growth', Sales, ''], ['products', 'Products', Products, ''], ['capacity', 'Capacity', Capacity, 'finance'], ['activity', 'Activity', Activity, ''], ['connections', 'Connections', Connections, 'exec'], ['settings', 'Settings', Settings, '']]

function Login() {
  const [email, setEmail] = useState(''), [pw, setPw] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [forgot, setForgot] = useState(false)
  return <Center><form className="login" onSubmit={async e => { e.preventDefault(); setBusy(true); setMsg('')
    if (forgot) { await db.auth.resetPasswordForEmail(email, { redirectTo: location.origin }); setMsg('If that address has an account, a reset link is on its way.') } else { const { error } = await db.auth.signInWithPassword({ email, password: pw }); if (error) setMsg('That email and password do not match.') } setBusy(false) }}>
    <h1>LIFE OS leadership</h1><label className="fld"><span>Email</span><input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>{!forgot && <label className="fld"><span>Password</span><input type="password" autoComplete="current-password" required value={pw} onChange={e => setPw(e.target.value)} /></label>}
    {msg && <p role="alert">{msg}</p>}<button className="btn main" disabled={busy}>{forgot ? 'Send reset link' : 'Sign in'}</button><button type="button" className="link" onClick={() => { setForgot(!forgot); setMsg('') }}>{forgot ? 'Back to sign in' : 'Forgot your password?'}</button><p className="muted">Accounts are by invitation only.</p></form></Center>
}
function SetPassword({ done }: { done: () => void }) {
  const [pw, set] = useState(''), [msg, setMsg] = useState('')
  return <Center><form className="login" onSubmit={async e => { e.preventDefault(); const { error } = await db.auth.updateUser({ password: pw }); if (error) setMsg(error.message); else { history.replaceState(null, '', location.pathname); done() } }}><h1>Choose a password</h1><label className="fld"><span>New password, at least 12 characters</span><input type="password" autoComplete="new-password" minLength={12} required value={pw} onChange={e => set(e.target.value)} /></label>{msg && <p role="alert">{msg}</p>}<button className="btn main">Save password</button></form></Center>
}
function Search() {
  const app = useApp(), [q, set] = useState(''), t = q.trim().toLowerCase()
  const hits = t.length < 2 ? [] : Object.entries(ENTITIES).filter(([k]) => k !== 'capacity').flatMap(([k, e]) => app.data[k].filter(r => e.fields.some(f => r[f.k] != null && show(app, k, f.k, r[f.k]).toLowerCase().includes(t))).map(r => ({ k, r, first: String(r[e.title]).toLowerCase().includes(t) }))).sort((a, b) => Number(b.first) - Number(a.first)).slice(0, 12)
  return <div className="search" onKeyDown={e => { if (e.key === 'Escape') set('') }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setTimeout(() => set(''), 150) }}><input type="search" placeholder="Search everything" aria-label="Search everything" value={q} onChange={e => set(e.target.value)} />{t.length > 1 && <ul>{hits.map(h => <li key={h.r.id}><button onClick={() => { app.open({ table: h.k, id: h.r.id }); set('') }}>{app.nameOf(h.k, h.r.id)}<small>{typeName(h.k)}</small></button></li>)}{!hits.length && <li className="muted">Nothing found</li>}</ul>}</div>
}
function Bell() {
  const app = useApp(), [open, set] = useState(false), n = [...app.data.notifications].sort((a, b) => b.created_at.localeCompare(a.created_at)), un = n.filter(x => !x.read_at)
  const read = async (ids: string[]) => { if (ids.length) { await db.from('ecc_notifications').update({ read_at: new Date().toISOString() }).in('id', ids); app.refresh('notifications') } }
  return <div className="bell" onKeyDown={e => { if (e.key === 'Escape') set(false) }}><button className="btn" aria-expanded={open} onClick={() => set(!open)}>Alerts{un.length ? ` (${un.length})` : ''}</button>{open && <div className="pop"><div className="row"><b>Alerts</b><span className="grow" />{un.length > 0 && <button className="link" onClick={() => read(un.map(x => x.id))}>Mark all read</button>}</div>{!n.length && <Empty>No alerts yet.</Empty>}<ul className="list">{n.slice(0, 20).map(x => <li key={x.id} className={x.read_at ? '' : 'unread'}><button onClick={() => { read([x.id]); set(false); if (x.entity_type === 'plan_versions') go('plan'); else if (x.entity_type) app.open({ table: x.entity_type, id: x.entity_id }) }}><span>{x.title}<small>{when(x.created_at)}</small></span></button></li>)}</ul></div>}</div>
}
function Shell() {
  const app = useApp(), r = useRoute(), [prefs, set] = usePrefs(), [drawer, setDrawer] = useState(false), pages = PAGES.filter(p => !p[3] || app[p[3]]), page = pages.find(p => p[0] === r) ?? pages[0], C = page[2]
  useEffect(() => { document.documentElement.dataset.theme = prefs.theme; document.documentElement.dataset.density = prefs.density; document.title = `${page[1]} · LIFE OS leadership` }, [prefs.theme, prefs.density, page])
  useEffect(() => { document.querySelector('.center-pane')?.scrollTo(0, 0) }, [page])
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape' && app.target && !document.querySelector('dialog[open]') && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) app.open(null) }; addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [app])
  return <div className={'shell' + (prefs.nav ? '' : ' nonav') + (app.target ? ' withside' : '')}>
    {app.ws.is_demo && <div className="demo" role="note"><b>Demonstration.</b> Every name and number here is invented. None of it is a business result.</div>}
    <header className="top"><button className="btn" aria-label={prefs.nav ? 'Hide menu' : 'Show menu'} onClick={() => { if (innerWidth < 1000) setDrawer(!drawer); else set({ nav: !prefs.nav }) }}>Menu</button>{app.workspaces.length > 1 ? <select aria-label="Workspace" value={app.ws.id} onChange={e => app.pickWs(e.target.value)}>{app.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select> : <b className="wsname">{app.ws.name}</b>}<Search /><span className="grow" /><small className={'live ' + (app.live ? '' : 'off')}>{app.live ? 'Live' : 'Reconnecting'}</small><Bell /></header>
    <nav className={drawer ? 'open' : ''} aria-label="Pages">{pages.map(p => <a key={p[0]} href={'#/' + p[0]} aria-current={p === page ? 'page' : undefined} onClick={() => setDrawer(false)}>{p[1]}</a>)}<div className="navfoot"><label>Theme<select value={prefs.theme} onChange={e => set({ theme: e.target.value })}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label><label>Spacing<select value={prefs.density} onChange={e => set({ density: e.target.value })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label><small>{app.me.display_name}</small><button className="link" onClick={() => db.auth.signOut()}>Sign out</button></div></nav>
    {drawer && <button className="scrim" aria-label="Close menu" onClick={() => setDrawer(false)} />}
    <main className="center-pane"><Guard key={page[0] + app.ws.id}><C /></Guard></main>{app.target && <SidePanel key={app.target.table + app.target.id} />}</div>
}
class Guard extends Component<{ children: ReactNode }, { e?: Error }> { state: { e?: Error } = {}; static getDerivedStateFromError(e: Error) { return { e } } render() { return this.state.e ? <div className="page"><h1>This page stopped working</h1><p>{this.state.e.message}</p><button className="btn main" onClick={() => location.reload()}>Reload</button></div> : this.props.children } }
const qc = new QueryClient()
function App() {
  const { session, recovery, doneRecovery } = useSession()
  useEffect(() => { if (session === null) qc.clear() }, [session])
  // The host may not let us send a header against embedding, so refuse to run inside another site's page.
  if (window.top !== window.self) return <Center><p>Open this app in its own tab.</p></Center>
  if (!configured) return <Center><h1>Not set up yet</h1><p>Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, then build again. See docs/DEPLOY.md.</p></Center>
  if (session === undefined) return <Center><p role="status">Loading…</p></Center>
  if (!session) return <Login />
  if (recovery) return <SetPassword done={doneRecovery} />
  return <Provider key={session.user.id} user={session.user.id}><Shell /></Provider>
}
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><App /></QueryClientProvider></StrictMode>)
