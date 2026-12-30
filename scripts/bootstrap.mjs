// Creates a workspace from a JSON file (or the demonstration set) and prints a one-time sign-in link for each executive.
// Usage: SUPABASE_URL=... SUPABASE_SECRET_KEY=... npm run bootstrap -- (--demo | --data private/plan.json) --exec "Name:email" --exec "Name:email" --app https://your-app
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { fileURLToPath } from 'node:url'

const ORDER = ['people', 'contractors', 'products', 'decisions', 'product_pillars', 'glossary', 'requirements', 'agents', 'referral_partners', 'referral_projects', 'accounts', 'opportunities', 'milestones', 'tasks', 'task_dependencies', 'targets', 'metrics', 'capacity', 'scenarios', 'invoices', 'payments', 'expenses', 'cash_balances', 'agent_payments', 'documents', 'direction', 'ideas']

export async function bootstrap(db, file, execs, { app, link = true } = {}) {
  const extra = Object.keys(file.tables).filter(t => !ORDER.includes(t)); if (extra.length) throw new Error('Unknown record types: ' + extra.join(', '))
  const must = async q => { const { data, error } = await q; if (error) throw new Error(error.message + (error.details ? ` (${error.details})` : '')); return data }
  if ((await must(db.from('ecc_workspaces').select('id').eq('name', file.workspace.name))).length) throw new Error(`A workspace called “${file.workspace.name}” already exists. Nothing was changed.`)
  const ws = (await must(db.from('ecc_workspaces').insert({ name: file.workspace.name, is_demo: !!file.workspace.is_demo }).select().single())).id
  try {
    const keys = {}, resolve = v => typeof v === 'string' && v.startsWith('@') ? keys[v.slice(1)] ?? (() => { throw new Error(`Nothing is called ${v}`) })() : v
    for (const t of ORDER) for (const { _key, ...row } of file.tables[t] ?? []) {
      const r = await must(db.from('ecc_' + t).insert({ workspace_id: ws, ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, resolve(v)])) }).select('id').single()).catch(e => { throw new Error(`${t}: ${e.message}`) })
      if (_key) keys[_key] = r.id
    }
    for (const e of execs) await must(db.from('ecc_invites').insert({ workspace_id: ws, email: e.email.toLowerCase(), display_name: e.name, role: 'executive', can_view_finance: true }))
  } catch (e) { await db.from('ecc_workspaces').delete().eq('id', ws); throw e }
  const links = []
  if (link) for (const e of execs) {
    let r = await db.auth.admin.generateLink({ type: 'invite', email: e.email, options: { redirectTo: app } })
    if (r.error) r = await db.auth.admin.generateLink({ type: 'recovery', email: e.email, options: { redirectTo: app } })
    links.push({ name: e.name, link: r.data?.properties?.action_link ?? 'No link: ' + r.error?.message })
  }
  return { ws, links }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), one = k => a[a.indexOf(k) + 1], has = k => a.includes(k), url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY
  const execs = a.flatMap((x, i) => x === '--exec' ? [a[i + 1]] : []).map(s => { const i = s.lastIndexOf(':'); return { name: s.slice(0, i), email: s.slice(i + 1) } })
  if (!url || !key || has('--demo') === has('--data') || !execs.length || !has('--app')) { console.error('Needs SUPABASE_URL and SUPABASE_SECRET_KEY, one of --demo or --data FILE, --app URL, and at least one --exec "Name:email".'); process.exit(1) }
  const file = has('--demo') ? (await import('./demo-data.mjs')).demo() : JSON.parse(readFileSync(one('--data'), 'utf8'))
  try { const r = await bootstrap(createClient(url, key, { auth: { persistSession: false } }), file, execs, { app: one('--app') }); console.log(`Workspace created. ID: ${r.ws}\nOne-time links. Send each one privately:`); for (const l of r.links) console.log(`${l.name}: ${l.link}`) } catch (e) { console.error(e.message); process.exit(1) }
}
