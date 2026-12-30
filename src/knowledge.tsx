import { useState } from 'react'
import { db, day, go, money, todayISO, useApp, when, type Row } from './core.tsx'
import { decisionTask, Empty, openRow, safe, Tag } from './records.tsx'
import { PillarMap, Targets, WIDGETS } from './widgets.tsx'
import { invoke, Tabs } from './pages.tsx'
import { ENTITIES, SERVICES, toneOf } from './entities.ts'
import { ideaStage, planClashes } from './engine/facts.ts'
import { approvedDirection, driveId, officialDecisions } from './engine/summary.ts'

export const FOLDER = 'LIFE OS Leadership Knowledge Base'
const AREAS: [string, string][] = [['vision', 'Company vision'], ['model', 'Business model'], ['ideas', 'Brain dump'], ['decisions', 'Official decisions']]
const KINDS = ENTITIES.ideas.fields.find(f => f.k === 'kind')!.options!

export const Knowledge = () => <Tabs title="Leadership knowledge base" lead={<Drive />} tabs={[['vision', 'Company vision', Vision], ['model', 'Business model', Model], ['ideas', 'Brain dump', Ideas], ['decisions', 'Official decisions', Official]].map(([k, l, C]) => { const P = C as () => React.ReactNode; return [k as string, l as string, () => <P />] })} />

