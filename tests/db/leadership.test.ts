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
// eslint-disable-next-line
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


const rows = (t: string, who = 'ann') => c[who].from('ecc_' + t).select().eq('workspace_id', ws).then(r => r.data ?? [])
describe('ideas and proposals', () => {
  it('are shared by executives and hidden from everyone else, with their comments and history', async () => {
    const i = await must(add('ideas', { title: 'I', body: 'private thought' })); expect(i.created_by).toBe(id.ann)
    await must(c.ann.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'ideas', entity_id: i.id, body: 'q', mentions: [id.ben, id.mia] }).select())
    expect(await rows('ideas', 'ben')).toHaveLength(1); expect((await must(c.ben.from('ecc_notifications').select().eq('entity_id', i.id)))).toHaveLength(1)
    for (const who of ['mia', 'vic', 'out']) { expect(await rows('ideas', who)).toEqual([]); expect((await c[who].from('ecc_comments').select().eq('entity_id', i.id)).data).toEqual([]); expect((await c[who].from('ecc_audit').select().eq('entity_id', i.id)).data).toEqual([]) }
    expect(await must(c.mia.from('ecc_notifications').select().eq('entity_id', i.id))).toEqual([]); expect((await add('ideas', { title: 'x' }, 'mia')).error).toBeTruthy(); expect((await c.anon.from('ecc_ideas').select()).error).toBeTruthy()
    expect((await add('ideas', { title: 'forged', created_by: id.ben })).error).toBeTruthy()
  })
  it('become official only through a proposal an executive approves, and never touch the plan', async () => {
    const s = await must(add('scenarios', { name: 'S', assumptions: { price: 1 } })), i = await must(add('ideas', { title: 'Raise it', body: 'why' }))
    const other = await must(add('decisions', { title: 'other' })); expect((await save('ann', 'ideas', i, { decision_id: other.id })).error?.code).toBe('PT403')
    const go = (who: string, v = i.version, r = 'do it') => c[who].rpc('ecc_propose_idea', { p_id: i.id, p_version: v, p_recommendation: r })
    expect((await go('mia')).error?.code).toBe('PT403'); expect((await go('ann', 1, ' ')).error?.code).toBe('PT422'); expect((await go('ann', 9)).error?.code).toBe('PT409')
    const d = await must(go('ann')) as string; expect((await go('ben', 2)).error?.code).toBe('PT409')
    expect(await must(c.ben.from('ecc_decisions').select().eq('id', d).single())).toMatchObject({ status: 'awaiting_approval', title: 'Raise it', recommendation: 'do it', created_by: id.ann })
    expect(await must(c.ben.from('ecc_notifications').select().eq('entity_id', d))).toHaveLength(1)
    expect((await c.ben.rpc('ecc_decide', { p_id: d, p_version: 2, p_action: 'approve', p_final: 'yes' })).error).toBeNull()
    expect((await must(c.ann.from('ecc_approvals').select().eq('entity_id', d).order('at'))).map((a: any) => [a.action, a.actor])).toEqual([['submit', id.ann], ['approve', id.ben]])
    expect((await rows('scenarios')).find(x => x.id === s.id)).toMatchObject({ version: 1, assumptions: { price: 1 } })
  })
})
describe('approved company direction', () => {
  it('starts as a draft and needs a reason to approve or change, with old and new text kept', async () => {
    expect((await add('direction', { area: 'vision', title: 'M', body: 'b', status: 'approved' })).error?.code).toBe('PT403')
    let r = await must(add('direction', { area: 'vision', section: 'mission', title: 'M' }))
    expect((await save('ann', 'direction', r, { status: 'approved' }, 'ok')).error?.code).toBe('PT422')
    r = await must(save('ann', 'direction', r, { body: 'one' })); expect((await save('ben', 'direction', r, { status: 'approved' })).error?.code).toBe('PT422')
    r = await must(save('ben', 'direction', r, { status: 'approved' }, 'agreed')); expect(r).toMatchObject({ status: 'approved', approved_by: id.ben })
    expect((await save('ann', 'direction', r, { body: 'two' })).error?.code).toBe('PT422'); expect((await c.ann.rpc('ecc_remove', { p_table: 'direction', p_id: r.id })).error).toBeTruthy()
    r = await must(save('ann', 'direction', r, { body: 'two', approved_by: id.ben }, 'clearer')); expect(r.approved_by).toBe(id.ann)
    expect((await must(c.ben.from('ecc_audit').select().eq('entity_id', r.id).eq('field', 'body').eq('reason', 'clearer')))[0]).toMatchObject({ old_value: 'one', new_value: 'two', actor: id.ann })
    expect(await rows('direction', 'mia')).toEqual([]); expect((await must(c.ben.from('ecc_notifications').select().eq('entity_id', r.id))).length).toBeGreaterThan(0)
  })
  it('can require the other executive', async () => {
    await c.ann.from('ecc_workspaces').update({ require_second_approver: true }).eq('id', ws)
    let r = await must(add('direction', { area: 'model', title: 'P', body: 'x' })); expect((await save('ann', 'direction', r, { status: 'approved' }, 'r')).error?.code).toBe('PT403')
    r = await must(save('ben', 'direction', r, { status: 'approved' }, 'r')); expect((await save('ann', 'direction', r, { body: 'y' }, 'r')).error?.code).toBe('PT403')
    await must(save('ann', 'direction', r, { status: 'draft' }, 'rethink')); await c.ann.from('ecc_workspaces').update({ require_second_approver: false }).eq('id', ws)
  })
})
describe('activity log', () => {
  it('keeps the old text of an edited comment and who settled a discussion', async () => {
    const t = await must(add('tasks', { title: 't' })), k = await must(c.ann.from('ecc_comments').insert({ workspace_id: ws, entity_type: 'tasks', entity_id: t.id, body: 'before' }).select().single())
    await must(c.ann.from('ecc_comments').update({ body: 'after' }).eq('id', k.id).select()); await c.ben.rpc('ecc_resolve_comment', { p_id: k.id, p_resolved: true })
    const h = await must(c.ann.from('ecc_audit').select().eq('entity_id', t.id).eq('action', 'updated').order('id')); expect(h.map((x: any) => [x.field, x.old_value, x.new_value, x.actor])).toEqual([['comment', 'before', 'after', id.ann], ['discussion', 'open', 'resolved', id.ben]])
  })
  it('records each import once, with what was new or changed and who asked', async () => {
    const k = await must(c.ann.from('ecc_connections').insert({ workspace_id: ws, provider: 'google_drive', enabled: true, config: { folders: 'F' } }).select().single())
    const sync = async (at: string, items: object[]) => { await must(admin.from('ecc_sync_items').upsert(items.map(x => ({ workspace_id: ws, provider: 'google_drive', kind: 'file', synced_at: at, ...x })), { onConflict: 'workspace_id,provider,external_id' }).select()); await must(admin.from('ecc_connections').update({ last_success_at: at, requested_by: id.ben }).eq('id', k.id).select()) }
    await sync('2030-01-01T00:00:00Z', [{ external_id: '1', title: 'Plan' }, { external_id: '2', title: 'Notes' }]); await sync('2030-01-02T00:00:00Z', [{ external_id: '1', title: 'Plan' }, { external_id: '2', title: 'Notes' }]); await sync('2030-01-03T00:00:00Z', [{ external_id: '1', title: 'Plan v2' }, { external_id: '2', title: 'Notes' }])
    const h = await must(c.ann.from('ecc_audit').select().eq('entity_id', k.id).eq('action', 'imported').order('id')); expect(h.map((x: any) => [x.new_value.new, x.new_value.changed, x.new_value.titles.length, x.actor])).toEqual([[2, 0, 2, id.ben], [0, 1, 1, id.ben]])
    expect((await c.ann.from('ecc_connections').update({ requested_by: id.ben }).eq('id', k.id)).error).toBeTruthy(); expect((await must(c.ann.from('ecc_audit').select().eq('entity_id', k.id).eq('field', 'enabled')))[0].actor).toBe(id.ann)
  })
  it('hides links on finance and knowledge records from people without access, here and in history', async () => {
    for (const entity_type of ['invoices', 'knowledge', 'tasks']) await must(add('documents', { entity_type, entity_id: 'model', title: entity_type, url: 'https://x.test' }))
    expect((await rows('documents', 'mia')).map(d => d.title)).toEqual(['tasks']); expect((await must(c.mia.from('ecc_audit').select().eq('entity_type', 'documents'))).map((a: any) => a.new_value.title)).toEqual(['tasks'])
    expect((await add('documents', { entity_type: 'knowledge', entity_id: 'model', title: 'x', url: 'https://x.test' }, 'mia')).error).toBeTruthy(); expect((await rows('documents')).length).toBe(3)
  })
})
