import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { db, day, Dialog, go, money, show, todayISO, typeName, useApp, when, type Row, type Target } from './core.tsx'
import { ENTITIES, SERVICES, toneOf, type Field, type Tone } from './entities.ts'
import { addDays } from './engine/model.ts'

export const Tag = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={'tag ' + tone}>{children}</span>
export const label = (table: string, k: string, v: unknown) => ENTITIES[table].fields.find(f => f.k === k)?.options?.[String(v)] ?? String(v ?? '')
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>

// One input for every field type. Saves when you leave it or press Enter. -------------------------------
export function Input({ f, value, onSave, disabled, id, compact }: { f: Field; value: any; onSave: (v: unknown, was?: unknown) => void; disabled?: boolean; id?: string; compact?: boolean }) {
  const { data, nameOf } = useApp(), [v, set] = useState(value ?? ''), focus = useRef(false), was = useRef(value)
  useEffect(() => { if (!focus.current) set(value ?? '') }, [value])
  const p = { id, 'aria-label': compact ? f.label : undefined, disabled: disabled || f.readOnly }
  const commit = () => {
    // “was” is what the person saw when they started typing. A live update may have changed the value since.
    focus.current = false
    const n = v === '' ? null : ['num', 'money', 'pct'].includes(f.type) ? Number(v) : v
    if (typeof n === 'number' && !Number.isFinite(n)) return set(value ?? '')
    if (n === null && f.required) return set(value ?? '')
    if (String(n ?? '') !== String(was.current ?? '')) onSave(n, was.current); else set(value ?? '')
  }
  if (f.type === 'bool') return <input type="checkbox" {...p} aria-label={f.label} checked={!!value} onChange={e => onSave(e.target.checked)} />
  if (f.type === 'select') return <select {...p} value={value ?? ''} onChange={e => onSave(e.target.value || null)}>{value == null && <option value="">Choose</option>}{Object.entries(f.options!).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
  if (f.type === 'ref') return <select {...p} className={value ? '' : 'unset'} value={value ?? ''} onChange={e => onSave(e.target.value || null)}><option value="">{f.k === 'owner_id' ? 'Unassigned' : 'None'}</option>{(data[f.ref!] ?? []).filter(r => r.active !== false || r.id === value).map(r => <option key={r.id} value={r.id}>{nameOf(f.ref!, r.id)}</option>)}</select>
  const common = { ...p, value: v, onFocus: () => { if (!focus.current) was.current = value; focus.current = true }, onBlur: commit }
  if (f.type === 'long' && !compact) return <textarea {...common} rows={Math.min(8, Math.max(2, Math.ceil(String(v).length / 48)))} onChange={e => set(e.target.value)} />
  const type = f.type === 'date' ? 'date' : ['num', 'money', 'pct'].includes(f.type) ? 'number' : f.type === 'url' ? 'url' : 'text'
  return <input {...common} type={type} step="any" value={f.k === 'decided_at' ? String(v).slice(0, 10) : v} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.currentTarget.form) e.currentTarget.blur(); if (e.key === 'Escape') { set(value ?? ''); focus.current = false } }} />
}

export function useFieldSave() {
  const app = useApp()
  return async (table: string, seen: Row, k: string, v: unknown, was?: unknown) => {
    // Save against the version the person was looking at, so the server reports a conflict instead of overwriting.
    const row = was !== undefined && String(was ?? '') !== String(seen[k] ?? '') ? { ...seen, [k]: was, version: 0 } : seen
    const f = ENTITIES[table].fields.find(x => x.k === k)
    if (table === 'decisions' && k === 'status' && ['approved', 'rejected', 'implemented'].includes(String(v))) { app.open({ table, id: row.id }); app.toast('Use the approval buttons to decide'); return }
    let reason: string | undefined
    if (f?.reason && (!['targets', 'direction'].includes(table) || row.status === 'approved' || v === 'approved')) {
      const a = await app.ask({ title: `Change ${f.label.toLowerCase()}`, text: `${show(app, table, k, row[k])} becomes ${show(app, table, k, v)}.`, fields: [{ k: 'reason', label: 'Reason for the change', long: true, required: true }] })
      if (!a) { app.refresh(table); return }
      reason = a.reason
    }
    await app.save(table, row, { [k]: v }, { reason })
  }
}
export const mayWrite = (app: ReturnType<typeof useApp>, table: string, f?: Field) => app.canEdit && (!(ENTITIES[table]?.execWrite || f?.execOnly) || app.exec) && !f?.readOnly