// Company direction: written here, official only once approved -------------------------------------------
function Section({ area, slug, title, hint, sort }: { area: string; slug: string; title: string; hint: string; sort?: Row }) {
  const app = useApp(), r = sort ?? app.data.direction.find(x => x.section === slug), ok = r?.status === 'approved', second = app.ws.require_second_approver
  const why = { k: 'reason', label: 'Reason', long: true, required: true }
  const write = async () => {
    const a = await app.ask({ title: r?.title ?? title, text: ok ? 'This text is approved. Your change replaces the approved wording, and the history keeps the old one.' : hint, fields: [{ k: 'body', label: 'Text', long: true, required: true, value: r?.body ?? '' }, ...(ok ? [why] : [])], ok: ok ? 'Change approved text' : 'Save draft' })
    if (!a) return
    if (r) await app.save('direction', r, { body: a.body }, { reason: a.reason }); else if (await app.add('direction', { area, section: slug, title, body: a.body })) app.toast('Draft saved')
  }
  const status = async (to: 'approved' | 'draft') => { const a = await app.ask({ title: to === 'approved' ? `Approve ${title.toLowerCase()}?` : `Return ${title.toLowerCase()} to draft?`, text: to === 'approved' ? 'It becomes official company direction.' : 'It stops being official until it is approved again.', fields: [why], ok: to === 'approved' ? 'Approve' : 'Return to draft' }); if (a) await app.save('direction', r!, { status: to }, { reason: a.reason }) }
  return <section className="dir" aria-label={title}><div className="bar"><h2>{r?.title ?? title}</h2>{r && <Tag tone={ok ? 'good' : 'warn'}>{ok ? 'Approved' : 'Draft, not official'}</Tag>}</div>
    {r?.body ? <p className="prose">{r.body}</p> : <p className="muted">{hint}</p>}
    {ok && <p className="muted">Approved by {app.person(r.approved_by)}, {day(r.approved_at)}</p>}
    <div className="row">{(!ok || !second) && <button className="btn" onClick={write}>{r?.body ? 'Edit' : 'Write this'}</button>}{r?.body && !ok && <button className="btn main" onClick={() => status('approved')}>Approve</button>}{ok && second && <button className="btn" onClick={() => status('draft')}>Return to draft</button>}{r && <Talk table="direction" row={r} />}</div></section>
}
const Talk = ({ table, row }: { table: string; row: Row }) => { const app = useApp(), n = app.data.comments.filter(c => c.entity_type === table && c.entity_id === row.id && !c.resolved_at && !c.parent_id).length; return <button className="link" onClick={() => app.open({ table, id: row.id, label: String(row.title), tab: 'talk' })}>Discuss{n ? ` (${n})` : ''}</button> }
function Extra({ area, known }: { area: string; known: string[] }) {
  const app = useApp(), rows = app.data.direction.filter(x => x.area === area && !known.includes(x.section))
  return <>{rows.map(r => <Section key={r.id} area={area} slug={r.section} title={r.title} hint="" sort={r} />)}<button className="btn start" onClick={async () => { const a = await app.ask({ title: 'Add a section', fields: [{ k: 'title', label: 'Heading', required: true }, { k: 'body', label: 'Text', long: true, required: true }], ok: 'Save draft' }); if (a) await app.add('direction', { area, ...a }) }}>Add a section</button></>
}
function Vision() {
  const R = WIDGETS.roadmap.C, w = { id: 'k', type: 'roadmap', x: 0, y: 0, w: 1, h: 1 }
  return <><Section area="vision" slug="mission" title="Mission" hint="Why the company exists, in a sentence or two." /><Section area="vision" slug="strategy" title="Strategic direction" hint="Where we are taking the company, and what we will not do." /><Section area="vision" slug="objectives" title="Long-term objectives" hint="What should be true three to five years from now." /><Extra area="vision" known={['mission', 'strategy', 'objectives']} />
    <section><h2>Seven pillars</h2><PillarMap /></section><section><h2>Product ecosystem</h2><R w={w} /></section><Docs area="vision" /></>
}
function Model() {
  const app = useApp(), Plan = WIDGETS.plan.C, Scen = WIDGETS.scenarios.C, w = { id: 'k', type: 'plan', x: 0, y: 0, w: 1, h: 1 }, clash = planClashes(app.data), flagged = app.data.ideas.filter(i => i.kind === 'conflict' && ['idea', 'clarify', 'proposal'].includes(ideaStage(i, app.data.decisions).key))
  const flag = async () => { const a = await app.ask({ title: 'Flag a conflicting assumption', text: 'This starts a discussion. It does not change the plan.', fields: [{ k: 'title', label: 'What conflicts', required: true }, { k: 'body', label: 'The two versions, and where each one comes from', long: true, required: true }], ok: 'Flag it' }); if (a) { const r = await app.add('ideas', { ...a, kind: 'conflict' }); if (r) app.toast('Flagged for both of you') } }
  return <><div className="two"><section><h2>Official business plan</h2><Plan w={w} /></section><section><h2>Financial projections</h2><Scen w={w} /><p className="muted">Forecasts from the scenarios. They are drafts until one is approved as the official plan.</p><button className="link" onClick={() => go('finance')}>Open Finance</button></section></div>
    <section><div className="bar"><h2>Conflicting assumptions <small>{clash.length + flagged.length}</small></h2><button className="btn" onClick={flag}>Flag a conflict</button></div>{!clash.length && !flagged.length && <Empty>No conflicts found.</Empty>}
      <ul className="list">{clash.map(x => <li key={x.table + x.row.id + x.why}><button onClick={() => openRow(app, x.table, x.row.id)}><span>{x.title}<small>{x.why}</small></span><Tag tone="warn">Found by the app</Tag></button></li>)}{flagged.map(i => <li key={i.id}><button onClick={() => app.open({ table: 'ideas', id: i.id })}><span>{i.title}<small>{i.body}</small></span><Tag tone="warn">Flagged by {app.person(i.created_by)}</Tag></button></li>)}</ul></section>
    <Section area="model" slug="revenue" title="Revenue model" hint="How each part of the business earns money." /><Section area="model" slug="assumptions" title="Key assumptions" hint="The assumptions both of you rely on." />
    <section><h2>Pricing</h2>{app.data.products.length ? <div className="scroll"><table className="plain"><thead><tr><th>Product</th><th className="n">Approved</th><th className="n">Proposed</th></tr></thead><tbody>{app.data.products.map(p => <tr key={p.id}><th><button className="link" onClick={() => app.open({ table: 'products', id: p.id })}>{p.name}</button></th><td className="n">{p.approved_price == null ? 'Not approved' : money(+p.approved_price)}</td><td className="n">{p.proposed_price == null ? 'None' : money(+p.proposed_price)}</td></tr>)}</tbody></table></div> : <Empty>No products yet.</Empty>}</section>
    <Section area="model" slug="pricing" title="Pricing rules" hint="How we set prices, discounts and minimums." /><Extra area="model" known={['revenue', 'assumptions', 'pricing']} />
    <section><h2>Sales targets</h2><Targets /></section><Docs area="model" /></>
}

