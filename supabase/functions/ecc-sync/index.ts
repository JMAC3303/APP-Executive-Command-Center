// Brings items in from connected services. Writes only ecc_sync_items and the connection's own status.
// Called by an executive for one provider, or by the scheduler (x-ecc-cron) for everything that is due.
import { admin, env, executive, Problem, serve } from '../_shared/http.ts'
import { PROVIDERS, SyncError } from '../_shared/providers.ts'
const same = async (a: string, b: string) => { const h = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); const [x, y] = [await h(a), await h(b)]; return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0 }
serve(async (r, body) => {
  // The service credentials belong to one company, so only its workspace may use them.
  const ws = env('ECC_SYNC_WORKSPACE_ID'), cron = r.headers.get('x-ecc-cron'), db = admin()
  if (cron) { if (!env('ECC_CRON_SECRET') || !await same(cron, env('ECC_CRON_SECRET'))) throw new Problem(401, 'scheduler', 'The scheduler secret does not match') }
  const by = cron ? null : (await executive(r, body.workspace_id)).id
  if (!ws) throw new Problem(503, 'not-configured', 'The server secret ECC_SYNC_WORKSPACE_ID is not set')
  if (!cron && body.workspace_id !== ws) throw new Problem(403, 'workspace', 'Connections are not set up for this workspace')
  let q = db.from('ecc_connections').select('*').eq('workspace_id', ws).eq('enabled', true); if (!cron) q = q.eq('provider', String(body.provider))
  const { data, error } = await q; if (error) throw error
  const now = Date.now(), due = (data ?? []).filter(c => !cron || !c.last_attempt_at || now - Date.parse(c.last_attempt_at) >= c.interval_minutes * 6e4 - 3e4)
  if (!cron && !due.length) throw new Problem(409, 'off', 'Turn this connection on first')
  const results = await Promise.all(due.map(async c => {
    // Claim it, so two syncs of the same service never overlap. A claim older than ten minutes is abandoned.
    const { data: mine } = await db.from('ecc_connections').update({ status: 'running', last_attempt_at: new Date().toISOString(), requested_by: by }).eq('id', c.id).or(`status.neq.running,last_attempt_at.lt.${new Date(now - 6e5).toISOString()}`).select('id')
    if (!mine?.length) return { provider: c.provider, error: 'A sync is already running' }
    try {
      const items = [...new Map((await PROVIDERS[c.provider](c.config, env)).map(i => [i.external_id, i])).values()], at = new Date().toISOString()
      // Same service and same ID updates the same row. The link to a task here is not in this list, so it is kept.
      for (let i = 0; i < items.length; i += 500) { const { error } = await db.from('ecc_sync_items').upsert(items.slice(i, i + 500).map(x => ({ status: null, person: null, url: null, due_date: null, amount: null, occurred_at: null, ...x, workspace_id: ws, provider: c.provider, synced_at: at })), { onConflict: 'workspace_id,provider,external_id' }); if (error) throw error }
      await db.from('ecc_connections').update({ status: 'ok', last_success_at: at, last_error: null, last_count: items.length }).eq('id', c.id)
      return { provider: c.provider, count: items.length }
    } catch (e) {
      if (!(e instanceof SyncError)) console.error(e)
      const msg = e instanceof SyncError ? e.message : 'The service did not answer. The next sync will try again'
      await db.from('ecc_connections').update({ status: 'error', last_error: msg }).eq('id', c.id)
      return { provider: c.provider, error: msg }
    }
  }))
  return { results }
})