export function NewRecord({ table, preset, onClose }: { table: string; preset?: Record<string, unknown>; onClose: () => void }) {
  // “latest” holds what was just typed, readable before React has re-rendered after a blur.
  const app = useApp(), e = ENTITIES[table], [v, set] = useState<Record<string, unknown>>({ ...e.defaults, ...preset }), latest = useRef(v), [busy, setBusy] = useState(false)
  const fs = e.fields.filter(f => !f.readOnly && !f.execOnly && !f.reason && (f.required || e.list.includes(f.k)) || f.required)
  const missing = fs.filter(f => f.required && (v[f.k] == null || v[f.k] === ''))
  const ref = useRef<HTMLFormElement>(null)
  return <Dialog title={`New ${e.one.toLowerCase()}`} onClose={onClose}><form ref={ref} onSubmit={async x => {
    x.preventDefault(); (document.activeElement as HTMLElement)?.blur()
    setTimeout(async () => { setBusy(true); const el = ref.current; if (!el) return; const r = await app.add(table, latest.current); setBusy(false); if (r) { onClose(); app.toast(`${e.one} added`); app.open({ table, id: r.id }) } })
  }}>
    {fs.map(f => <label key={f.k} className="fld"><span>{f.label}{f.required ? ' (required)' : ''}</span><Input f={{ ...f, required: false }} value={v[f.k]} onSave={n => { latest.current = { ...latest.current, [f.k]: n }; set(latest.current) }} /></label>)}
    <p className="muted">More fields open once it is added.</p>
    <div className="row end">{missing.length > 0 && <span className="muted">Needs {missing.map(m => m.label.toLowerCase()).join(', ')}</span>}<button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn main" disabled={busy}>Add {e.one.toLowerCase()}</button></div></form></Dialog>
}

