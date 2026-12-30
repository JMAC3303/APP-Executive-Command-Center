import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient, type Session } from '@supabase/supabase-js'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { ENTITIES, EXTRA_NAMES, TABLES } from './entities.ts'
import type { Data, Row } from './engine/facts.ts'

const url = import.meta.env.VITE_SUPABASE_URL as string, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string
export const configured = !!url && !!key
export const db = createClient(url || 'http://localhost', key || 'missing')
export type { Row, Data }

// Dates and numbers -----------------------------------------------------------------------------
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const money = (v: number | null | undefined, cents = false) => v == null ? 'Missing' : (v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', cents ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: Math.abs(v) < 100 && v % 1 ? 2 : 0 })
export const short = (v: number) => (v < 0 ? '−' : '') + '$' + (Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e4 ? Math.round(Math.abs(v) / 1e3) + 'K' : Math.round(Math.abs(v)).toLocaleString('en-US'))
export const day = (d?: string | null) => d ? new Date(d.length > 10 ? d : d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''
export const when = (d: string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// Sign-in ----------------------------------------------------------------------------------------
export function useSession() {
  const [s, set] = useState<Session | null | undefined>(undefined), [recovery, setRecovery] = useState(/type=(invite|recovery)/.test(location.hash))
  useEffect(() => {
    db.auth.getSession().then(r => set(r.data.session))
    const { data } = db.auth.onAuthStateChange((e, n) => { set(n); if (e === 'PASSWORD_RECOVERY') setRecovery(true) })
    return () => data.subscription.unsubscribe()
  }, [])
  return { session: s, recovery, doneRecovery: () => setRecovery(false) }
}

// Workspace context --------------------------------------------------------------------------------
export interface Target { table: string; id: string; field?: string; label?: string; tab?: string }
export interface Ask { title: string; text?: string; fields?: { k: string; label: string; long?: boolean; required?: boolean; value?: string }[]; ok?: string; danger?: boolean }
interface Ctx {
  ws: Row; workspaces: Row[]; pickWs: (id: string) => void; me: Row; user: string; data: Data; finance: boolean; exec: boolean; canEdit: boolean
  save: (table: string, row: Row, patch: Record<string, unknown>, opts?: { reason?: string }) => Promise<Row | null>
  add: (table: string, row: Record<string, unknown>) => Promise<Row | null>
  remove: (table: string, row: Row, name?: string) => Promise<boolean>
  call: (fn: string, args: Record<string, unknown>, ok?: string) => Promise<boolean>
  refresh: (table?: string) => void; toast: (m: string, bad?: boolean) => void
  ask: (a: Ask) => Promise<Record<string, string> | null>
  target: Target | null; open: (t: Target | null) => void; live: boolean
  nameOf: (table: string, id?: string | null) => string; person: (uid?: string | null) => string
}
const C = createContext<Ctx>(null!)
export const useApp = () => useContext(C)

async function loadAll(table: string, ws: string): Promise<Row[]> {
  const rows: Row[] = []
  const orderBy = ({ members: 'user_id', scenarios: 'sort', products: 'sort', targets: 'sort' } as Record<string, string>)[table] ?? 'id'
  for (let from = 0; ; from += 1000) {
    let q = db.from('ecc_' + table).select('*').eq('workspace_id', ws).order(orderBy)
    if (orderBy !== 'id' && table !== 'members') q = q.order('id')
    const { data, error } = await q.range(from, from + 999)
    if (error) throw error
    rows.push(...(data as Row[]))
    if (data.length < 1000) return rows
  }
}

export function Provider({ user, children }: { user: string; children: ReactNode }) {
  const qc = useQueryClient()
  const [workspaces, setWorkspaces] = useState<Row[] | null>(null), [wsId, setWsId] = useState(''), [fatal, setFatal] = useState('')
  const [toasts, setToasts] = useState<{ id: number; m: string; bad: boolean }[]>([]), [asking, setAsking] = useState<(Ask & { done: (v: Record<string, string> | null) => void }) | null>(null)
  const [conflict, setConflict] = useState<{ table: string; mine: Record<string, unknown>; theirs: Row; done: (keep: boolean) => void } | null>(null)
  const [target, setTarget] = useState<Target | null>(null), [live, setLive] = useState(false)
  const toast = useCallback((m: string, bad = false) => { const id = Math.random(); setToasts(t => [...t.slice(-2), { id, m, bad }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), bad ? 9000 : 4000) }, [])
  const loadWs = useCallback(async () => {
    const { data, error } = await db.from('ecc_workspaces').select('*').order('is_demo').order('created_at')
    if (error) return setFatal(error.message)
    setWorkspaces(data as Row[]); setWsId(i => data.some(w => w.id === i) ? i : data[0]?.id ?? '')
  }, [])
  useEffect(() => { db.rpc('ecc_accept_invites').then(loadWs) }, [loadWs])

  const results = useQueries({ queries: wsId ? TABLES.map(t => ({ queryKey: ['ecc', wsId, t], queryFn: () => loadAll(t, wsId), staleTime: 60_000, refetchOnWindowFocus: true, retry: 1 })) : [] })
  const failed = results.find(r => r.error && !r.data), ready = results.length > 0 && results.every(r => r.data)
  const stamp = results.map(r => r.dataUpdatedAt).join()
  const data = useMemo(() => Object.fromEntries(TABLES.map((t, i) => [t, (results[i]?.data as Row[]) ?? []])) as Data, [stamp, wsId]) // eslint-disable-line
  const refresh = useCallback((t?: string) => { qc.invalidateQueries({ queryKey: t ? ['ecc', wsId, t] : ['ecc', wsId] }) }, [qc, wsId])

  useEffect(() => {
    if (!wsId) return
    let ch = db.channel('ecc-' + wsId), first = true
    for (const t of TABLES) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'ecc_' + t }, () => refresh(t))
    ch = ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ecc_workspaces' }, () => { loadWs() })
    ch.subscribe(s => { setLive(s === 'SUBSCRIBED'); if (s === 'SUBSCRIBED') { if (!first) refresh(); first = false } })
    return () => { db.removeChannel(ch) }
  }, [wsId, refresh, loadWs])

  const ws = workspaces?.find(w => w.id === wsId), me = data.members.find(m => m.user_id === user)
  const ask = useCallback((a: Ask) => new Promise<Record<string, string> | null>(done => setAsking({ ...a, done: v => { setAsking(null); done(v) } })), [])

  if (fatal || failed) return <Center><h1>The workspace could not load</h1><p>{fatal || String((failed!.error as Error).message)}</p><button className="btn main" onClick={() => location.reload()}>Try again</button></Center>
  if (workspaces?.length === 0) return <Center><h1>No workspace yet</h1><p>This account has not been added to a workspace. Ask an executive to invite the email address you signed in with.</p><button className="btn" onClick={() => db.auth.signOut()}>Sign out</button></Center>
  if (!ws || !ready || !me) return <Center><p role="status">Loading your workspace…</p></Center>

  const put = (table: string, row: Row) => qc.setQueryData<Row[]>(['ecc', wsId, table], r => r ? (r.some(x => x.id === row.id) ? r.map(x => x.id === row.id ? row : x) : [...r, row]) : r)
  const canEdit = me.role !== 'viewer'
  const ctx: Ctx = {
    ws, workspaces: workspaces!, pickWs: id => { setTarget(null); setWsId(id) }, me, user, data, exec: me.role === 'executive', finance: me.role === 'executive' || me.can_view_finance, canEdit, refresh, toast, ask, target, open: setTarget, live,
    save: async (table, row, patch, opts) => {
      const attempt = async (version: number): Promise<Row | null> => {
        const { data: r, error } = await db.rpc('ecc_save', { p_table: table, p_id: row.id, p_version: version, p_patch: patch, p_reason: opts?.reason ?? null })
        if (!error) { put(table, r); if (table !== 'layouts') toast('Saved'); return r }
        let theirs: Row | null = null
        if (error.code === 'PT409') try { theirs = JSON.parse(error.details) } catch { /* an ordinary message */ }
        if (!theirs) { toast(error.message, true); return null }
        put(table, theirs)
        // Someone changed other fields only: both edits can stand.
        const clash = Object.keys(patch).some(k => k === 'assumptions'
          ? Object.keys(patch.assumptions as object).some(a => JSON.stringify(theirs!.assumptions[a]) !== JSON.stringify(row.assumptions?.[a]))
          : JSON.stringify(theirs![k]) !== JSON.stringify(row[k]))
        if (!clash) return attempt(theirs.version)
        const mine = await new Promise<boolean>(done => setConflict({ table, mine: patch, theirs: theirs!, done: v => { setConflict(null); done(v) } }))
        return mine ? attempt(theirs.version) : null
      }
      return attempt(row.version)
    },
    add: async (table, row) => {
      const { data: r, error } = await db.from('ecc_' + table).insert({ workspace_id: wsId, ...row }).select().single()
      if (error) { toast(error.code === '42501' ? 'You do not have permission to add this' : error.code === '23505' ? 'That already exists' : error.message, true); return null }
      put(table, r as Row); return r as Row
    },
    remove: async (table, row, name) => {
      const label = name ?? String(row[ENTITIES[table]?.title ?? 'title'] ?? 'this')
      if (!await ask({ title: `Delete ${label}?`, text: 'The history keeps a copy of what was deleted.', ok: 'Delete', danger: true })) return false
      const { error } = await db.rpc('ecc_remove', { p_table: table, p_id: row.id })
      if (error) { toast(error.message, true); return false }
      qc.setQueryData<Row[]>(['ecc', wsId, table], r => r?.filter(x => x.id !== row.id)); toast('Deleted'); return true
    },
    call: async (fn, args, ok) => { const { error } = await db.rpc(fn, args); if (error) toast(error.message, true); else if (ok) toast(ok); refresh(); return !error },
    nameOf: (table, id) => { if (!id) return ''; const r = data[table]?.find(x => x.id === id); return r ? String(r[ENTITIES[table]?.title ?? 'name'] ?? r.name ?? r.title ?? 'Untitled') || 'Untitled' : 'Removed' },
    person: uid => uid ? data.members.find(m => m.user_id === uid)?.display_name ?? 'Former member' : 'Import or system',
  }
  return <C.Provider value={ctx}>
    {children}
    {asking && <AskDialog a={asking} />}
    {conflict && <Dialog title="Someone else changed this" onClose={() => conflict.done(false)}>
      <p>{ctx.person(conflict.theirs.updated_by)} saved a change while you were editing. Pick which version to keep.</p>
      <table className="plain"><thead><tr><th>Field</th><th>Saved now</th><th>Yours</th></tr></thead><tbody>
        {Object.entries(conflict.mine.assumptions ? conflict.mine.assumptions as object : conflict.mine).map(([k, v]) => <tr key={k}><td>{ENTITIES[conflict.table]?.fields.find(f => f.k === k)?.label ?? k}</td>
          <td>{show(ctx, conflict.table, k, conflict.mine.assumptions ? conflict.theirs.assumptions[k] : conflict.theirs[k])}</td><td>{show(ctx, conflict.table, k, v)}</td></tr>)}</tbody></table>
      <div className="row end"><button className="btn" onClick={() => conflict.done(false)}>Keep the saved version</button><button className="btn main" onClick={() => conflict.done(true)}>Save mine instead</button></div>
    </Dialog>}
    <div className="toasts" role="status" aria-live="polite">{toasts.map(t => <div key={t.id} className={'toast' + (t.bad ? ' bad' : '')}>{t.m}</div>)}</div>
  </C.Provider>
}

/** A stored value as people read it. */
export function show(app: Pick<Ctx, 'nameOf' | 'person'>, table: string, k: string, v: unknown): string {
  const f = ENTITIES[table]?.fields.find(x => x.k === k)
  if (v == null || v === '') return 'Empty'
  if (f?.type === 'ref') return app.nameOf(f.ref!, String(v))
  if (f?.type === 'select') return f.options![String(v)] ?? String(v)
  if (f?.type === 'money') return money(+(v as number))
  if (f?.type === 'pct') return v + '%'
  if (f?.type === 'date') return day(String(v))
  if (k === 'config') return Object.values(v as object).filter(Boolean).join(', ') || 'Empty'
  if (Array.isArray(v)) return v.map(x => typeof x === 'object' ? '…' : x).join(', ')
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (/_by$|user_id/.test(k)) return app.person(String(v))
  return typeof v === 'object' ? 'Details' : String(v)
}
export const typeName = (t: string) => ENTITIES[t]?.one ?? EXTRA_NAMES[t] ?? t

export const Center = ({ children }: { children: ReactNode }) => <main className="center">{children}</main>
export function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const r = useRef<HTMLDialogElement>(null)
  useEffect(() => { r.current?.showModal() }, [])
  return <dialog ref={r} className={wide ? 'wide' : ''} aria-label={title} onCancel={e => { e.preventDefault(); onClose() }}>
    <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}>✕</button></header><div className="dbody">{children}</div></dialog>
}
function AskDialog({ a }: { a: Ask & { done: (v: Record<string, string> | null) => void } }) {
  const [v, set] = useState<Record<string, string>>(Object.fromEntries((a.fields ?? []).map(f => [f.k, f.value ?? ''])))
  return <Dialog title={a.title} onClose={() => a.done(null)}><form onSubmit={e => { e.preventDefault(); a.done(v) }}>
    {a.text && <p>{a.text}</p>}
    {a.fields?.map((f, i) => <label key={f.k} className="fld"><span>{f.label}</span>{f.long ? <textarea autoFocus={!i} required={f.required} rows={4} value={v[f.k]} onChange={e => set({ ...v, [f.k]: e.target.value })} /> : <input autoFocus={!i} required={f.required} value={v[f.k]} onChange={e => set({ ...v, [f.k]: e.target.value })} />}</label>)}
    <div className="row end"><button type="button" className="btn" onClick={() => a.done(null)}>Cancel</button><button className={'btn ' + (a.danger ? 'danger' : 'main')}>{a.ok ?? 'Save'}</button></div></form></Dialog>
}

/** Work kept on the server for this person: pane sizes, dashboard layout, density. */
export function useLayoutRow(shared: boolean) { const { data, user } = useApp(); return data.layouts.find(l => shared ? !l.user_id : l.user_id === user) ?? null }
export function usePrefs() {
  const app = useApp(), row = useLayoutRow(false), [local, setLocal] = useState<Row | null>(null)
  const prefs = { nav: true, density: 'comfortable', theme: 'system', ...(row?.prefs ?? {}), ...local } as Record<string, any>
  const set = async (p: Record<string, unknown>) => { setLocal(l => ({ ...(l ?? {}), ...p }) as Row); const next = { ...(row?.prefs ?? {}), ...p }; if (row) await app.save('layouts', row, { prefs: next }); else await app.add('layouts', { user_id: app.user, layout: [], prefs: next }) }
  return [prefs, set] as const
}
export function useRoute() {
  const get = () => location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard'
  const [r, set] = useState(get)
  useEffect(() => { const f = () => set(get()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  return r
}
export const go = (r: string) => { location.hash = '/' + r }
