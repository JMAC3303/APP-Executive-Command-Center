// Read-only adapters. Each returns plain items; none can write to the other service or to the plan.
export interface Item { external_id: string; kind: string; title: string; status?: string | null; person?: string | null; url?: string | null; due_date?: string | null; amount?: number | null; occurred_at?: string | null }
type Env = (k: string) => string
const list = (v: unknown) => String(v ?? '').split(',').map(s => s.trim()).filter(Boolean)
const cut = (s: unknown, n = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || 'Untitled'
export class SyncError extends Error {}
const need = (env: Env, k: string) => { const v = env(k); if (!v) throw new SyncError(`The server secret ${k} is not set`); return v }
const ids = (v: unknown, what: string) => { const l = list(v); if (!l.length) throw new SyncError(`Add ${what} first`); return l }
async function get(url: string, headers: Record<string, string>, name: string) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) })
  if (r.status === 401 || r.status === 403) throw new SyncError(`${name} refused the saved credentials`)
  if (r.status === 404) throw new SyncError(`${name} could not find something in the settings here`)
  if (r.status === 429) throw new SyncError(`${name} asked us to slow down. The next sync will try again`)
  if (!r.ok) throw new SyncError(`${name} answered with an error (${r.status})`)
  return { body: await r.json(), headers: r.headers }
}
const MAX_PAGES = 20
const b64 = (b: ArrayBuffer | string) => btoa(typeof b === 'string' ? b : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function googleToken(json: string, base: string) {
  let k: { client_email: string; private_key: string }; try { k = JSON.parse(json); if (!k.client_email || !k.private_key) throw 0 } catch { throw new SyncError('ECC_GOOGLE_SERVICE_ACCOUNT is not a service account key') }
  const now = Math.floor(Date.now() / 1000), head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ iss: k.client_email, scope: 'https://www.googleapis.com/auth/drive.metadata.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(k.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const jwt = head + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head)))
  const r = await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }), signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw new SyncError('Google Drive refused the saved credentials'); return (await r.json()).access_token as string
}
export const PROVIDERS: Record<string, (config: Record<string, unknown>, env: Env) => Promise<Item[]>> = {
  async slack(c, env) {
    const h = { authorization: `Bearer ${need(env, 'ECC_SLACK_TOKEN')}` }, base = env('ECC_SLACK_URL') || 'https://slack.com/api', out: Item[] = [], names: Record<string, string> = {}
    for (const ch of ids(c.channels, 'at least one channel ID')) {
      const { body } = await get(`${base}/conversations.history?channel=${encodeURIComponent(ch)}&limit=100`, h, 'Slack')
      if (!body.ok) throw new SyncError(body.error === 'not_in_channel' ? `Invite the Slack app to channel ${ch}` : `Slack said: ${body.error}`)
      for (const m of body.messages ?? []) if (!m.subtype && m.text) {
        if (m.user && !(m.user in names)) { const u = await get(`${base}/users.info?user=${m.user}`, h, 'Slack').catch(() => null); names[m.user] = u?.body?.user?.real_name ?? '' }
        out.push({ external_id: `${ch}:${m.ts}`, kind: 'message', title: cut(m.text), person: names[m.user] || null, url: `https://slack.com/archives/${ch}/p${String(m.ts).replace('.', '')}`, occurred_at: new Date(Number(m.ts) * 1000).toISOString() })
      }
    }
    return out
  },
  async clickup(c, env) {
    const h = { authorization: need(env, 'ECC_CLICKUP_TOKEN') }, base = env('ECC_CLICKUP_URL') || 'https://api.clickup.com/api/v2', out: Item[] = []
    for (const l of ids(c.lists, 'at least one list ID')) for (let page = 0; page < MAX_PAGES; page++) {
      const { body } = await get(`${base}/list/${encodeURIComponent(l)}/task?page=${page}&include_closed=true&subtasks=true`, h, 'ClickUp')
      for (const t of body.tasks ?? []) out.push({ external_id: t.id, kind: 'task', title: cut(t.name), status: t.status?.status, person: (t.assignees ?? []).map((a: { username: string }) => a.username).join(', ') || null, url: t.url, due_date: t.due_date ? new Date(Number(t.due_date)).toISOString().slice(0, 10) : null, occurred_at: t.date_updated ? new Date(Number(t.date_updated)).toISOString() : null })
      if (body.last_page !== false) break
    }
    return out
  },
  async github(c, env) {
    const h = { authorization: `Bearer ${need(env, 'ECC_GITHUB_TOKEN')}`, accept: 'application/vnd.github+json', 'user-agent': 'executive-command-center' }, base = env('ECC_GITHUB_URL') || 'https://api.github.com', out: Item[] = []
    for (const repo of ids(c.repos, 'at least one repository')) { if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new SyncError(`“${repo}” is not a repository. Use owner/name`)
      for (let page = 1; page <= 3; page++) { const { body } = await get(`${base}/repos/${repo}/issues?state=all&sort=updated&per_page=100&page=${page}`, h, 'GitHub')
        for (const i of body) out.push({ external_id: `${repo}#${i.number}`, kind: i.pull_request ? 'pull request' : 'issue', title: cut(i.title), status: i.pull_request?.merged_at ? 'merged' : i.state, person: i.assignee?.login ?? i.user?.login, url: i.html_url, due_date: i.milestone?.due_on?.slice(0, 10) ?? null, occurred_at: i.updated_at })
        if (body.length < 100) break } }
    return out
  },
  async gohighlevel(c, env) {
    const h = { authorization: `Bearer ${need(env, 'ECC_GHL_TOKEN')}`, version: '2021-07-28', accept: 'application/json' }, base = env('ECC_GHL_URL') || 'https://services.leadconnectorhq.com', loc = ids(c.location, 'the location ID')[0], out: Item[] = [], stages: Record<string, string> = {}
    const p = await get(`${base}/opportunities/pipelines?locationId=${encodeURIComponent(loc)}`, h, 'GoHighLevel'); for (const x of p.body.pipelines ?? []) for (const s of x.stages ?? []) stages[s.id] = s.name
    for (let page = 1; page <= MAX_PAGES; page++) { const { body } = await get(`${base}/opportunities/search?location_id=${encodeURIComponent(loc)}&limit=100&page=${page}`, h, 'GoHighLevel')
      for (const o of body.opportunities ?? []) out.push({ external_id: o.id, kind: 'opportunity', title: cut(o.name), status: stages[o.pipelineStageId] ?? o.status, person: o.contact?.name ?? null, amount: o.monetaryValue ?? null, occurred_at: o.updatedAt ?? null })
      if ((body.opportunities ?? []).length < 100) break }
    return out
  },
  async google_drive(c, env) {
    const folders = ids(c.folders, 'at least one folder ID'), token = await googleToken(need(env, 'ECC_GOOGLE_SERVICE_ACCOUNT'), env('ECC_GOOGLE_TOKEN_URL') || 'https://oauth2.googleapis.com'), base = env('ECC_GOOGLE_URL') || 'https://www.googleapis.com', out: Item[] = []
    for (const f of folders) { if (!/^[\w-]+$/.test(f)) throw new SyncError(`“${f}” is not a folder ID`); let next = ''
      for (let i = 0; i < MAX_PAGES; i++) { const { body } = await get(`${base}/drive/v3/files?${new URLSearchParams({ q: `'${f}' in parents and trashed = false`, pageSize: '200', fields: 'nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime,lastModifyingUser(displayName))', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(next ? { pageToken: next } : {}) })}`, { authorization: `Bearer ${token}` }, 'Google Drive')
        for (const x of body.files ?? []) out.push({ external_id: x.id, kind: 'file', title: cut(x.name), person: x.lastModifyingUser?.displayName ?? null, url: x.webViewLink, occurred_at: x.modifiedTime })
        next = body.nextPageToken; if (!next) break } }
    return out
  },
}