/** Table, board and calendar over the same rows. */
export function Records({ table, rows, title, preset, note, views }: { table: string; rows?: Row[]; title?: string; preset?: Record<string, unknown>; note?: ReactNode; views?: string[] }) {
  const app = useApp(), e = ENTITIES[table], save = useFieldSave(), all = rows ?? app.data[table]
  const modes = views ?? ['table', ...(e.board ? ['board'] : []), ...(e.date ? ['calendar'] : [])]
  const [mode, setMode] = useState(modes[0]), [q, setQ] = useState(''), [flt, setFlt] = useState<Record<string, string>>({}), [showF, setShowF] = useState(false), [sort, setSort] = useState<[string, 1 | -1]>([e.date ?? e.title, 1]), [adding, setAdding] = useState(false)
  const now = todayISO(), F = (k: string) => e.fields.find(f => f.k === k)!
  const text = (r: Row, k: string) => show(app, table, k, r[k])
  const list = useMemo(() => all.filter(r => Object.entries(flt).every(([k, v]) => !v || (v === '_none' ? r[k] == null : v === '_late' ? r[k] && r[k] < now : v === '_week' ? r[k] >= now && r[k] <= addDays(now, 7) : v === '_open' ? !['done', 'approved', 'rejected', 'implemented', 'paid'].includes(r[k]) : String(r[k]) === v)) && (!q || e.fields.some(f => text(r, f.k).toLowerCase().includes(q.toLowerCase()))))
    .sort((a, b) => { const [k, d] = sort, x = a[k], y = b[k]; if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1; return (typeof x === 'number' ? x - y : text(a, k).localeCompare(text(b, k)) || 0) * d * 1 }), [all, flt, q, sort, now]) // eslint-disable-line
  if (e.date) list.sort((a, b) => sort[0] !== e.date ? 0 : a[e.date!] && b[e.date!] ? String(a[e.date!]).localeCompare(String(b[e.date!])) * sort[1] : 0)
  const active = Object.values(flt).filter(Boolean).length
  return <section className="records">
    <div className="bar"><h2>{title ?? e.many} <small>{list.length}{list.length !== all.length ? ` of ${all.length}` : ''}</small></h2>
      <input type="search" placeholder="Find" aria-label={`Find in ${e.many.toLowerCase()}`} value={q} onChange={x => setQ(x.target.value)} />
      {(e.filters || e.date) && <button className="btn" aria-expanded={showF} onClick={() => setShowF(!showF)}>Filter{active ? ` (${active})` : ''}</button>}
      {modes.length > 1 && <div className="seg" role="group" aria-label="View">{modes.map(m => <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m[0].toUpperCase() + m.slice(1)}</button>)}</div>}
      {mayWrite(app, table) && <button className="btn main" onClick={() => { setAdding(true) }}>Add {e.one.toLowerCase()}</button>}</div>
    {note}
    {showF && <div className="filters">{e.filters?.map(k => <label key={k}>{F(k).label}<select value={flt[k] ?? ''} onChange={x => setFlt({ ...flt, [k]: x.target.value })}><option value="">Any</option>{F(k).type === 'ref' ? <><option value="_none">{k === 'owner_id' ? 'Unassigned' : 'None'}</option>{app.data[F(k).ref!].map(r => <option key={r.id} value={r.id}>{app.nameOf(F(k).ref!, r.id)}</option>)}</> : Object.entries(F(k).options!).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></label>)}
      {e.date && <label>{F(e.date).label}<select value={flt[e.date] ?? ''} onChange={x => setFlt({ ...flt, [e.date!]: x.target.value })}><option value="">Any</option><option value="_late">Past</option><option value="_week">Next 7 days</option><option value="_none">Not set</option></select></label>}
      {active > 0 && <button className="btn" onClick={() => setFlt({})}>Clear filters</button>}</div>}
    {!list.length && mode !== 'calendar' && <Empty>{all.length ? 'Nothing matches.' : `No ${e.many.toLowerCase()} yet.`}</Empty>}
    {mode === 'table' && list.length > 0 && <div className="scroll"><table className="grid"><thead><tr>{e.list.map(k => <th key={k} aria-sort={sort[0] === k ? (sort[1] > 0 ? 'ascending' : 'descending') : undefined} className={['money', 'num', 'pct'].includes(F(k).type) ? 'n' : ''}><button onClick={() => setSort([k, sort[0] === k ? (-sort[1] as 1 | -1) : 1])}>{F(k).label}{sort[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</button></th>)}<th><span className="sr">Open</span></th></tr></thead>
      <tbody>{list.map(r => <tr key={r.id} className={app.target?.id === r.id ? 'sel' : ''}>{e.list.map(k => <td key={k} className={`t-${F(k).type} ` + (F(k).type === 'select' ? toneOf(r[k]) : late(table, r, k, now) ? 'bad' : '')}><Input compact f={F(k)} value={r[k]} disabled={!mayWrite(app, table, F(k))} onSave={(v, was) => save(table, r, k, v, was)} /></td>)}
        <td><button className="btn small" onClick={() => app.open({ table, id: r.id })} aria-label={`Open ${text(r, e.title)}`}>Open</button></td></tr>)}</tbody></table></div>}
    {mode === 'board' && <Board table={table} rows={list} />}
    {mode === 'calendar' && <Calendar table={table} rows={list} />}
    {adding && <NewRecord table={table} preset={preset} onClose={() => setAdding(false)} />}
  </section>
}
const late = (t: string, r: Row, k: string, now: string) => ENTITIES[t].date === k && r[k] && r[k] < now && !['done', 'approved', 'implemented', 'rejected', 'paid', 'cancelled', 'built', 'dropped', 'active_customer', 'lost', 'live', 'void'].includes(r.status ?? r.stage) && r.acceptance_status !== 'approved' && !['payments', 'agent_payments', 'cash_balances', 'metrics', 'reviews', 'invoices', 'expenses'].includes(t)

export function Board({ table, rows }: { table: string; rows: Row[] }) {
  const app = useApp(), e = ENTITIES[table], k = e.board!, f = e.fields.find(x => x.k === k)!, save = useFieldSave(), [over, setOver] = useState(''), now = todayISO()
  const can = mayWrite(app, table, f), amount = ['expected_monthly', 'monthly_billing', 'project_value', 'amount', 'payment_amount'].find(a => e.fields.some(x => x.k === a))
  return <div className="board">{Object.entries(f.options!).map(([s, l]) => { const c = rows.filter(r => r[k] === s), tot = amount ? c.reduce((a, r) => a + +(r[amount] ?? 0), 0) : 0
    return <section key={s} className={over === s ? 'over' : ''} aria-label={l} onDragOver={x => { if (can) { x.preventDefault(); setOver(s) } }} onDragLeave={() => setOver('')} onDrop={x => { setOver(''); const r = rows.find(i => i.id === x.dataTransfer.getData('text')); if (r && r[k] !== s) save(table, r, k, s) }}>
      <h3>{l} <small>{c.length}{tot ? ` · ${money(tot)}` : ''}</small></h3>
      {c.map(r => <article key={r.id} draggable={can} onDragStart={x => x.dataTransfer.setData('text', r.id)}>
        <button className="link" onClick={() => app.open({ table, id: r.id })}>{app.nameOf(table, r.id)}</button>
        <p className="muted">{[amount && r[amount] != null && money(+r[amount]), e.fields.some(x => x.k === 'owner_id') && (app.nameOf('people', r.owner_id) || 'Unassigned')].filter(Boolean).join(' · ')}</p>
        {e.date && r[e.date] && <p className={late(table, r, e.date, now) ? 'late' : 'muted'}>{late(table, r, e.date, now) ? 'Overdue, ' : ''}{day(r[e.date])}</p>}
        {can && <select aria-label={`Move ${app.nameOf(table, r.id)}`} value={s} onChange={x => save(table, r, k, x.target.value)}>{Object.entries(f.options!).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>}
      </article>)}</section> })}</div>
}
export function Calendar({ table, rows }: { table: string; rows: Row[] }) {
  const app = useApp(), k = ENTITIES[table].date!, now = todayISO(), [m, setM] = useState(now.slice(0, 7)), [y, mo] = m.split('-').map(Number)
  const first = new Date(y, mo - 1, 1).getDay(), count = new Date(y, mo, 0).getDate(), move = (n: number) => { const d = new Date(y, mo - 1 + n, 1); setM(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
  return <div><div className="row"><button className="btn" onClick={() => move(-1)} aria-label="Previous month">←</button><strong className="mon">{new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong><button className="btn" onClick={() => move(1)} aria-label="Next month">→</button><button className="btn" onClick={() => setM(now.slice(0, 7))}>Today</button></div>
    <div className="cal" role="list">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <b key={d} aria-hidden>{d}</b>)}{Array.from({ length: first }, (_, i) => <i key={i} aria-hidden />)}
      {Array.from({ length: count }, (_, i) => { const d = `${m}-${String(i + 1).padStart(2, '0')}`, on = rows.filter(r => r[k] === d); return <div key={d} role="listitem" className={(d === now ? 'now ' : '') + (on.length ? '' : 'blank')}><span>{i + 1}</span>{on.map(r => <button key={r.id} className={late(table, r, k, now) ? 'late' : ''} onClick={() => app.open({ table, id: r.id })}>{app.nameOf(table, r.id)}</button>)}</div> })}</div>
    {rows.some(r => !r[k]) && <p className="muted">{rows.filter(r => !r[k]).length} without a date are not on the calendar.</p>}</div>
}

// The side panel: details, discussion and history for whatever is selected -------------------------------
export function SidePanel() {
  const app = useApp(), t = app.target!, row = app.data[t.table]?.find(r => r.id === t.id), e = ENTITIES[t.table], [tab, setTab] = useState(t.tab ?? (t.field || !e ? 'talk' : 'details'))
  useEffect(() => setTab(t.tab ?? (t.field || !ENTITIES[t.table] ? 'talk' : 'details')), [t.table, t.id, t.field, t.tab])
  const count = app.data.comments.filter(c => match(c, t) && !c.resolved_at && !c.parent_id).length
  return <aside className="side" aria-label="Selected record">
    <header><div><small>{typeName(t.table)}</small><h2>{t.label ?? (row ? app.nameOf(t.table, t.id) : 'Not available')}</h2></div><button className="icon" aria-label="Close panel" onClick={() => app.open(null)}>✕</button></header>
    <div className="seg" role="group" aria-label="Panel section">{e && <button aria-pressed={tab === 'details'} onClick={() => setTab('details')}>Details</button>}<button aria-pressed={tab === 'talk'} onClick={() => setTab('talk')}>Discussion{count ? ` (${count})` : ''}</button><button aria-pressed={tab === 'history'} onClick={() => setTab('history')}>History</button></div>
    {tab === 'details' && e && (row ? <Details table={t.table} row={row} /> : <Empty>This record was deleted or you cannot see it.</Empty>)}
    {tab === 'talk' && <Discussion t={t} />}{tab === 'history' && <History t={t} />}
  </aside>
}
const match = (c: Row, t: Target) => c.entity_type === t.table && c.entity_id === t.id && (!t.field || c.field === t.field)

function Details({ table, row }: { table: string; row: Row }) {
  const app = useApp(), e = ENTITIES[table], save = useFieldSave(), docs = app.data.documents.filter(d => d.entity_type === table && d.entity_id === row.id)
  return <div className="details">
    {table === 'decisions' && <DecisionSteps d={row} />}{table === 'milestones' && <MilestoneSteps m={row} />}
    {e.fields.map(f => <div key={f.k} className="fld"><label htmlFor={'d-' + f.k}>{f.label}</label><Input id={'d-' + f.k} f={f} value={row[f.k]} disabled={!mayWrite(app, table, f)} onSave={(v, was) => save(table, row, f.k, v, was)} />
      {f.type === 'url' && row[f.k] && <a href={safe(row[f.k])} target="_blank" rel="noreferrer">Open link</a>}{f.help && <small className="muted">{f.help}</small>}</div>)}
    {table === 'products' && <Pillars product={row} />}{table === 'tasks' && <Waits task={row} />}
    {table !== 'capacity' && <><h3>Documents</h3>{docs.map(d => <div key={d.id} className="row"><a href={safe(d.url)} target="_blank" rel="noreferrer">{d.title}</a>{app.canEdit && <button className="icon" aria-label={`Remove ${d.title}`} onClick={() => app.remove('documents', d, d.title)}>✕</button>}</div>)}
      {app.canEdit && <button className="btn" onClick={async () => { const a = await app.ask({ title: 'Link a document', fields: [{ k: 'title', label: 'Name', required: true }, { k: 'url', label: 'Web address, starting with https://', required: true }] }); if (a) await app.add('documents', { entity_type: table, entity_id: row.id, ...a }) }}>Link a document</button>}</>}
    {app.exec && table !== 'capacity' && <p><button className="btn danger" onClick={async () => { if (await app.remove(table, row)) app.open(null) }}>Delete {e.one.toLowerCase()}</button></p>}
  </div>
}
export const safe = (u: string) => /^https?:\/\//i.test(u) ? u : '#'
function DecisionSteps({ d }: { d: Row }) {
  const app = useApp(), log = app.data.approvals.filter(a => a.entity_id === d.id).sort((a, b) => a.at.localeCompare(b.at))
  const act = async (action: string, a?: { title: string; k: 'p_final' | 'p_note'; label: string; value?: string }) => { let x = {}; if (a) { const r = await app.ask({ title: a.title, fields: [{ k: a.k, label: a.label, long: true, required: true, value: a.value }], ok: a.title }); if (!r) return; x = r } await app.call('ecc_decide', { p_id: d.id, p_version: d.version, p_action: action, ...x }, 'Recorded') }
  return <div className="steps"><Tag tone={toneOf(d.status)}>{label('decisions', 'status', d.status)}</Tag>
    {app.canEdit && ['proposed', 'under_discussion', 'changes_requested'].includes(d.status) && <button className="btn main" onClick={() => act('submit')}>Send for approval</button>}
    {app.exec && d.status === 'awaiting_approval' && <><button className="btn main" onClick={() => act('approve', { title: 'Approve decision', k: 'p_final', label: 'Final decision, as it should read', value: d.recommendation ?? '' })}>Approve</button><button className="btn" onClick={() => act('request_changes', { title: 'Ask for changes', k: 'p_note', label: 'What needs to change' })}>Ask for changes</button><button className="btn" onClick={() => act('reject', { title: 'Reject decision', k: 'p_note', label: 'Reason' })}>Reject</button></>}
    {app.canEdit && ['approved', 'implemented'].includes(d.status) && <button className="btn main" onClick={() => decisionTask(app, d)}>Make a task</button>}{app.exec && d.status === 'approved' && <button className="btn" onClick={() => act('implement')}>Mark as carried out</button>}
    {app.exec && ['approved', 'rejected', 'implemented'].includes(d.status) && <button className="btn" onClick={() => act('reopen', { title: 'Reopen decision', k: 'p_note', label: 'Reason' })}>Reopen</button>}
    <Approvals log={log} /></div>
}
/** Approved work becomes a task that points back to the decision. */
export async function decisionTask(app: ReturnType<typeof useApp>, d: Row) {
  const t = await app.add('tasks', { title: String(d.title).slice(0, 200), details: d.final_decision, decision_id: d.id, product_id: d.product_id, owner_id: d.owner_id, source: 'decision' })
  if (t) { app.toast('Task created'); app.open({ table: 'tasks', id: t.id }) }
}
export const VERBS: Record<string, string> = { submit: 'sent it for approval', approve: 'approved', reject: 'rejected', request_changes: 'asked for changes', implement: 'marked it carried out', reopen: 'reopened', propose: 'proposed', acceptance_approve: 'accepted the work', acceptance_reject: 'rejected the work', payment_approve: 'approved the payment', payment_reject: 'rejected the payment', payment_paid: 'marked it paid', payment_reopen: 'reopened the payment' }
export const Approvals = ({ log }: { log: Row[] }) => { const { person } = useApp(); return log.length ? <ol className="log">{log.map(a => <li key={a.id}><b>{person(a.actor)}</b> {VERBS[a.action] ?? a.action}{a.note ? `: ${a.note}` : ''} <small>{when(a.at)}</small></li>)}</ol> : null }
function MilestoneSteps({ m }: { m: Row }) {
  const app = useApp(), log = app.data.approvals.filter(a => a.entity_id === m.id).sort((a, b) => a.at.localeCompare(b.at))
  const act = async (kind: string, action: string) => { let note = null; if (action === 'reject') { const r = await app.ask({ title: 'Reject', fields: [{ k: 'n', label: 'Reason', long: true, required: true }], ok: 'Reject' }); if (!r) return; note = r.n } await app.call('ecc_review_milestone', { p_id: m.id, p_version: m.version, p_kind: kind, p_action: action, p_note: note }, 'Recorded') }
  return <div className="steps"><p>Work: <Tag tone={toneOf(m.acceptance_status)}>{label('milestones', 'acceptance_status', m.acceptance_status)}</Tag></p>
    {app.exec && m.acceptance_status !== 'approved' && <><button className="btn main" onClick={() => act('acceptance', 'approve')}>Accept the work</button>{m.dev_status === 'delivered' && <button className="btn" onClick={() => act('acceptance', 'reject')}>Reject the work</button>}</>}
    <p>Payment: <Tag tone={toneOf(m.payment_status)}>{label('milestones', 'payment_status', m.payment_status)}</Tag></p>
    {app.canEdit && m.payment_status === 'not_requested' && <button className="btn" onClick={() => app.save('milestones', m, { payment_status: 'requested' })}>Request payment</button>}
    {app.exec && m.payment_status === 'requested' && <><button className="btn main" onClick={() => act('payment', 'approve')}>Approve payment</button><button className="btn" onClick={() => act('payment', 'reject')}>Reject payment</button></>}
    {app.exec && m.payment_status === 'approved' && <button className="btn" onClick={() => act('payment', 'paid')}>Mark as paid</button>}{app.exec && m.payment_status === 'rejected' && <button className="btn" onClick={() => act('payment', 'reopen')}>Allow a new request</button>}
    <Approvals log={log} /></div>
}
export function Pillars({ product }: { product: Row }) {
  const app = useApp()
  return <><h3>Seven pillars</h3><div className="pills">{['physical', 'emotional', 'spiritual', 'mental', 'relational', 'financial', 'vocational'].map(p => { const l = app.data.product_pillars.find(x => x.product_id === product.id && x.pillar === p); return <button key={p} disabled={!app.canEdit} aria-pressed={!!l} onClick={async () => { if (l) { const { error } = await db.rpc('ecc_remove', { p_table: 'product_pillars', p_id: l.id }); if (error) app.toast(error.message, true); app.refresh('product_pillars') } else await app.add('product_pillars', { product_id: product.id, pillar: p }) }}>{p[0].toUpperCase() + p.slice(1)}{l ? (l.status === 'confirmed' ? ', confirmed' : ', proposed') : ''}</button> })}</div></>
}
function Waits({ task }: { task: Row }) {
  const app = useApp(), on = app.data.task_dependencies.filter(d => d.task_id === task.id), by = app.data.task_dependencies.filter(d => d.depends_on_id === task.id)
  return <><h3>Waits for</h3>{on.map(d => <div key={d.id} className="row"><button className="link" onClick={() => app.open({ table: 'tasks', id: d.depends_on_id })}>{app.nameOf('tasks', d.depends_on_id)}</button>{app.canEdit && <button className="icon" aria-label="Remove" onClick={async () => { const { error } = await db.rpc('ecc_remove', { p_table: 'task_dependencies', p_id: d.id }); if (error) app.toast(error.message, true); app.refresh('task_dependencies') }}>✕</button>}</div>)}
    {app.canEdit && <select aria-label="Add a task this one waits for" value="" onChange={e => app.add('task_dependencies', { task_id: task.id, depends_on_id: e.target.value })}><option value="">Add a task</option>{app.data.tasks.filter(t => t.id !== task.id && !on.some(d => d.depends_on_id === t.id)).map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>}
    {by.length > 0 && <p className="muted">Needed by: {by.map(d => app.nameOf('tasks', d.task_id)).join(', ')}</p>}</>
}

const drafts: Record<string, string> = {}
export function Discussion({ t }: { t: Target }) {
  const app = useApp(), all = app.data.comments.filter(c => match(c, t)), roots = all.filter(c => !c.parent_id).sort((a, b) => a.created_at.localeCompare(b.created_at)), [showDone, setShowDone] = useState(false)
  const done = roots.filter(r => r.resolved_at).length
  return <div className="talk"><div className="threads">{!roots.length && <Empty>No discussion yet.</Empty>}
    {roots.filter(r => showDone || !r.resolved_at).map(r => <Thread key={r.id} root={r} replies={app.data.comments.filter(c => c.parent_id === r.id).sort((a, b) => a.created_at.localeCompare(b.created_at))} t={t} />)}
    {done > 0 && <button className="link" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} {done} resolved</button>}</div>
    {app.canEdit && <Composer t={t} />}</div>
}
function Composer({ t, parent, onDone, edit }: { t: Target; parent?: string; onDone?: () => void; edit?: Row }) {
  const app = useApp(), key = edit?.id ?? parent ?? `${t.table}:${t.id}:${t.field ?? ''}`, [v, set] = useState(edit?.body ?? drafts[key] ?? ''), [busy, setBusy] = useState(false)
  useEffect(() => { set(edit?.body ?? drafts[key] ?? '') }, [key]) // eslint-disable-line
  const type = (x: string) => { set(x); drafts[key] = x }
  const send = async () => {
    if (!v.trim() || busy) return; setBusy(true)
    const mentions = app.data.members.filter(m => v.toLowerCase().includes('@' + String(m.display_name).toLowerCase())).map(m => m.user_id)
    const { error } = edit ? await db.from('ecc_comments').update({ body: v.trim(), mentions }).eq('id', edit.id) : await db.from('ecc_comments').insert({ workspace_id: app.ws.id, entity_type: t.table, entity_id: t.id, field: t.field ?? null, parent_id: parent ?? null, body: v.trim(), mentions })
    setBusy(false); if (error) return app.toast(error.message, true)
    delete drafts[key]; set(''); app.refresh('comments'); onDone?.()
  }
  return <form className="composer" onSubmit={e => { e.preventDefault(); send() }}><textarea aria-label={parent ? 'Reply' : 'Comment'} placeholder={parent ? 'Reply' : t.field ? `Comment on ${t.label}` : 'Comment'} rows={parent || edit ? 2 : 3} value={v} onChange={e => type(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } }} />
    <div className="row">{app.data.members.filter(m => m.user_id !== app.user).map(m => <button type="button" key={m.user_id} className="btn small" onClick={() => type(`${v}${v && !v.endsWith(' ') ? ' ' : ''}@${m.display_name} `)}>@{m.display_name}</button>)}<span className="grow" />{onDone && <button type="button" className="btn small" onClick={onDone}>Cancel</button>}<button className="btn main small" disabled={busy || !v.trim()}>{edit ? 'Save' : parent ? 'Reply' : 'Comment'}</button></div></form>
}
function Thread({ root, replies, t }: { root: Row; replies: Row[]; t: Target }) {
  const app = useApp(), [reply, setReply] = useState(false), [edit, setEdit] = useState('')
  const one = (c: Row) => <div key={c.id} className="cmt"><p><b>{app.person(c.author_id)}</b> <small>{when(c.created_at)}{c.edited_at ? ', edited' : ''}</small></p>{edit === c.id ? <Composer t={t} edit={c} onDone={() => setEdit('')} /> : <p className="body">{c.body}</p>}
    {c.author_id === app.user && app.canEdit && edit !== c.id && <button className="link" onClick={() => setEdit(c.id)}>Edit</button>}</div>
  const link = async (table: 'tasks' | 'decisions') => {
    const r = await app.add(table, table === 'tasks' ? { title: root.body.slice(0, 140), details: root.body, source: 'comment', comment_id: root.id, ...(t.table === 'products' ? { product_id: t.id } : t.table === 'decisions' ? { decision_id: t.id } : t.table === 'milestones' ? { milestone_id: t.id } : {}) } : { title: root.body.slice(0, 140), background: root.body, ...(t.table === 'products' ? { product_id: t.id } : {}) })
    if (r) { app.toast(table === 'tasks' ? 'Task created' : 'Decision created'); app.open({ table, id: r.id }) }
  }
  return <article className={'thread' + (root.resolved_at ? ' done' : '')}>{root.field && !t.field && <small className="muted">About {ENTITIES[t.table]?.fields.find(f => f.k === root.field)?.label ?? root.field}</small>}{one(root)}{replies.length > 0 && <div className="replies">{replies.map(one)}</div>}
    {app.canEdit && <div className="row"><button className="link" onClick={() => setReply(!reply)}>Reply</button><button className="link" onClick={() => app.call('ecc_resolve_comment', { p_id: root.id, p_resolved: !root.resolved_at })}>{root.resolved_at ? 'Open again' : 'Resolve'}</button><button className="link" onClick={() => link('tasks')}>Make a task</button><button className="link" onClick={() => link('decisions')}>Make a decision</button></div>}
    {reply && <Composer t={t} parent={root.id} onDone={() => setReply(false)} />}</article>
}

export function useAudit(t?: Target, limit = 100) {
  const app = useApp(), [rows, set] = useState<Row[] | null>(null), rec = t && app.data[t.table]?.find(r => r.id === t.id)
  useEffect(() => { let on = true; let q = db.from('ecc_audit').select('*').eq('workspace_id', app.ws.id).order('at', { ascending: false }).order('id', { ascending: false }).limit(limit); if (t) q = q.eq('entity_type', t.table).eq('entity_id', t.id); if (t?.field) q = q.eq('field', t.field); q.then(({ data, error }) => { if (!on) return; if (error) app.toast(error.message, true); set((data as Row[]) ?? []) }); return () => { on = false } }, [t?.table, t?.id, t?.field, rec?.version, app.ws.id, limit, t ? 0 : app.data.tasks, t ? 0 : app.data.scenarios, t ? 0 : app.data.decisions, t ? 0 : app.data.ideas, t ? 0 : app.data.direction, t ? 0 : app.data.connections, t ? 0 : app.data.documents]) // eslint-disable-line
  return rows
}
export function History({ t }: { t: Target }) { const rows = useAudit(t); return rows == null ? <p>Loading…</p> : !rows.length ? <Empty>No changes yet.</Empty> : <ChangeList rows={rows} /> }
const NAMES: Record<string, string> = { config: 'setting', enabled: 'switch', approved_by: 'Approved by', comment: 'a comment', discussion: 'the discussion' }
export function ChangeList({ rows, names }: { rows: Row[]; names?: boolean }) {
  const app = useApp()
  return <ol className="log">{rows.map(a => { if (a.action === 'imported') return <Imported key={a.id} a={a} />; const f = ENTITIES[a.entity_type]?.fields.find(x => x.k === a.field)?.label ?? NAMES[a.field] ?? String(a.field ?? '').replaceAll('_', ' '), plain = a.old_value?.title ?? a.new_value?.title, about = names && a.entity_type === 'connections' ? SERVICES[a.reason] ?? 'Connections' : null
    return <li key={a.id}><b>{app.person(a.actor)}</b> {a.action === 'updated' ? <>changed {f} from <q>{show(app, a.entity_type, a.field, a.old_value)}</q> to <q>{show(app, a.entity_type, a.field, a.new_value)}</q></> : `${a.action === 'created' ? 'added' : 'deleted'}${names ? '' : ' it'}`}
      {names && <> {a.action === 'updated' && 'in '}{about ?? (ENTITIES[a.entity_type] && app.data[a.entity_type]?.some(r => r.id === a.entity_id) ? <button className="link" onClick={() => app.open({ table: a.entity_type, id: a.entity_id })}>{app.nameOf(a.entity_type, a.entity_id)}</button> : `${typeName(a.entity_type).toLowerCase()}${plain ? ` “${plain}”` : ''}`)}</>}
      {a.reason && a.entity_type !== 'connections' && <p className="reason">Reason: {a.reason}</p>} <small>{when(a.at)}</small></li> })}</ol>
}
/** Changes, comments and approvals in one list. Comments and approvals keep their own tables. */
export function ActivityLog({ audit, more, who }: { audit: Row[]; more: boolean; who: string }) {
  const app = useApp(), from = more ? audit.at(-1)!.at : '', name = (t: string, id: string) => (app.data[t]?.some(r => r.id === id) ? app.nameOf(t, id) : '') || typeName(t).toLowerCase()
  const open = (t: string, id: string) => t === 'plan_versions' ? go('plan') : app.open({ table: t, id, label: app.data[t] ? undefined : typeName(t) })
  const all = [...audit.map(a => ({ key: 'a' + a.id, at: a.at as string, actor: a.actor as string | null, imported: a.action === 'imported' || ['csv'].includes(a.new_value?.source), el: <ChangeList rows={[a]} names /> })),
    ...app.data.comments.map(c => ({ key: c.id, at: c.created_at as string, actor: c.author_id as string, imported: false, el: <ol className="log"><li><b>{app.person(c.author_id)}</b> {c.parent_id ? 'replied' : 'commented'} on <button className="link" onClick={() => open(c.entity_type, c.entity_id)}>{name(c.entity_type, c.entity_id)}</button><p>{c.body}</p><small>{when(c.created_at)}</small></li></ol> })),
    ...app.data.approvals.map(p => ({ key: p.id, at: p.at as string, actor: p.actor as string, imported: false, el: <ol className="log"><li><b>{app.person(p.actor)}</b> {VERBS[p.action] ?? p.action} <button className="link" onClick={() => open(p.entity_type, p.entity_id)}>{name(p.entity_type, p.entity_id)}</button>{p.note && <p>{p.note}</p>}<small>{when(p.at)}</small></li></ol> }))]
    .filter(x => x.at >= from && (!who || (who === 'imports' ? x.imported : x.actor === who))).sort((a, b) => b.at.localeCompare(a.at))
  return all.length ? <div className="activity">{all.map(x => <div key={x.key}>{x.el}</div>)}</div> : <Empty>Nothing here yet.</Empty>
}
function Imported({ a }: { a: Row }) {
  const app = useApp(), v = a.new_value, n = [v.new && `${v.new} new`, v.changed && `${v.changed} changed`].filter(Boolean).join(', ')
  return <li><b>{a.actor ? app.person(a.actor) : 'Automatic sync'}</b> brought in from {SERVICES[v.provider] ?? v.provider}: {n}<p className="reason">{v.titles.join(', ')}{v.new + v.changed > v.titles.length ? ', and more' : ''}</p><small>{when(a.at)}</small></li>
}
export const openRow = (app: ReturnType<typeof useApp>, table: string, id?: string) => {
  const page: Record<string, string> = { cash_balances: 'finance', scenarios: 'finance', capacity: 'capacity', targets: 'sales', connections: 'connections', plan_versions: 'plan' }
  if (page[table]) go(page[table]); else if (id) app.open({ table, id })
}
