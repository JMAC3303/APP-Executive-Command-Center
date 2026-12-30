// Guided first import. Usage: npm run setup -- https://REF.supabase.co https://YOUR_APP
// The secret key is typed in hidden, used once and never saved.
import { copyFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { createClient } from '@supabase/supabase-js'
import { bootstrap } from './bootstrap.mjs'

const stop = m => { console.error(`\nSTOPPED: ${m}\nNothing was imported.`); process.exit(1) }
const [url, app] = process.argv.slice(2)
if (![url, app].every(u => /^https?:\/\/[^/]+\/?$/.test(u ?? ''))) stop('Give the Supabase address and the app address.')

const plan = 'private/plan.json'
if (!existsSync(plan)) {
  const dir = join(homedir(), 'Downloads')
  let found = []
  try { found = readdirSync(dir).filter(f => /^plan.*\.json$/i.test(f)).map(f => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs) } catch { /* no access to Downloads */ }
  if (!found.length) stop('plan.json is not in Downloads. Download it from the chat, then run this again.')
  mkdirSync('private', { recursive: true }); copyFileSync(found[0], plan); chmodSync(plan, 0o600)
}
let file; try { file = JSON.parse(readFileSync(plan, 'utf8')) } catch { stop('plan.json could not be read. Download it again.') }
const people = (file.tables?.people ?? []).filter(p => p.kind === 'executive').map(p => p.name)
if (!file.workspace?.name || !people.length) stop('plan.json is not the right file.')
console.log(`Found the plan for “${file.workspace.name}”.`)

let hide = false
const output = new Writable({ write(c, _e, done) { if (!hide) process.stdout.write(c); done() } })
const rl = createInterface({ input: process.stdin, output, terminal: true })
rl.on('SIGINT', () => stop('You cancelled.'))
const ask = (q, secret) => new Promise(ok => { if (secret) { process.stdout.write(q); hide = true } rl.question(secret ? '' : q, a => { hide = false; if (secret) process.stdout.write('\n'); ok(a.trim()) }) })

let key
for (;;) { key = await ask('\nPaste the Supabase secret key and press Return (it stays hidden): ', true); if (/^sb_secret_\S+$/.test(key)) break; console.log('That is not a secret key. It starts with sb_secret_') }
const execs = []
for (const name of people) for (;;) {
  const email = await ask(`Email address for ${name}: `)
  if (!/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email)) console.log('That does not look like an email address.')
  else if (execs.some(e => e.email.toLowerCase() === email.toLowerCase())) console.log('Each person needs their own email address.')
  else { execs.push({ name, email }); break }
}
rl.close()
console.log('\nImporting…')
const db = createClient(url, key, { auth: { persistSession: false } })
try {
  const r = await bootstrap(db, file, execs, { app })
  const { count, error } = await db.from('ecc_products').select('id', { count: 'exact', head: true }).eq('workspace_id', r.ws)
  if (error || count !== (file.tables.products ?? []).length) throw new Error('The import could not be confirmed.')
  console.log(`\nIMPORT COMPLETE. Workspace created and checked.\n\nPrivate one-time links. Do not share or screenshot them:`)
  for (const l of r.links) console.log(`\n${l.name}:\n${l.link}`)
} catch (e) { console.error(`\nIMPORT DID NOT FINISH: ${/permission denied|api key|jwt/i.test(e.message) ? 'Supabase did not accept that secret key. Copy it again from this project.' : e.message}`); process.exit(1) }
