import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GridStack } from 'gridstack'
import 'gridstack/dist/gridstack.min.css'
import { Dialog, useApp, useLayoutRow, usePrefs } from './core.tsx'
import { DEFAULT_LAYOUT, WIDGETS } from './widgets.tsx'
import { COLS, edit, moveTo, place, settle, step, type Layout, type Widget } from './engine/layout.ts'

const useWide = () => { const q = '(min-width: 760px)', [w, set] = useState(matchMedia(q).matches); useEffect(() => { const m = matchMedia(q), f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, []); return w }
const visible = (l: Layout, finance: boolean): Layout => l.map(p => ({ ...p, widgets: settle(p.widgets.filter(w => WIDGETS[w.type] && (finance || !WIDGETS[w.type].finance))) }))
let kept: Layout | null = null // an unfinished layout edit survives a visit to another page

export function Dashboard() {
  const app = useApp(), mine = useLayoutRow(false), shared = useLayoutRow(true), [prefs, setPrefs] = usePrefs(), wide = useWide()
  const own = mine?.layout?.length ? mine.layout as Layout : null, official = shared?.layout?.length ? shared.layout as Layout : DEFAULT_LAYOUT
  const showShared = prefs.view === 'shared' || !own, saved = showShared ? official : own!
  const [draft, setDraftRaw] = useState<Layout | null>(kept), [rev, bump] = useState(0), [adding, setAdding] = useState(''), [big, setBig] = useState<Widget | null>(null), [confirmed, setConfirmed] = useState('')
  const setDraft = (l: Layout | null) => { kept = l; setDraftRaw(l) }
  const layout = useMemo(() => visible(draft ?? saved, app.finance), [draft, saved, app.finance]), editing = !!draft
  const change = (l: Layout, say = '') => { setDraft(l); bump(r => r + 1); setConfirmed(say) }
  const store = async (l: Layout, to: 'mine' | 'shared', p = {}) => { const row = to === 'mine' ? mine : shared; const body = to === 'mine' ? { layout: l, prefs: { ...(mine?.prefs ?? {}), ...p } } : { layout: l }; return row ? app.save('layouts', row, body) : app.add('layouts', { user_id: to === 'mine' ? app.user : null, prefs: {}, ...body }) }
  const finish = async (to: 'mine' | 'shared') => { if (to === 'shared' && !await app.ask({ title: 'Replace the shared layout?', text: 'Everyone who uses the shared layout will see this arrangement.', ok: 'Replace shared layout' })) return; if (await store(draft!, to, { view: 'mine' })) { if (to === 'shared') await setPrefs({ view: 'shared' }); setDraft(null); bump(r => r + 1); app.toast(to === 'mine' ? 'Your layout is saved' : 'Shared layout is saved') } }
  const onMove = (pos: Record<string, Pick<Widget, 'x' | 'y' | 'w' | 'h'> & { panel: string }>) => { const all = layout.flatMap(p => p.widgets); setDraft(layout.map(p => ({ ...p, widgets: Object.entries(pos).filter(([, v]) => v.panel === p.id).map(([id, v]) => { const w = all.find(a => a.id === id)!; return { ...w, x: v.x, y: v.y, w: v.w, h: v.h } }) }))) }
  const card = (w: Widget, panel: string) => { const W = WIDGETS[w.type]; return <Card key={w.id} w={w} editing={editing} talk={app.data.comments.filter(c => c.entity_id === w.type && !c.resolved_at && !c.parent_id).length} onExpand={() => setBig(w)} onTalk={() => app.open({ table: W.finance ? 'finance_widget' : 'widgets', id: w.type, label: W.title })}
    menu={editing ? { panels: layout.filter(p => p.id !== panel), scenarios: W.scenario ? app.data.scenarios : [], act: (a, v) => {
      const l = layout
      if (a === 'remove') change(edit(l, w.id, () => null), `${W.title} removed`)
      if (a === 'min') change(edit(l, w.id, x => x.min ? { ...x, min: false, h: x.full ?? W.h } : { ...x, min: true, full: x.h, h: 1 }))
      if (a === 'copy') change(place(l, panel, { ...w, id: w.type + '-' + crypto.randomUUID().slice(0, 6) }), `${W.title} duplicated`)
      if (a === 'up' || a === 'down') change(step(l, w.id, a === 'up' ? -1 : 1), `${W.title} moved ${a}`)
      if (a === 'panel' && v) change(moveTo(l, w.id, v), `${W.title} moved`)
      if (a === 'scenario') change(edit(l, w.id, x => ({ ...x, scenario: v || undefined })))
      if (a === 'wider') change(edit(l, w.id, x => ({ ...x, w: Math.min(COLS, x.w + 1) }))); if (a === 'narrower') change(edit(l, w.id, x => ({ ...x, w: Math.max(2, x.w - 1) })))
      if (a === 'taller') change(edit(l, w.id, x => ({ ...x, h: x.h + 1, min: false }))); if (a === 'shorter') change(edit(l, w.id, x => ({ ...x, h: Math.max(2, x.h - 1) })))
    } } : undefined} /> }
  return <div className="page dash"><div className="bar"><h1>Dashboard</h1>
    {!editing && own && <div className="seg" role="group" aria-label="Layout"><button aria-pressed={!showShared} onClick={() => setPrefs({ view: 'mine' })}>My layout</button><button aria-pressed={showShared} onClick={() => setPrefs({ view: 'shared' })}>Shared layout</button></div>}<span className="grow" />
    {!editing ? <button className="btn" onClick={() => change(structuredClone(layout))}>Edit layout</button> : <>
      <button className="btn" onClick={() => change(structuredClone(official), 'Shared layout loaded')}>Use shared layout</button><button className="btn" onClick={() => change(structuredClone(DEFAULT_LAYOUT), 'Default layout loaded')}>Restore default</button><button className="btn" onClick={() => { setDraft(null); bump(r => r + 1) }}>Cancel</button>{app.exec && <button className="btn" onClick={() => finish('shared')}>Save as shared</button>}<button className="btn main" onClick={() => finish('mine')}>Save my layout</button></>}</div>
    {editing && <p className="notice">{wide ? 'Drag a widget by its title, pull its lower corner to resize it, or use its Arrange menu.' : 'Use each widget’s Arrange menu to move, resize or remove it.'}</p>}<p className="sr" role="status">{confirmed}</p>
    <div className="panels">{layout.map(p => <section key={p.id} className={'panel p-' + p.id} aria-label={p.title}><header><h2>{p.title}</h2>{editing && <button className="btn small" onClick={() => setAdding(p.id)}>Add widget</button>}</header>
      {wide ? <div data-grid={p.id} /> : <div className="stack">{[...p.widgets].sort((a, b) => a.y - b.y || a.x - b.x).map(w => <div key={w.id} className="cardbox">{card(w, p.id)}</div>)}</div>}{!p.widgets.length && <p className="empty">Empty. {editing ? 'Add a widget, or drag one here.' : 'Edit the layout to add widgets.'}</p>}</section>)}</div>
    {wide && <Grids key={`${rev}-${editing}-${editing ? '' : saved === own ? 'm' + mine?.version : 's' + shared?.version}-${app.finance}`} layout={layout} editing={editing} onMove={onMove} card={card} />}
    {adding && <Dialog title="Add a widget" wide onClose={() => setAdding('')}><div className="picker">{Object.entries(WIDGETS).filter(([, W]) => app.finance || !W.finance).sort((a, b) => Number(b[1].panel === adding) - Number(a[1].panel === adding)).map(([t, W]) => <button key={t} onClick={() => { const used = layout.some(p => p.widgets.some(w => w.id === t)); change(place(layout, adding, { id: used ? t + '-' + crypto.randomUUID().slice(0, 6) : t, type: t, w: W.w, h: W.h }), `${W.title} added`); setAdding('') }}><b>{W.title}</b>{layout.some(p => p.widgets.some(w => w.type === t)) && <small>Already on the dashboard</small>}</button>)}</div></Dialog>}
    {big && <Dialog title={WIDGETS[big.type].title} wide onClose={() => setBig(null)}><Body w={big} /></Dialog>}
  </div>
}
function Body({ w }: { w: Widget }) { const C = WIDGETS[w.type].C; return <C w={w} /> }
type Act = (a: string, v?: string) => void
function Card({ w, editing, onExpand, onTalk, menu, talk }: { w: Widget; editing: boolean; onExpand: () => void; onTalk: () => void; talk: number; menu?: { act: Act; panels: Layout; scenarios: { id: string; name?: string }[] } }) {
  const W = WIDGETS[w.type], app = useApp(), sc = w.scenario && app.data.scenarios.find(s => s.id === w.scenario)
  return <article className={'widget' + (editing ? ' editing' : '')} aria-label={W.title}><header className="whead"><h3>{W.title}{sc ? <small> {sc.name}</small> : null}</h3>
    {menu ? <details className="wmenu" onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false }}><summary>Arrange</summary><div>
      <button onClick={() => menu.act('up')}>Move earlier</button><button onClick={() => menu.act('down')}>Move later</button>{menu.panels.map(p => <button key={p.id} onClick={() => menu.act('panel', p.id)}>Move to {p.title}</button>)}
      <button onClick={() => menu.act('wider')}>Wider</button><button onClick={() => menu.act('narrower')}>Narrower</button><button onClick={() => menu.act('taller')}>Taller</button><button onClick={() => menu.act('shorter')}>Shorter</button>
      <button onClick={() => menu.act('min')}>{w.min ? 'Show again' : 'Minimize'}</button><button onClick={() => menu.act('copy')}>Duplicate</button>
      {menu.scenarios.length > 0 && <label>Scenario<select value={w.scenario ?? ''} onChange={e => menu.act('scenario', e.target.value)}><option value="">First in the list</option>{menu.scenarios.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}<button onClick={() => menu.act('remove')}>Remove</button></div></details>
      : <><button className="link" onClick={onTalk} aria-label={`Discuss ${W.title}`}>Discuss{talk ? ` (${talk})` : ''}</button><button className="link" onClick={onExpand} aria-label={`Expand ${W.title}`}>Expand</button></>}</header>
    {!w.min && <div className="wbody"><Body w={w} /></div>}</article>
}
/** Gridstack owns positions; React draws each widget inside the cell it is given. */
function Grids({ layout, editing, onMove, card }: { layout: Layout; editing: boolean; onMove: (p: Record<string, Pick<Widget, 'x' | 'y' | 'w' | 'h'> & { panel: string }>) => void; card: (w: Widget, panel: string) => React.ReactNode }) {
  const [hosts, setHosts] = useState<Record<string, HTMLElement>>({}), move = useRef(onMove)
  move.current = onMove
  useLayoutEffect(() => {
    const found: Record<string, HTMLElement> = {}, grids: [string, GridStack, HTMLElement][] = []; let ready = false, queued = false
    for (const p of layout) {
      const box = document.querySelector<HTMLElement>(`[data-grid="${p.id}"]`)!, el = document.createElement('div'); el.className = 'grid-stack'; box.replaceChildren(el)
      const g = GridStack.init({ column: COLS, cellHeight: 60, margin: 5, minRow: 2, staticGrid: !editing, acceptWidgets: true, draggable: { handle: '.whead', scroll: true }, resizable: { handles: 'se,e,s' }, animate: true }, el)!
      for (const w of p.widgets) { const n = g.addWidget({ id: w.id, x: w.x, y: w.y, w: w.w, h: w.h, minW: 2, minH: w.min ? 1 : 2, noResize: w.min })!; found[w.id] = n.querySelector<HTMLElement>('.grid-stack-item-content')! }
      grids.push([p.id, g, el])
      g.on('change added removed', () => { if (!ready || queued) return; queued = true; setTimeout(() => { queued = false; if (!ready) return; const pos: Parameters<typeof onMove>[0] = {}; for (const [panel, gr] of grids) for (const n of gr.engine.nodes) if (n.id) pos[n.id] = { panel, x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? 1, h: n.h ?? 1 }; if (Object.keys(pos).length === Object.keys(found).length) move.current(pos) }, 0) })
    }
    setHosts(found); ready = true
    return () => { ready = false; for (const [, g, el] of grids) { g.destroy(false); el.remove() } }
  }, []) // eslint-disable-line
  return <>{layout.flatMap(p => p.widgets.map(w => hosts[w.id] && createPortal(card(w, p.id), hosts[w.id], w.id)))}</>
}
