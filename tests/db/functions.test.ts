// The deployed functions, against stand-ins for the outside services. Local stack only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
const url = process.env.ECC_TEST_URL ?? 'http://127.0.0.1:54321', key = process.env.ECC_TEST_PUBLISHABLE_KEY!, secret = process.env.ECC_TEST_SECRET_KEY!
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('These tests only run against a local stack')
const opt = { auth: { persistSession: false, autoRefreshToken: false } }, admin = createClient(url, secret, opt), ws = '00000000-0000-4000-8000-00000000e2e0', pw = randomUUID(), tag = randomUUID().slice(0, 8)
let server: Server, ann: SupabaseClient, mia: SupabaseClient, task: string, ids: string[] = [], calls: { url: string; body: string }[] = [], broken = false, aiFindings: unknown[] = []
const call = async (c: SupabaseClient | null, fn: string, body: object, headers: Record<string, string> = {}) => { const t = c && (await c.auth.getSession()).data.session!.access_token; const r = await fetch(`${url}/functions/v1/${fn}`, { method: 'POST', headers: { apikey: key, ...(t ? { authorization: `Bearer ${t}` } : {}), 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
beforeAll(async () => {
  server = createServer((q, r) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { const u = q.url!; calls.push({ url: u, body: b }); if (broken) { r.writeHead(401); return r.end('{}') }
    const j = u.startsWith('/clickup') ? { tasks: [{ id: 'cu1', name: 'From ClickUp', status: { status: 'open' }, assignees: [], url: 'https://app.clickup.com/t/cu1', due_date: '1900000000000' }], last_page: true }
      : u.startsWith('/github') ? [{ number: 7, title: 'Bug', state: 'open', html_url: 'https://github.com/a/b/issues/7', updated_at: '2030-01-01T00:00:00Z' }] : u.includes('users.info') ? { ok: true, user: { real_name: 'Sam P' } }
      : u.startsWith('/slack') ? { ok: true, messages: [{ ts: '1900000000.0001', user: 'U1', text: 'Hello' }, { subtype: 'channel_join', ts: '1', text: 'x' }] } : u.includes('pipelines') ? { pipelines: [{ stages: [{ id: 's1', name: 'Proposal' }] }] }
      : u.startsWith('/ghl') ? { opportunities: [{ id: 'g1', name: 'Deal', pipelineStageId: 's1', monetaryValue: 900 }] } : { choices: [{ message: { content: JSON.stringify({ findings: aiFindings }) } }] }
    r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(j)) }) }).listen(5399, '0.0.0.0')
  await admin.from('ecc_workspaces').delete().eq('id', ws); await admin.from('ecc_workspaces').insert({ id: ws, name: 'Functions test' })
  const user = async (n: string, role: string) => { const email = `${n}-${tag}@example.test`, u = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true }); ids.push(u.data.user!.id); await admin.from('ecc_members').insert({ workspace_id: ws, user_id: u.data.user!.id, display_name: n, role }); const c = createClient(url, key, opt); await c.auth.signInWithPassword({ email, password: pw }); return c }
  ann = await user('ann', 'executive'); mia = await user('mia', 'manager')
  task = (await ann.from('ecc_tasks').insert({ workspace_id: ws, title: 'Approved date', due_date: '2030-06-01' }).select().single()).data!.id
  await ann.from('ecc_connections').insert([['clickup', { lists: '1' }], ['github', { repos: 'a/b' }], ['slack', { channels: 'C1' }], ['gohighlevel', { location: 'L' }]].map(([provider, config]) => ({ workspace_id: ws, provider, config, enabled: true })))
}, 60000)
afterAll(async () => { await admin.from('ecc_workspaces').delete().eq('id', ws); for (const i of ids) await admin.auth.admin.deleteUser(i); server.close() })
const conn = async (p: string) => (await ann.from('ecc_connections').select().eq('workspace_id', ws).eq('provider', p).single()).data!

