// Runs against a local Supabase stack. Creates its own workspaces and users; never point it at a live project.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
const url = process.env.ECC_TEST_URL ?? 'http://127.0.0.1:54321', key = process.env.ECC_TEST_PUBLISHABLE_KEY!, secret = process.env.ECC_TEST_SECRET_KEY!
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error('These tests only run against a local stack')
const opt = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(url, secret, opt), tag = randomUUID().slice(0, 8), pw = randomUUID()
const c: Record<string, SupabaseClient> = {}, id: Record<string, string> = {}
let ws: string, other: string
const must = async <T,>(p: PromiseLike<{ data: T; error: unknown }>) => { const { data, error } = await p; if (error) throw error; return data as NonNullable<T> }
const add = (t: string, row: object, who = 'ann') => c[who].from('ecc_' + t).insert({ workspace_id: ws, ...row }).select().single()
const save = (who: string, t: string, row: { id: string; version: number }, patch: object, reason?: string) => c[who].rpc('ecc_save', { p_table: t, p_id: row.id, p_version: row.version, p_patch: patch, p_reason: reason ?? null })

beforeAll(async () => {
  ws = (await must(admin.from('ecc_workspaces').insert({ name: 'T ' + tag }).select().single())).id
  other = (await must(admin.from('ecc_workspaces').insert({ name: 'O ' + tag }).select().single())).id
  for (const [n, role, fin, w] of [['ann', 'executive', true, ws], ['ben', 'executive', true, ws], ['mia', 'manager', false, ws], ['vic', 'viewer', false, ws], ['out', 'executive', true, other]] as const) {
    const email = `${n}-${tag}@example.test`
    const u = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true }); id[n] = u.data.user!.id
    await must(admin.from('ecc_members').insert({ workspace_id: w, user_id: id[n], display_name: n, role, can_view_finance: fin }).select())
    c[n] = createClient(url, key, opt); await c[n].auth.signInWithPassword({ email, password: pw })
  }
  c.anon = createClient(url, key, opt)
}, 60000)
afterAll(async () => { await admin.from('ecc_workspaces').delete().in('id', [ws, other]); for (const u of Object.values(id)) await admin.auth.admin.deleteUser(u) })