// Brain dump --------------------------------------------------------------------------------------------
let typed = { body: '', kind: 'idea' } // survives a visit to another page
const FILTERS: [string, string, string[]][] = [['open', 'Open', ['idea', 'clarify', 'proposal']], ['idea', 'Brainstorming', ['idea', 'clarify']], ['proposal', 'Proposals', ['proposal']], ['official', 'Approved', ['official']], ['closed', 'Set aside or rejected', ['aside', 'rejected']]]
function Ideas() {
  const app = useApp(), [v, setV] = useState(typed), [busy, setBusy] = useState(false), [f, setF] = useState('open')
  const set = (p: Partial<typeof typed>) => { typed = { ...typed, ...p }; setV(typed) }
  const all = [...app.data.ideas].sort((a, b) => b.created_at.localeCompare(a.created_at)), of = (k: string) => all.filter(i => FILTERS.find(x => x[0] === k)![2].includes(ideaStage(i, app.data.decisions).key)), list = of(f)
  const add = async () => { const t = v.body.trim(); if (!t || busy) return; setBusy(true); const first = t.split('\n')[0], title = first.length > 120 ? first.slice(0, 117) + '…' : first; const r = await app.add('ideas', { title, body: (title === first ? t.slice(first.length).trim() : t) || null, kind: v.kind }); setBusy(false); if (r) { set({ body: '' }); setF('open'); app.toast('Shared with leadership') } }
  const load = async (x?: File) => { if (!x) return; if (x.size > 1e6) return app.toast('That file is too large. Link it from Google Drive instead.', true); const t = await x.text(); if (t.includes('\u0000')) return app.toast('Only plain text files can be read here. Paste the text, or link the file.', true); set({ body: `${x.name.replace(/\.\w+$/, '')}\n${t.trim()}`, kind: 'voice' }) }
  return <><p>Capture anything. Nothing here changes the plan. An idea becomes official only when it is proposed and approved.</p>
    <form className="capture" onSubmit={e => { e.preventDefault(); add() }}><textarea aria-label="New idea" rows={4} placeholder="Type or paste an idea, transcript, meeting notes or a question. The first line becomes the title." value={v.body} onChange={e => set({ body: e.target.value })} />
      <div className="row"><label>Type <select value={v.kind} onChange={e => set({ kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label className="btn file">Load a text file<input type="file" className="sr" accept=".txt,.md,.vtt,.srt,text/plain" onChange={e => { load(e.target.files?.[0]); e.target.value = '' }} /></label><span className="grow" /><button className="btn main" disabled={busy || !v.body.trim()}>Share</button></div></form>
    <div className="seg" role="group" aria-label="Show">{FILTERS.map(([k, l]) => <button key={k} aria-pressed={f === k} onClick={() => setF(k)}>{l} ({of(k).length})</button>)}</div>
    {!list.length && <Empty>Nothing here yet.</Empty>}<ul className="cards">{list.map(i => <Idea key={i.id} i={i} />)}</ul><Docs area="ideas" /></>
}
function Idea({ i }: { i: Row }) {
  const app = useApp(), s = ideaStage(i, app.data.decisions), d = app.data.decisions.find(x => x.id === i.decision_id), tasks = d ? app.data.tasks.filter(t => t.decision_id === d.id).length : 0, long = (i.body?.length ?? 0) > 400, [full, setFull] = useState(false)
  const clarify = async () => {
    const other = i.created_by && i.created_by !== app.user ? app.person(i.created_by) : '', a = await app.ask({ title: 'Ask for clarification', text: other ? `${other} gets an alert.` : 'Your question is added to the discussion.', fields: [{ k: 'q', label: 'Question', long: true, required: true }], ok: 'Ask' }); if (!a) return
    const { error } = await db.from('ecc_comments').insert({ workspace_id: app.ws.id, entity_type: 'ideas', entity_id: i.id, body: a.q, mentions: app.data.members.filter(m => m.user_id !== app.user && (i.created_by === app.user || !i.created_by ? m.role === 'executive' : m.user_id === i.created_by)).map(m => m.user_id) })
    if (error) return app.toast(error.message, true)
    app.refresh('comments'); if (i.status !== 'clarify') await app.save('ideas', i, { status: 'clarify' })
  }
  const propose = async () => { const a = await app.ask({ title: 'Propose for approval', text: 'This creates a decision and alerts the other executive. Everyone with access to the workspace can read decisions.', fields: [{ k: 'r', label: 'What you recommend', long: true, required: true }, { k: 'm', label: 'Effect on money and operations (optional)', long: true }], ok: 'Send for approval' }); if (a) await app.call('ecc_propose_idea', { p_id: i.id, p_version: i.version, p_recommendation: a.r, p_impact: a.m || null }, 'Sent for approval') }
  return <li aria-label={i.title}><div className="row"><Tag tone={s.tone}>{s.label}</Tag><b>{i.title}</b></div><p className="muted">{KINDS[i.kind]}, {app.person(i.created_by)}, {when(i.created_at)}</p>
    {i.body && <p className="prose">{long && !full ? i.body.slice(0, 400) + '…' : i.body}</p>}{long && <button className="link" onClick={() => setFull(!full)}>{full ? 'Show less' : 'Show all'}</button>}
    {s.key === 'official' && <p><b>Decision:</b> {d!.final_decision}</p>}
    <div className="row">{['idea', 'clarify'].includes(s.key) && <><button className="btn" onClick={propose}>Propose for approval</button><button className="btn" onClick={clarify}>Ask for clarification</button></>}
      {s.key === 'clarify' && <button className="btn" onClick={() => app.save('ideas', i, { status: 'reviewed' })}>Mark as clarified</button>}
      {d && <button className={'btn' + (d.status === 'awaiting_approval' ? ' main' : '')} onClick={() => app.open({ table: 'decisions', id: d.id })}>{d.status === 'awaiting_approval' ? 'Review the proposal' : 'Open the decision'}</button>}
      {s.key === 'official' && <button className="btn main" onClick={() => decisionTask(app, d!)}>Make a task</button>}{tasks > 0 && <span className="muted">{tasks} task{tasks === 1 ? '' : 's'} made</span>}
      <Talk table="ideas" row={i} /><button className="link" onClick={() => app.open({ table: 'ideas', id: i.id })}>Edit</button>
      {['idea', 'clarify'].includes(s.key) && <button className="link" onClick={() => app.save('ideas', i, { status: 'set_aside' })}>Set aside</button>}{s.key === 'aside' && <button className="link" onClick={() => app.save('ideas', i, { status: 'reviewed' })}>Bring back</button>}</div></li>
}

function Official() {
  const app = useApp(), done = officialDecisions(app.data), wait = app.data.decisions.filter(d => d.status === 'awaiting_approval'), plan = app.data.plan_versions.find(p => p.status === 'official')
  return <><p>Only what is on this page, the approved text and the official plan count as company direction.</p>
    {wait.length > 0 && <section><h2>Waiting for approval <small>{wait.length}</small></h2><ul className="list">{wait.map(d => <li key={d.id}><button onClick={() => app.open({ table: 'decisions', id: d.id })}><span>{d.title}<small>{d.recommendation}</small></span><Tag tone="warn">Review</Tag></button></li>)}</ul></section>}
    <section><h2>Approved <small>{done.length}</small></h2>{!done.length && <Empty>No approved decisions yet.</Empty>}<ul className="cards">{done.map(d => <li key={d.id} aria-label={d.title}><div className="row"><Tag tone={toneOf(d.status)}>{d.status === 'implemented' ? 'Carried out' : 'Approved'}</Tag><b>{d.title}</b></div><p className="prose">{d.final_decision}</p><p className="muted">Approved by {app.person(d.decided_by)}, {day(d.decided_at)}</p><div className="row"><button className="btn" onClick={() => decisionTask(app, d)}>Make a task</button><button className="link" onClick={() => app.open({ table: 'decisions', id: d.id })}>Open</button></div></li>)}</ul></section>
    {plan && <p>Official plan: version {plan.number}, {plan.title}. <button className="link" onClick={() => go('plan')}>Open</button></p>}<button className="btn start" onClick={() => go('decisions')}>All decisions</button><Docs area="decisions" /></>
}

// Google Drive ---------------------------------------------------------------------------------------------
const useDrive = () => { const { data } = useApp(), c = data.connections.find(x => x.provider === 'google_drive'), files = data.sync_items.filter(i => i.provider === 'google_drive'); return { c, files, ready: !!c?.config?.folders, gone: (i: Row) => !!c?.last_success_at && i.synced_at < c.last_success_at } }
function Docs({ area }: { area: string }) {
  const app = useApp(), { files, gone } = useDrive(), docs = app.data.documents.filter(d => d.entity_type === 'knowledge' && d.entity_id === area)
  const add = async () => { const a = await app.ask({ title: 'Link a document', fields: [{ k: 'title', label: 'Name', required: true }, { k: 'url', label: 'Google Drive link, starting with https://', required: true }] }); if (a && await app.add('documents', { entity_type: 'knowledge', entity_id: area, ...a })) app.toast('Document linked') }
  return <section><div className="bar"><h2>Master documents</h2><button className="btn" onClick={add}>Link a document</button></div>{!docs.length && <Empty>No documents linked yet.</Empty>}
    <ul className="cards docs">{docs.map(d => { const i = files.find(x => x.external_id === driveId(d.url)); return <li key={d.id}><div className="row"><a href={safe(d.url)} target="_blank" rel="noreferrer">{d.title}</a><span className="grow" /><button className="link" onClick={() => app.remove('documents', d, d.title)}>Remove</button></div><p className="muted">{!i ? `Linked by ${app.person(d.created_by)}, ${day(d.created_at)}. Not in the synced folder.` : gone(i) ? `No longer in the shared folder. Last seen ${when(i.synced_at)}.` : `Source: Google Drive, ${i.title}. Changed ${when(i.occurred_at)}${i.person ? ` by ${i.person}` : ''}. Synced ${when(i.synced_at)}.`}</p></li> })}</ul></section>
}
const PROMPT = `Before you advise on LIFE OS strategy, pricing, targets or products, read the Google Drive folder "${FOLDER}".
Treat "LIFE OS approved company direction" as the official position. If there are several, use the one with the latest export date.
Treat every other file in the folder as background. Say so when you rely on it.
Label your own ideas as proposals. Never present them as decisions.
If a request conflicts with the approved direction, point out the conflict before you continue.`
function Drive() {
  const app = useApp(), { c, files, ready, gone } = useDrive(), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), here = files.filter(i => !gone(i)), folder = ready ? `https://drive.google.com/drive/folders/${encodeURIComponent(String(c!.config.folders).split(',')[0].trim())}` : ''
  const refresh = async () => { setBusy(true); const { data, error } = await invoke('ecc-sync', { workspace_id: app.ws.id, provider: 'google_drive' }); setBusy(false); app.refresh('connections'); app.refresh('sync_items'); const e = error ?? data?.results?.[0]?.error; app.toast(e ? `${SERVICES.google_drive}: ${e}` : `Google Drive checked. Documents found: ${data.results[0].count}`, !!e) }
  const connect = async () => {
    const a = await app.ask({ title: 'Connect the shared folder', text: `Open “${FOLDER}” in Google Drive and copy the address from the top of your browser.`, fields: [{ k: 'u', label: 'Folder link', required: true, value: folder }], ok: 'Connect' }); if (!a) return
    const id = driveId(a.u); if (!id) return app.toast('That is not a Google Drive folder link', true)
    const patch = { enabled: true, config: { ...c?.config, folders: id } }, { error } = c ? await db.from('ecc_connections').update(patch).eq('id', c.id) : await db.from('ecc_connections').insert({ workspace_id: app.ws.id, provider: 'google_drive', ...patch })
    if (error) return app.toast(error.message, true); app.refresh('connections'); app.toast('Folder saved. Checking it now…'); await refresh()
  }
  const text = () => approvedDirection(app.data, todayISO(), app.person), copy = async (t: string, ok: string) => { try { await navigator.clipboard.writeText(t); app.toast(ok) } catch { app.toast('Your browser blocked copying. Use Download instead.', true) } }
  const save = () => { const u = URL.createObjectURL(new Blob([text()], { type: 'text/markdown' })), a = document.createElement('a'); a.href = u; a.download = `LIFE OS approved company direction ${todayISO()}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000) }
  return <section className="drive" aria-label="Google Drive"><div className="row"><b>Google Drive</b><span className={c?.status === 'error' ? 'bad' : 'muted'}>{!ready ? 'Folder not connected yet' : c!.status === 'error' ? `Last refresh failed: ${c!.last_error}` : c!.last_success_at ? `${here.length} document${here.length === 1 ? '' : 's'}, last synced ${when(c!.last_success_at)}` : 'Not synced yet'}</span><span className="grow" />
    {ready ? <><a className="btn" href={folder} target="_blank" rel="noreferrer">Open folder</a><button className="btn" disabled={busy || !c!.enabled} onClick={refresh}>{busy ? 'Refreshing…' : 'Refresh'}</button></> : <button className="btn" onClick={connect}>Connect folder</button>}<button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide files and Claude setup' : 'Files and Claude setup'}</button></div>
    {open && <div className="drivebody"><h3>Files in the shared folder</h3>{!here.length && <Empty>{ready ? 'None yet. Select Refresh.' : 'Connect the folder to list its files here.'}</Empty>}<ul className="cards docs">{here.map(i => { const d = app.data.documents.find(x => x.entity_type === 'knowledge' && driveId(x.url) === i.external_id); return <li key={i.id}><div className="row"><a href={safe(i.url ?? '')} target="_blank" rel="noreferrer">{i.title}</a><span className="grow" />{d ? <span className="muted">Shown under {AREAS.find(a => a[0] === d.entity_id)?.[1]}</span> : <select aria-label={`Show ${i.title} under`} value="" onChange={e => app.add('documents', { entity_type: 'knowledge', entity_id: e.target.value, title: i.title, url: i.url })}><option value="">Show under…</option>{AREAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</div><p className="muted">Changed {when(i.occurred_at)}{i.person ? ` by ${i.person}` : ''}</p></li> })}</ul>{ready && <button className="link" onClick={connect}>Use a different folder</button>}
      <h3>Keep both Claude accounts on the same page</h3><p>After you approve something, download the approved direction and put it in the shared folder. Replace the older copy. It includes the approved financial figures, so share the folder only with the two of you.</p><div className="row"><button className="btn main" onClick={save}>Download approved direction</button><button className="btn" onClick={() => copy(text(), 'Approved direction copied')}>Copy it instead</button></div>
      <p>Then each of you connects Google Drive in your own Claude account and pastes these instructions into a Claude project.</p><pre className="prompt">{PROMPT}</pre><button className="btn" onClick={() => copy(PROMPT, 'Instructions copied')}>Copy instructions</button></div>}</section>
}
