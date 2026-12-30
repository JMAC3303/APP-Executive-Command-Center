import { useState } from 'react'
import { money, useApp, type Row } from './core.tsx'
import { Chart } from './chart.tsx'
import { Empty, Tag } from './records.tsx'
import { COST_LABELS, GENERAL_FIELDS, MONTHS, quarters, runModel, STREAM_FIELDS, streamsOf, STRESS_TESTS, sum, today, type Assumptions, type CostKey, type FieldDef, type Value } from './engine/model.ts'

export const useScenarios = () => useApp().data.scenarios
/** The chosen scenario, or the first in the list. */
export const pick = (s: Row[], id?: string) => s.find(x => x.id === id) ?? s[0]
export const yearOf = (s?: Row) => Number(s?.assumptions?.year) || new Date().getFullYear() + 1

// Unsaved edits survive moving between pages.
const drafts: Record<string, Assumptions> = {}
// What each number was when the edit began, so a colleague's later change is reported and not overwritten.
const began: Record<string, Assumptions> = {}
addEventListener('beforeunload', e => { if (Object.values(drafts).some(d => Object.keys(d).length)) e.preventDefault() })

function Num({ f, value, onChange, id }: { f: FieldDef; value: Value; onChange: (v: Value) => void; id: string }) {
  if (f.unit === 'monthly' || f.unit === 'monthlyMoney') { const a = Array.isArray(value) ? value : Array(12).fill(0); return <div className="months" role="group" aria-label={f.label}>{MONTHS.map((m, i) => <label key={m}>{m}<input type="number" min={0} step="any" value={a[i] ?? 0} onChange={e => { const n = [...a]; n[i] = Number(e.target.value) || 0; onChange(n) }} /></label>)}</div> }
  if (f.unit === 'yesno') return <select id={id} value={String(value ?? '')} onChange={e => onChange(e.target.value || null)}><option value="">Not confirmed</option><option value="yes">Yes, already included</option><option value="no">No, it is extra</option></select>
  if (f.unit === 'month') return <select id={id} value={Number(value) || 1} onChange={e => onChange(Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
  return <input id={id} type="number" min={0} step="any" placeholder={f.nullable ? 'Missing' : '0'} value={value == null ? '' : String(value)} onChange={e => onChange(e.target.value === '' ? (f.nullable ? null : 0) : Number(e.target.value))} />
}
const UNIT: Record<string, string> = { money: '$', pct: '%', months: 'months', days: 'days', count: '' }

export function Finance() {
  const app = useApp(), all = useScenarios(), [sid, setSid] = useState(''), [tab, setTab] = useState('plan'), [, redraw] = useState(0)
  const s = pick(all, sid)
  if (!s) return <div className="page"><h1>Finance</h1><Empty>No scenario has been imported yet.</Empty></div>
  const d = drafts[s.id] ?? {}, a: Assumptions = { ...s.assumptions, ...d }, n = Object.keys(d).length, r = runModel(a), t = today(a)
  const set = (k: string, v: Value) => { const next = { ...(drafts[s.id] ?? {}) }; if (!(k in next)) began[s.id] = { ...began[s.id], [k]: s.assumptions[k] }; if (JSON.stringify(s.assumptions[k] ?? null) === JSON.stringify(v)) delete next[k]; else next[k] = v; drafts[s.id] = next; redraw(x => x + 1) }
  const saveAll = async () => { const x = await app.ask({ title: `Save ${n} change${n > 1 ? 's' : ''} to ${s.name}`, fields: [{ k: 'reason', label: 'Reason for the change', long: true, required: true }] }); if (x && await app.save('scenarios', { ...s, version: Object.keys(d).some(k => JSON.stringify(began[s.id]?.[k]) !== JSON.stringify(s.assumptions[k])) ? 0 : s.version, assumptions: { ...s.assumptions, ...began[s.id] } }, { assumptions: d }, { reason: x.reason })) { delete drafts[s.id]; delete began[s.id]; redraw(v => v + 1) } }
  const copy = async () => { const x = await app.ask({ title: 'Copy scenario', fields: [{ k: 'name', label: 'Name', required: true, value: s.name + ' copy' }] }); if (x) { const c = await app.add('scenarios', { name: x.name, kind: 'custom', notes: `Copied from ${s.name}`, assumptions: a, sort: 50 }); if (c) setSid(c.id) } }
  return <div className="page"><div className="bar"><h1>Finance</h1><label>Scenario <select value={s.id} onChange={e => setSid(e.target.value)}>{all.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <div className="seg" role="group" aria-label="Finance section">{[['plan', 'Forecast'], ['edit', 'Assumptions'], ['compare', 'Compare'], ['stress', 'Stress tests']].map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
    {app.exec && <button className="btn" onClick={copy}>Copy scenario</button>}<button className="btn" onClick={() => app.open({ table: 'scenarios', id: s.id, label: s.name })}>Discuss</button></div>
    <p className="notice"><Tag tone="none">Forecast, not results</Tag> {s.notes}</p>
    {n > 0 && <div className="savebar" role="status"><b>{n} unsaved change{n > 1 ? 's' : ''}</b> The numbers below already include them.<span className="grow" /><button className="btn" onClick={() => { delete drafts[s.id]; delete began[s.id]; redraw(x => x + 1) }}>Discard</button>{app.exec && <button className="btn main" onClick={saveAll}>Save changes</button>}</div>}
    {tab === 'plan' && <Forecast a={a} />}
    {tab === 'edit' && <>
      <div className="figs"><Mini l="Billing for the year" v={r.total.billing} /><Mini l="Costs" v={r.total.cost} /><Mini l="Balance" v={r.total.balance} signed /><Mini l="Most cash needed" v={r.cashNeeded} /><Mini l="Gap today, per month" v={t.gap} /><Mini l="Gap after planned software cost" v={t.gapAfter} /></div>
      {GENERAL_FIELDS.map(g => <details key={g.title} open><summary>{g.title}</summary><div className="assume">{g.fields.map(f => row(f, f.key))}</div></details>)}
      {streamsOf(a).map(st => <details key={st.key}><summary>{st.label} <small>{money(r.streams.find(x => x.key === st.key)!.billingTotal)} in the year</small></summary><div className="assume">{STREAM_FIELDS.filter(f => !f.kinds || f.kinds.includes(st.kind)).map(f => row(f, `${st.key}.${f.key}`, st.label))}</div></details>)}
      {app.exec && <button className="btn" onClick={async () => { const x = await app.ask({ title: 'Add a revenue stream', text: 'It starts at zero, so nothing changes until you enter a price and new customers.', fields: [{ k: 'name', label: 'Name', required: true }] }); if (!x) return; const k = 'x' + x.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) + Date.now().toString(36).slice(-3); for (const [f, v] of Object.entries({ kind: 'saas', label: x.name, price: 0, adds: Array(12).fill(0), factor: 100, delay: 0, churn: 0, lag: 0, software: 0, support: 0, account_cost: 0, commission: 0 })) set(`${k}.${f}`, v) }}>Add a revenue stream</button>}</>}
    {tab === 'compare' && <Compare list={all.map(x => ({ id: x.id, name: x.name, a: { ...x.assumptions, ...(drafts[x.id] ?? {}) } }))} />}
    {tab === 'stress' && <Stress a={a} name={s.name} />}
  </div>
  function row(f: FieldDef, k: string, group?: string) {
    const talk = app.data.comments.filter(c => c.entity_type === 'scenarios' && c.entity_id === s!.id && c.field === k && !c.resolved_at).length
    return <div key={k} className={'arow' + (k in d ? ' changed' : '') + (f.unit.startsWith('monthly') ? ' wide' : '')}><label htmlFor={k}>{f.label}{f.help && <small>{f.help}</small>}</label><div className="ctl">{f.unit === 'money' && <span>$</span>}<fieldset disabled={!app.exec}><Num id={k} f={f} value={a[k] ?? null} onChange={v => set(k, v)} /></fieldset>{UNIT[f.unit] && f.unit !== 'money' && <span>{UNIT[f.unit]}</span>}</div>
      <button className="link" onClick={() => app.open({ table: 'scenarios', id: s!.id, field: k, label: `${group ? group + ': ' : ''}${f.label}` })}>Discuss{talk ? ` (${talk})` : ''}</button></div>
  }
}
export const Mini = ({ l, v, signed, text, note, kind }: { l: string; v?: number | null; signed?: boolean; text?: string; note?: string; kind?: string }) => <div className={'mini' + (v == null && !text ? ' missing' : signed && v! < 0 ? ' neg' : '')}><span>{l}{kind && <em>{kind}</em>}</span><b>{text ?? money(v)}</b>{note && <small>{note}</small>}</div>

export function Forecast({ a, brief }: { a: Assumptions; brief?: boolean }) {
  const r = runModel(a), founder = { missing: 'Founder pay is missing, so balance is shown before it.', unconfirmed: 'Founder pay is entered but not confirmed as inside or outside payroll, so it is not counted yet.', in_payroll: 'Founder pay is already inside payroll.', added: 'Founder pay is counted on top of payroll.' }[r.founder.status]
  if (brief) return <Chart title="Billing and costs by month" labels={MONTHS} series={[{ name: 'Billing', values: r.billing, slot: 1 }, { name: 'Costs', values: r.cost, slot: 2 }]} />
  const rows = (t: string, list: [string, number[]][], total: number[], cls = '') => <><tr className="head"><th colSpan={18}>{t}</th></tr>{list.map(([l, v]) => <tr key={l}><th>{l}</th>{v.map((x, i) => <td key={i} className="n">{Math.round(x).toLocaleString('en-US')}</td>)}{quarters(v).map((q, i) => <td key={'q' + i} className="n q">{Math.round(q).toLocaleString('en-US')}</td>)}<td className="n q">{Math.round(sum(v)).toLocaleString('en-US')}</td></tr>)}<tr className={'tot ' + cls}><th>Total</th>{total.map((x, i) => <td key={i} className="n">{Math.round(x).toLocaleString('en-US')}</td>)}{quarters(total).map((q, i) => <td key={'q' + i} className="n q">{Math.round(q).toLocaleString('en-US')}</td>)}<td className="n q">{Math.round(sum(total)).toLocaleString('en-US')}</td></tr></>
  return <>
    <div className="figs"><Mini l="Billing for the year" v={r.total.billing} /><Mini l="Costs" v={r.total.cost} /><Mini l="Balance" v={r.total.balance} signed note={r.founder.status === 'added' || r.founder.status === 'in_payroll' ? undefined : 'Before founder pay'} /><Mini l="December recurring billing" v={r.recurring[11]} /><Mini l="Opening cash" v={(a['cash.opening'] as number | null) ?? null} note={a['cash.opening'] == null ? 'Leadership needs to supply this' : undefined} /><Mini l="Cash needed to stay above reserve" v={r.cashNeeded} note={`Lowest point is ${MONTHS[r.lowest.month]}`} />
      <Mini l="Cash runs out" text={r.cash == null ? 'Unknown' : r.runwayMonth == null ? 'Not in this year' : MONTHS[r.runwayMonth]} note={r.cash == null ? 'Needs opening cash' : undefined} /><Mini l="Still owed to us in December" v={r.total.owedAtYearEnd} /></div>
    <p className="muted">{founder}</p>
    <div className="two"><section><h2>Billing and costs</h2><Forecast a={a} brief /></section><section><h2>{r.cash ? 'Cash balance' : 'Change in cash since 1 January'}</h2><Chart title="Cash by month" labels={MONTHS} series={[{ name: r.cash ? 'Cash' : 'Change in cash', values: r.cash ?? r.cashChange.map((_, i) => sum(r.cashChange.slice(0, i + 1))), slot: 3 }]} mark={r.cash && a['cash.reserve'] ? { value: +a['cash.reserve']!, label: `Reserve ${money(+a['cash.reserve']!)}` } : undefined} /></section></div>
    <h2>Month by month</h2><div className="scroll"><table className="plain fin"><thead><tr><th />{MONTHS.map(m => <th key={m} className="n">{m}</th>)}{[1, 2, 3, 4].map(q => <th key={q} className="n">Q{q}</th>)}<th className="n">Year</th></tr></thead><tbody>
      {rows('Billing', [['Existing accounts', r.existing], ...r.streams.map(s => [s.label, s.billing] as [string, number[]])], r.billing)}
      {rows('Costs', (Object.keys(COST_LABELS) as CostKey[]).filter(k => sum(r.costs[k])).map(k => [COST_LABELS[k], r.costs[k]]), r.cost)}
      {rows('Cash', [['Cash collected', r.collected], ['Costs paid', r.cost.map(c => -c)]], r.cashChange)}
      <tr className="head"><th colSpan={18}>Active accounts at month end</th></tr>{r.streams.filter(s => s.kind !== 'share').map(s => <tr key={s.key}><th>{s.label}</th>{s.active.map((x, i) => <td key={i} className="n">{Math.round(x * 10) / 10}</td>)}<td colSpan={5} /></tr>)}
    </tbody></table></div>
    <h2>Profit by product or service</h2><Profit a={a} /></>
}
export function Profit({ a }: { a: Assumptions }) {
  const r = runModel(a)
  return <div className="scroll"><table className="plain"><thead><tr><th>Product or service</th><th className="n">Billing</th><th className="n">Its own costs</th><th className="n">Left over</th><th className="n">Margin</th></tr></thead><tbody>{r.streams.map(s => <tr key={s.key}><th>{s.label}</th><td className="n">{money(s.billingTotal)}</td><td className="n">{money(s.costTotal)}</td><td className="n">{money(s.contribution)}</td><td className="n">{s.billingTotal ? Math.round(s.contribution / s.billingTotal * 100) + '%' : 'None'}</td></tr>)}</tbody></table><p className="muted">Forecast. Payroll, base software, development and other shared costs are not split between products.</p></div>
}
export function Compare({ list }: { list: { id: string; name: string; a: Assumptions }[] }) {
  const runs = list.map(x => ({ ...x, r: runModel(x.a) })), slots = [1, 2, 3] as const
  const line = (l: string, f: (r: ReturnType<typeof runModel>) => string) => <tr key={l}><th>{l}</th>{runs.map(x => <td key={x.id} className="n">{f(x.r)}</td>)}</tr>
  const keys = [...new Set(runs.flatMap(x => Object.keys(x.a)))].filter(k => new Set(runs.map(x => JSON.stringify(x.a[k] ?? null))).size > 1 && !/\.(sort|kind)$/.test(k)).sort()
  return <><h2>Recurring billing by month{runs.length > 3 ? ', first three scenarios' : ''}</h2><Chart height={230} title="Recurring billing by scenario" labels={MONTHS} series={runs.slice(0, 3).map((x, i) => ({ name: x.name, values: x.r.recurring, slot: slots[i] }))} />
    <div className="scroll"><table className="plain"><thead><tr><th />{runs.map(x => <th key={x.id} className="n">{x.name}</th>)}</tr></thead><tbody>
      {line('Billing for the year', r => money(r.total.billing))}{line('Costs', r => money(r.total.cost))}{line('Balance', r => money(r.total.balance))}{line('December recurring billing', r => money(r.recurring[11]))}{[0, 1, 2, 3].map(q => line(`Quarter ${q + 1} billing`, r => money(quarters(r.billing)[q])))}{line('Lowest change in cash', r => `${money(r.lowest.change)}, ${MONTHS[r.lowest.month]}`)}{line('Cash needed', r => money(r.cashNeeded))}</tbody></table></div>
    <h2>Where the assumptions differ</h2><div className="scroll"><table className="plain"><thead><tr><th>Assumption</th>{runs.map(x => <th key={x.id} className="n">{x.name}</th>)}</tr></thead><tbody>{keys.map(k => <tr key={k}><th>{nameOf(k, runs[0].a)}</th>{runs.map(x => { const v = x.a[k]; return <td key={x.id} className="n">{v == null ? 'Missing' : Array.isArray(v) ? `${sum(v).toLocaleString('en-US')} in the year` : v}</td> })}</tr>)}</tbody></table></div></>
}
export function nameOf(k: string, a: Assumptions) {
  const g = GENERAL_FIELDS.flatMap(x => x.fields).find(f => f.key === k); if (g) return g.label
  const i = k.indexOf('.'), f = STREAM_FIELDS.find(x => x.key === k.slice(i + 1)); return f ? `${a[k.slice(0, i) + '.label'] ?? k.slice(0, i)}: ${f.label.toLowerCase()}` : k
}
export function Stress({ a, name }: { a: Assumptions; name: string }) {
  const [v, set] = useState<Record<string, number>>(Object.fromEntries(STRESS_TESTS.map(t => [t.id, t.value]))), [on, setOn] = useState<string[]>([])
  const base = runModel(a), both = on.length > 1 ? runModel(STRESS_TESTS.filter(t => on.includes(t.id)).reduce((x, t) => t.apply(x, v[t.id]), a)) : null
  const cells = (r: ReturnType<typeof runModel>) => <><td className="n">{money(r.total.billing)}<small>{diff(r.total.billing - base.total.billing)}</small></td><td className="n">{money(r.total.cost)}<small>{diff(r.total.cost - base.total.cost)}</small></td><td className={'n' + (r.total.balance < 0 ? ' bad' : '')}>{money(r.total.balance)}{r.total.balance < 0 && <small>Shortfall</small>}</td><td className="n">{money(r.cashNeeded)}<small>{diff(r.cashNeeded - base.cashNeeded)}</small></td></>
  return <><p>Each test changes {name} and recalculates every month. Tick several to see them happen together. Nothing here is saved.</p><div className="scroll"><table className="plain stress"><thead><tr><th>What if</th><th>How much</th><th className="n">Billing</th><th className="n">Costs</th><th className="n">Balance</th><th className="n">Cash needed</th></tr></thead><tbody>
    <tr><th>{name} as it stands</th><td />{cells(base)}</tr>
    {STRESS_TESTS.map(t => <tr key={t.id}><th><label><input type="checkbox" checked={on.includes(t.id)} onChange={e => setOn(e.target.checked ? [...on, t.id] : on.filter(x => x !== t.id))} /> {t.label}</label></th><td><input type="number" min={0} aria-label={`${t.label}, ${t.unit}`} value={v[t.id]} onChange={e => set({ ...v, [t.id]: Number(e.target.value) || 0 })} /> {t.unit}</td>{cells(runModel(t.apply(a, v[t.id])))}</tr>)}
    {both && <tr className="tot"><th>All {on.length} together</th><td />{cells(both)}</tr>}</tbody></table></div></>
}
const diff = (v: number) => Math.abs(v) < .5 ? 'No change' : (v > 0 ? '+' : '−') + money(Math.abs(v))