describe('isolation', () => {
  it('outsiders and signed-out visitors see and write nothing', async () => {
    await must(add('tasks', { title: 'secret' }))
    expect((await c.out.from('ecc_tasks').select().eq('workspace_id', ws)).data).toEqual([])
    expect((await c.anon.from('ecc_tasks').select()).error).toBeTruthy()
    expect((await c.out.from('ecc_tasks').insert({ workspace_id: ws, title: 'x' })).error).toBeTruthy()
  })
  it('a record cannot link to or move into another workspace', async () => {
    const p = await must(c.out.from('ecc_products').insert({ workspace_id: other, name: 'theirs' }).select().single())
    expect((await add('tasks', { title: 'x', product_id: p.id })).error).toBeTruthy()
    const t = await must(add('tasks', { title: 'y' }))
    expect((await c.ann.from('ecc_tasks').update({ workspace_id: other }).eq('id', t.id)).error).toBeTruthy()
  })
})
describe('roles', () => {
  it('managers edit work but cannot see finance, its comments or its history', async () => {
    const s = await must(add('scenarios', { name: 'S', assumptions: { a: 1 } }))
    await must(c.ann.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'scenarios', entity_id: s.id, body: 'private' }).select())
    for (const t of ['scenarios', 'invoices', 'cash_balances', 'expenses', 'plan_versions', 'agents']) expect((await c.mia.from('ecc_' + t).select()).data).toEqual([])
    expect((await c.mia.from('ecc_comments').select().eq('entity_type', 'scenarios')).data).toEqual([])
    expect((await c.mia.from('ecc_audit').select().eq('entity_type', 'scenarios')).data).toEqual([])
    expect((await add('tasks', { title: 'mine' }, 'mia')).error).toBeNull()
    expect((await add('expenses', { title: 'x', category: 'other', amount: 1, expense_on: '2030-01-01' }, 'mia')).error).toBeTruthy()
  })
  it('viewers read only', async () => {
    const t = await must(add('tasks', { title: 'read me' }))
    expect((await c.vic.from('ecc_tasks').select().eq('id', t.id)).data).toHaveLength(1)
    expect((await add('tasks', { title: 'no' }, 'vic')).error).toBeTruthy()
    expect((await save('vic', 'tasks', t, { title: 'no' })).error?.code).toBe('PT403')
    expect((await c.vic.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'tasks', entity_id: t.id, body: 'no' })).error).toBeTruthy()
  })
  it('nobody promotes themself or removes the last executive', async () => {
    await c.mia.from('ecc_members').update({ role: 'executive' }).eq('user_id', id.mia)
    expect((await must(c.ann.from('ecc_members').select().eq('user_id', id.mia).single())).role).toBe('manager')
    expect((await c.out.from('ecc_members').update({ role: 'viewer' }).eq('user_id', id.out)).error).toBeTruthy()
  })
})
describe('editing together', () => {
  it('detects a conflict and returns the current record', async () => {
    const t = await must(add('tasks', { title: 'v1' }))
    expect((await save('ann', 'tasks', t, { title: 'ann' })).error).toBeNull()
    const { error } = await save('ben', 'tasks', t, { title: 'ben' })
    expect(error?.code).toBe('PT409'); expect(JSON.parse(error!.details).title).toBe('ann')
  })
  it('records who changed an assumption, from what, to what and why, and leaves other assumptions alone', async () => {
    const s = await must(add('scenarios', { name: 'S2', assumptions: { 'church.price': 10, x: 1 } }))
    const r = await save('ben', 'scenarios', s, { assumptions: { 'church.price': 12 } }, 'Tested with five churches')
    expect(r.data.assumptions).toEqual({ 'church.price': 12, x: 1 })
    const h = await must(c.ann.from('ecc_audit').select().eq('entity_id', s.id).eq('action', 'updated'))
    expect(h).toHaveLength(1); expect(h[0]).toMatchObject({ field: 'church.price', old_value: 10, new_value: 12, actor: id.ben, reason: 'Tested with five churches' })
  })
  it('history cannot be changed by anyone signed in', async () => {
    expect((await c.ann.from('ecc_audit').delete().eq('workspace_id', ws)).error).toBeTruthy()
    expect((await c.ann.from('ecc_audit').insert({ workspace_id: ws, entity_type: 'x', entity_id: 'x', action: 'created' })).error).toBeTruthy()
  })
  it('comments thread, mention, notify, edit and resolve', async () => {
    const t = await must(add('tasks', { title: 'talk' }))
    const a = await must(c.ann.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'tasks', entity_id: t.id, body: 'hi ben', mentions: [id.ben, id.out] }).select().single())
    await must(c.ben.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'tasks', entity_id: t.id, body: 'reply', parent_id: a.id }).select())
    expect(await must(c.ben.from('ecc_notifications').select().eq('entity_id', t.id))).toHaveLength(1)
    expect(await must(c.ann.from('ecc_notifications').select().eq('entity_id', t.id))).toHaveLength(1)
    expect(await must(c.out.from('ecc_notifications').select())).toEqual([])
    expect((await c.ben.from('ecc_comments').update({ body: 'forged' }).eq('id', a.id).select()).data).toEqual([])
    expect((await must(c.ann.from('ecc_comments').update({ body: 'hello' }).eq('id', a.id).select().single())).edited_at).toBeTruthy()
    expect((await c.ben.rpc('ecc_resolve_comment', { p_id: a.id, p_resolved: true })).error).toBeNull()
  })
  it('tasks cannot wait on each other in a circle', async () => {
    const [a, b] = [await must(add('tasks', { title: 'a' })), await must(add('tasks', { title: 'b' }))]
    expect((await add('task_dependencies', { task_id: a.id, depends_on_id: b.id })).error).toBeNull()
    expect((await add('task_dependencies', { task_id: b.id, depends_on_id: a.id })).error).toBeTruthy()
  })
})
describe('approvals', () => {
  it('a decision is approved only by an executive, through the approval step, with the decision written down', async () => {
    const d = await must(add('decisions', { title: 'D' }, 'mia'))
    expect((await save('ann', 'decisions', d, { status: 'approved' })).error?.code).toBe('PT403')
    expect((await add('decisions', { title: 'X', status: 'approved' })).error).toBeTruthy()
    const step = (who: string, v: number, a: string, x: object = {}) => c[who].rpc('ecc_decide', { p_id: d.id, p_version: v, p_action: a, ...x })
    expect((await step('mia', 1, 'submit')).error).toBeNull()
    expect((await step('mia', 2, 'approve', { p_final: 'go' })).error?.code).toBe('PT403')
    expect((await step('ann', 2, 'approve')).error?.code).toBe('PT422')
    expect((await step('ann', 2, 'approve', { p_final: 'go' })).error).toBeNull()
    const now = await must(c.ben.from('ecc_decisions').select().eq('id', d.id).single())
    expect(now).toMatchObject({ status: 'approved', final_decision: 'go', decided_by: id.ann })
    expect((await save('ben', 'decisions', now, { recommendation: 'sneak' })).error?.code).toBe('PT403')
  })
  it('work acceptance and payment are separate approvals', async () => {
    const p = await must(add('people', { name: 'P' }))
    let m = await must(add('milestones', { title: 'M', payment_amount: 5 }))
    const rev = (k: string, a: string) => c.ann.rpc('ecc_review_milestone', { p_id: m.id, p_version: m.version, p_kind: k, p_action: a })
    expect((await save('ann', 'milestones', m, { payment_status: 'paid' })).error?.code).toBe('PT403')
    expect((await rev('acceptance', 'approve')).error?.code).toBe('PT422')
    m = await must(save('ann', 'milestones', m, { owner_id: p.id, due_date: '2030-01-01', acceptance_criteria: 'works', dev_status: 'delivered', test_result: 'passed', payment_status: 'requested' }))
    expect((await rev('acceptance', 'approve')).error).toBeNull()
    m = await must(c.ann.from('ecc_milestones').select().eq('id', m.id).single()); expect([m.acceptance_status, m.payment_status]).toEqual(['approved', 'requested'])
    expect((await rev('payment', 'approve')).error).toBeNull()
  })
  it('the official plan changes only by approval, and a second approver can be required', async () => {
    const s = await must(add('scenarios', { name: 'P', assumptions: { a: 1 } }))
    const pid = await must(c.ann.rpc('ecc_propose_plan', { p_scenario: s.id, p_version: 1, p_title: 'v', p_reason: 'r' }))
    expect((await c.mia.rpc('ecc_review_plan', { p_id: pid, p_action: 'approve' })).error?.code).toBe('PT403')
    await c.ann.from('ecc_workspaces').update({ require_second_approver: true }).eq('id', ws)
    expect((await c.ann.rpc('ecc_review_plan', { p_id: pid, p_action: 'approve' })).error?.code).toBe('PT403')
    expect((await c.ben.rpc('ecc_review_plan', { p_id: pid, p_action: 'approve' })).error).toBeNull()
    await save('ann', 'scenarios', s, { assumptions: { a: 2 } })
    expect((await must(c.ann.from('ecc_plan_versions').select().eq('id', pid).single())).snapshot.assumptions).toEqual({ a: 1 })
    expect((await c.ann.from('ecc_plan_versions').update({ status: 'rejected' }).eq('id', pid)).error).toBeTruthy()
  })
  it('approved prices need an executive and a reason', async () => {
    const p = await must(add('products', { name: 'Pr' }))
    expect((await save('mia', 'products', p, { approved_price: 5 }, 'r')).error?.code).toBe('PT403')
    expect((await save('ann', 'products', p, { approved_price: 5 })).error?.code).toBe('PT422')
    expect((await save('ann', 'products', p, { approved_price: 5 }, 'agreed')).error).toBeNull()
  })
})