describe('sync', () => {
  it('refuses strangers, managers, a wrong scheduler secret and unknown sites', async () => {
    expect((await call(null, 'ecc-sync', { workspace_id: ws, provider: 'clickup' })).status).toBe(401); expect((await call(mia, 'ecc-sync', { workspace_id: ws, provider: 'clickup' })).status).toBe(403)
    expect((await call(null, 'ecc-sync', {}, { 'x-ecc-cron': 'nope' })).status).toBe(401); expect((await call(ann, 'ecc-sync', { workspace_id: ws, provider: 'clickup' }, { origin: 'https://evil.test' })).status).toBe(403)
  })
  it('brings items in once, however often it runs, and leaves links and the plan alone', async () => {
    for (const p of ['clickup', 'github', 'slack', 'gohighlevel']) expect((await call(ann, 'ecc-sync', { workspace_id: ws, provider: p })).body.results).toEqual([{ provider: p, count: 1 }])
    const i = (await ann.from('ecc_sync_items').select().eq('external_id', 'cu1').single()).data!; await ann.from('ecc_sync_items').update({ linked_type: 'tasks', linked_id: task }).eq('id', i.id)
    await call(ann, 'ecc-sync', { workspace_id: ws, provider: 'clickup' })
    const rows = (await ann.from('ecc_sync_items').select().eq('workspace_id', ws)).data!; expect(rows).toHaveLength(4); expect(rows.find(r => r.external_id === 'cu1')!.linked_id).toBe(task)
    const log = (await ann.from('ecc_audit').select().eq('entity_id', (await conn('clickup')).id).eq('action', 'imported')).data!; expect(log.map(a => [a.actor, a.new_value])).toEqual([[ids[0], { provider: 'clickup', new: 1, changed: 0, titles: ['From ClickUp'] }]])
    expect(rows.find(r => r.provider === 'gohighlevel')).toMatchObject({ status: 'Proposal', amount: 900 }); expect(rows.find(r => r.provider === 'slack')!.person).toBe('Sam P')
    expect((await ann.from('ecc_tasks').select().eq('id', task).single()).data).toMatchObject({ due_date: '2030-06-01', version: 1 }); expect((await conn('clickup')).last_success_at).toBeTruthy()
  })
  it('the scheduler skips what is not due and runs what is', async () => {
    const h = { 'x-ecc-cron': 'local-test-only' }; expect((await call(null, 'ecc-sync', {}, h)).body.results).toEqual([])
    await admin.from('ecc_connections').update({ last_attempt_at: '2020-01-01' }).eq('workspace_id', ws).eq('provider', 'github'); expect((await call(null, 'ecc-sync', {}, h)).body.results).toEqual([{ provider: 'github', count: 1 }])
  })
  it('shows a failure, keeps the last good time and the items', async () => {
    const was = (await conn('clickup')).last_success_at; broken = true; const r = await call(ann, 'ecc-sync', { workspace_id: ws, provider: 'clickup' }); broken = false
    expect(r.body.results[0].error).toContain('refused'); expect(await conn('clickup')).toMatchObject({ status: 'error', last_success_at: was }); expect((await ann.from('ecc_sync_items').select().eq('provider', 'clickup')).data).toHaveLength(1)
  })
})
describe('assistant', () => {
  it('sends nothing without consent', async () => { calls = []; expect((await call(ann, 'ecc-assistant', { workspace_id: ws })).status).toBe(403); expect(calls).toHaveLength(0) })
  it('keeps only suggestions that cite real records, as proposals', async () => {
    await ann.from('ecc_workspaces').update({ ai_consent: true }).eq('id', ws); const f = (id: string) => ({ kind: 'risk', title: 'T', body: 'B', citations: [{ table: 'tasks', id }] }); aiFindings = [f(task), f(randomUUID()), { ...f(task), citations: [] }]
    expect((await call(ann, 'ecc-assistant', { workspace_id: ws })).body).toEqual({ saved: 1, discarded: 2 }); const rows = (await ann.from('ecc_findings').select().eq('workspace_id', ws)).data!; expect(rows).toHaveLength(1); expect(rows[0].status).toBe('proposed')
    expect((await mia.from('ecc_findings').select()).data).toEqual([]); expect((await call(mia, 'ecc-assistant', { workspace_id: ws })).status).toBe(403)
  })
})
describe('invitations', () => {
  it('only executives invite, and the invited address joins with the role it was given', async () => {
    const email = `new-${tag}@example.test`, b = { workspace_id: ws, email, display_name: 'New', role: 'viewer' }; expect((await call(mia, 'ecc-invite', b)).status).toBe(403); expect((await call(ann, 'ecc-invite', b)).body).toEqual({ ok: true })
    const u = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find(x => x.email === email)!; ids.push(u.id); await admin.auth.admin.updateUserById(u.id, { password: pw, email_confirm: true })
    const c = createClient(url, key, opt); await c.auth.signInWithPassword({ email, password: pw }); expect((await c.from('ecc_tasks').select()).data).toEqual([]); expect((await c.rpc('ecc_accept_invites')).data).toBe(1); expect((await c.from('ecc_tasks').select()).data).toHaveLength(1)
  })
})
