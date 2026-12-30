// Facts worked out from records. Pure, so the same rules drive the dashboard, the agenda and the tests.
import { addDays, cashForecast, latestBalance, openInvoices, runModel, sum, type Assumptions } from './model.ts'
export type Row = Record<string, any> & { id: string }
export type Data = Record<string, Row[]>
export type Tone = 'good' | 'warn' | 'bad' | 'none' | 'info'
const T = (d: Data, t: string) => d[t] ?? []
const nice = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)
export const quarterOf = (d: string) => ({ year: +d.slice(0, 4), quarter: Math.ceil(+d.slice(5, 7) / 3) })
const quarterDates = (y: number, q: number) => ({ start: `${y}-${String(q * 3 - 2).padStart(2, '0')}-01`, end: addDays(`${q === 4 ? y + 1 : y}-${String(q === 4 ? 1 : q * 3 + 1).padStart(2, '0')}-01`, -1) })

export const activeAccounts = (d: Data, cat?: string, on?: string) => T(d, 'accounts').filter(a => (!cat || a.category === cat) && (on ? (!a.started_on || a.started_on <= on) && (!a.ended_on || a.ended_on > on) && a.status !== 'paused' : a.status === 'active'))

export function mrr(d: Data) {
  const a = activeAccounts(d), known = a.filter(x => x.monthly_billing != null)
  return { value: known.length ? sum(known.map(x => +x.monthly_billing)) : null, accounts: a.length, missing: a.length - known.length }
}

export function monthlyActuals(d: Data, year: number) {
  const by = (rows: Row[], date: string) => Array.from({ length: 12 }, (_, m) => sum(rows.filter(r => r[date]?.startsWith(`${year}-${String(m + 1).padStart(2, '0')}`)).map(r => +r.amount)))
  return { invoiced: by(T(d, 'invoices').filter(i => i.status === 'open'), 'issued_on'), collected: by(T(d, 'payments'), 'received_on'), spent: by(T(d, 'expenses').filter(e => e.status === 'paid'), 'expense_on') }
}

export function cashPosition(d: Data, on: string) {
  const bal = latestBalance(T(d, 'cash_balances') as any, on)
  const from = addDays(on, -90), recent = (rows: Row[], k: string) => rows.filter(r => r[k] > from && r[k] <= on)
  const spent = recent(T(d, 'expenses').filter(e => e.status === 'paid'), 'expense_on'), got = recent(T(d, 'payments'), 'received_on')
  const burn = spent.length ? (sum(spent.map(e => +e.amount)) - sum(got.map(p => +p.amount))) / 3 : null
  return { balance: bal ? +bal.balance : null, asOf: bal?.as_of ?? null, source: (bal as any)?.source ?? null, burn, runway: bal && burn != null && burn > 0 ? +bal.balance / burn : null, records: spent.length + got.length }
}

export const receivables = (d: Data, on: string) => {
  const open = openInvoices(T(d, 'invoices') as any, T(d, 'payments') as any)
  return { total: sum(open.map(i => i.owed)), overdue: sum(open.filter(i => i.due_on < on).map(i => i.owed)), count: open.length, open }
}

export const TARGET_LABELS: Record<string, string> = { strategic: 'Strategic partners', managed: 'Managed clients', churches: 'Churches', agents: 'Active agents', referral_partners: 'Referral partners', referral_projects: 'Paid referral projects' }
/** The actual for a quarter, or null when it has not started or was not recorded. Never the target. */
export function actualFor(d: Data, metric: string, year: number, quarter: number, on: string): { value: number | null; source: string } {
  const { start, end } = quarterDates(year, quarter)
  if (start > on) return { value: null, source: 'Not started' }
  const logged = T(d, 'metrics').filter(m => m.metric === metric && m.period >= start && m.period <= end).sort((a, b) => (a.period + a.created_at).localeCompare(b.period + b.created_at)).at(-1)
  if (logged) return { value: +logged.value, source: `${logged.source}, ${logged.period}` }
  const at = end < on ? end : on, live = end >= on
  if (metric === 'strategic' || metric === 'managed') return { value: activeAccounts(d, metric, at).length, source: 'Client records' }
  if (metric === 'churches') return { value: activeAccounts(d, 'saas', at).length, source: 'Subscription client records' }
  if (metric === 'referral_projects') return { value: T(d, 'referral_projects').filter(p => p.status === 'paid' && p.received_on >= start && p.received_on <= end).length, source: 'Referred projects marked paid' }
  if (live && (metric === 'agents' || metric === 'referral_partners')) return { value: T(d, metric).filter(a => a.active).length, source: 'Active records today' }
  return { value: null, source: 'Not recorded for this quarter' }
}
export function targetTone(actual: number | null, target: number, year: number, quarter: number, on: string): Tone {
  if (actual == null) return 'none'
  if (actual >= target) return 'good'
  const { start, end } = quarterDates(year, quarter)
  if (end < on) return 'bad'
  const left = days(on, end) / days(start, end)
  return left < 0.34 ? 'bad' : 'warn'
}

export function agentStats(d: Data, a: Row) {
  const opps = T(d, 'opportunities').filter(o => o.agent_id === a.id), won = ['contract_signed', 'payment_received', 'onboarding', 'active_customer']
  const accounts = new Set(T(d, 'accounts').filter(x => x.agent_id === a.id).map(x => x.id))
  const inv = new Set(T(d, 'invoices').filter(i => accounts.has(i.account_id)).map(i => i.id))
  const collected = sum(T(d, 'payments').filter(p => inv.has(p.invoice_id)).map(p => +p.amount)), paid = sum(T(d, 'agent_payments').filter(p => p.agent_id === a.id).map(p => +p.amount))
  const rate = a.commission_rate == null ? null : +a.commission_rate, closed = opps.filter(o => won.includes(o.stage)).length
  const earned = rate == null ? null : collected * rate / 100
  return { leads: opps.length, qualified: opps.filter(o => !['new_lead', 'lost'].includes(o.stage)).length, clients: accounts.size, contractValue: sum(opps.filter(o => won.includes(o.stage)).map(o => +(o.contract_value ?? 0))), collected, earned, paid, owed: earned == null ? null : earned - paid, conversion: opps.length ? closed / opps.length : null }
}

export function capacityLoad(d: Data) {
  const c = T(d, 'capacity')[0]
  const level = (cat: string, max: unknown, floor: unknown) => {
    const a = activeAccounts(d, cat), bill = a.filter(x => x.monthly_billing != null)
    const hours = a.map(x => x.monthly_hours ?? c?.[cat === 'strategic' ? 'hours_strategic' : cat === 'managed' ? 'hours_managed' : 'hours_church_support'] ?? null)
    const h = hours.some(x => x == null) ? null : sum(hours.map(Number)), rev = bill.length === a.length ? sum(bill.map(x => +x.monthly_billing)) : null
    const cost = h == null || c?.hourly_cost == null ? null : h * +c.hourly_cost + sum(a.map(x => +(x.monthly_cost ?? 0)))
    return { cat, count: a.length, max: max == null ? null : +max, floor: floor == null ? null : +floor, revenue: rev, missingBilling: a.length - bill.length, hours: h, cost, margin: rev == null || cost == null || !rev ? null : (rev - cost) / rev, below: a.filter(x => floor != null && x.monthly_billing != null && +x.monthly_billing < +floor!) }
  }
  const levels = [level('strategic', c?.max_strategic, c?.floor_strategic), level('managed', c?.max_managed, c?.floor_managed), level('saas', c?.max_saas, null)]
  const need = levels.some(l => l.hours == null) ? null : sum(levels.map(l => l.hours!)), team = c?.team_hours == null ? null : +c.team_hours
  return { settings: c ?? null, levels, need, team, load: need == null || !team ? null : need / team }
}

/** Hours the plan would need, month by month, next to the hours the team has. */
export function plannedHours(a: Assumptions, c: Row | null) {
  if (!c || [c.hours_strategic, c.hours_managed, c.hours_church_onboarding, c.hours_church_support, c.team_hours].some(x => x == null)) return null
  const s = Object.fromEntries(runModel(a).streams.map(x => [x.key, x])), z = Array(12).fill(0)
  const act = (k: string): number[] => s[k]?.active ?? z
  return z.map((_, t) => {
    const add = Math.max(0, act('church')[t] - (act('church')[t - 1] ?? 0) * (1 - (s.church?.churn ?? 0) / 100))
    return act('strategic')[t] * +c.hours_strategic + act('managed')[t] * +c.hours_managed + act('church')[t] * +c.hours_church_support + add * +c.hours_church_onboarding
  })
}

export interface Finding { id: string; group: 'Overdue' | 'Needs approval' | 'Blocked' | 'Money' | 'Targets' | 'Coming up' | 'Unassigned' | 'Conflicting information' | 'Connections'; tone: Tone; title: string; why: string; table: string; row?: string }
/** Where a shared idea stands. Only an approved decision makes it official. */
export function ideaStage(i: Row, decisions: Row[]): { key: 'idea' | 'clarify' | 'aside' | 'proposal' | 'official' | 'rejected'; label: string; tone: Tone } {
  const d = i.decision_id ? decisions.find(x => x.id === i.decision_id) : null
  if (d) return ['approved', 'implemented'].includes(d.status) ? { key: 'official', label: 'Official decision', tone: 'good' } : d.status === 'rejected' ? { key: 'rejected', label: 'Rejected', tone: 'bad' } : { key: 'proposal', label: d.status === 'awaiting_approval' ? 'Proposal, waiting for approval' : 'Proposal, under discussion', tone: 'warn' }
  if (i.status === 'clarify') return { key: 'clarify', label: 'Needs clarification', tone: 'warn' }
  return i.status === 'set_aside' ? { key: 'aside', label: 'Set aside', tone: 'none' } : { key: 'idea', label: 'Brainstorming', tone: 'none' }
}
export interface Clash { table: string; row: Row; title: string; why: string }
/** Places where two records give different answers to the same business question. */
export function planClashes(d: Data): Clash[] {
  const out: Clash[] = [], official = T(d, 'plan_versions').find(p => p.status === 'official'), usd = (v: unknown) => '$' + Number(v).toLocaleString('en-US')
  if (official) {
    const s = T(d, 'scenarios').find(x => x.id === official.scenario_id), was = official.snapshot.assumptions as Record<string, unknown>
    if (s) { const n = [...new Set([...Object.keys(was), ...Object.keys(s.assumptions)])].filter(k => JSON.stringify(was[k] ?? null) !== JSON.stringify(s.assumptions[k] ?? null)).length; if (n) out.push({ table: 'scenarios', row: s, title: `${s.name} scenario`, why: `${n} assumption${n === 1 ? '' : 's'} changed since it became the official plan` }) }
    for (const t of official.snapshot.targets as Row[]) { const now = T(d, 'targets').find(x => x.metric === t.metric && x.year === t.year && x.quarter === t.quarter); if (now && +now.target !== +t.target) out.push({ table: 'targets', row: now, title: `${TARGET_LABELS[t.metric] ?? t.metric}, quarter ${t.quarter} ${t.year}`, why: `Target is ${+now.target} here and ${+t.target} in the official plan` }) }
  }
  const s = official ? { name: 'official plan', assumptions: official.snapshot.assumptions } : T(d, 'scenarios')[0] && { name: `${T(d, 'scenarios')[0].name} scenario`, assumptions: T(d, 'scenarios')[0].assumptions }
  if (s) for (const p of T(d, 'products')) { const price = p.approved_price ?? p.proposed_price, m = p.model_key ? s.assumptions[p.model_key + '.price'] : null; if (price != null && m != null && +price !== +m) out.push({ table: 'products', row: p, title: `${p.name} price`, why: `${usd(price)} on the product and ${usd(m)} in the ${s.name}` }) }
  return out
}
const OPEN_DECISION = ['proposed', 'under_discussion', 'changes_requested', 'awaiting_approval']

/** Every finding names the record it came from. Nothing here is a guess. */
export function findings(d: Data, on: string, finance: boolean): Finding[] {
  const out: Finding[] = [], soon = addDays(on, 14)
  const add = (group: Finding['group'], tone: Tone, table: string, row: Row | null, title: string, why: string) => out.push({ id: [group, table, row?.id, title, why].join(':'), group, tone, title, why, table, row: row?.id })
  const dated = (table: string, key: string, open: (r: Row) => boolean, title: string) => {
    for (const r of T(d, table).filter(open)) {
      if (r[key] && r[key] < on) add('Overdue', 'bad', table, r, r[title], `Due ${nice(r[key])}, ${days(r[key], on)} day${days(r[key], on) === 1 ? '' : 's'} ago`)
      else if (r[key] && r[key] <= soon) add('Coming up', 'warn', table, r, r[title], `Due ${nice(r[key])}`)
      if (!r.owner_id && ['high', 'critical'].includes(r.priority)) add('Unassigned', 'warn', table, r, r[title], `${r.priority === 'critical' ? 'Critical' : 'High priority'} with no owner`)
    }
  }
  dated('tasks', 'due_date', t => t.status !== 'done', 'title')
  dated('decisions', 'deadline', x => OPEN_DECISION.includes(x.status), 'title')
  dated('requirements', 'due_date', r => ['open', 'defining'].includes(r.status), 'title')
  dated('milestones', 'due_date', m => m.acceptance_status !== 'approved', 'title')
  for (const t of T(d, 'tasks').filter(x => x.status === 'blocked')) add('Blocked', 'bad', 'tasks', t, t.title, 'Marked blocked')
  for (const x of T(d, 'task_dependencies')) {
    const a = T(d, 'tasks').find(t => t.id === x.task_id), b = T(d, 'tasks').find(t => t.id === x.depends_on_id)
    if (a && b && a.status !== 'done' && b.status !== 'done' && a.due_date && b.due_date && b.due_date > a.due_date) add('Conflicting information', 'warn', 'tasks', a, a.title, `Due ${nice(a.due_date!)}, but it waits for “${b.title}”, due ${nice(b.due_date!)}`)
  }
  for (const m of T(d, 'milestones')) {
    if (m.dev_status === 'blocked') add('Blocked', 'bad', 'milestones', m, m.title, 'Development is blocked')
    if (m.payment_status === 'requested') add('Needs approval', 'warn', 'milestones', m, `Payment: ${m.title}`, 'Payment requested')
    if (m.dev_status === 'delivered' && m.test_result === 'passed' && m.acceptance_status === 'pending') add('Needs approval', 'warn', 'milestones', m, `Accept: ${m.title}`, 'Delivered and passed testing')
    if (m.acceptance_status !== 'approved') {
      const gaps = [!m.owner_id && 'owner', !m.due_date && 'deadline', !m.acceptance_criteria && 'acceptance criteria'].filter(Boolean)
      if (gaps.length) add('Unassigned', 'warn', 'milestones', m, m.title, `Missing ${gaps.join(', ')}`)
      const p = T(d, 'products').find(x => x.id === m.product_id), launch = p?.approved_launch ?? p?.proposed_launch
      if (launch && m.due_date > launch) add('Conflicting information', 'warn', 'milestones', m, m.title, `Due ${nice(m.due_date!)}, after ${p!.name} is planned to launch on ${nice(launch!)}`)
    }
  }
  for (const x of T(d, 'decisions').filter(x => x.status === 'awaiting_approval')) add('Needs approval', 'warn', 'decisions', x, x.title, 'Waiting for a leadership decision')
  for (const p of T(d, 'products').filter(p => !['live', 'paused'].includes(p.stage))) {
    const launch = p.approved_launch ?? p.proposed_launch
    if (p.readiness === 'blocked') add('Blocked', 'bad', 'products', p, p.name, 'Launch readiness is blocked')
    if (launch && launch < on) add('Overdue', 'bad', 'products', p, `${p.name} launch`, `Planned for ${nice(launch!)} and not live`)
    else if (launch && launch <= addDays(on, 45) && !['ready', 'on_track'].includes(p.readiness)) add('Coming up', 'warn', 'products', p, `${p.name} launch`, `Planned for ${nice(launch!)}, readiness: ${String(p.readiness).replace('_', ' ')}`)
    if (launch && p.go_no_go_date && p.go_no_go_date > launch) add('Conflicting information', 'warn', 'products', p, p.name, `Go or no-go date ${nice(p.go_no_go_date!)} is after the launch date ${nice(launch!)}`)
  }
  for (const i of T(d, 'sync_items').filter(i => i.linked_type === 'tasks' && i.due_date)) {
    const t = T(d, 'tasks').find(t => t.id === i.linked_id)
    if (t?.due_date && t.due_date !== i.due_date) add('Conflicting information', 'warn', 'tasks', t, t.title, `Due ${nice(t.due_date!)} here and ${nice(i.due_date!)} in ${i.provider}`)
  }
  for (const c of T(d, 'connections').filter(c => c.enabled)) {
    const age = c.last_success_at ? (Date.now() - Date.parse(c.last_success_at)) / 6e4 : Infinity
    if (c.status === 'error') add('Connections', 'bad', 'connections', c, c.provider, c.last_error ?? 'The last sync failed')
    else if (age > c.interval_minutes * 2) add('Connections', 'warn', 'connections', c, c.provider, c.last_success_at ? `Last synced ${c.last_success_at.slice(0, 16).replace('T', ' ')} UTC` : 'Never synced')
  }
  for (const i of T(d, 'ideas')) {
    const s = ideaStage(i, T(d, 'decisions')).key
    if (i.kind === 'conflict' && ['idea', 'clarify', 'proposal'].includes(s)) add('Conflicting information', 'warn', 'ideas', i, i.title, 'Flagged by leadership')
  }
  const { year, quarter } = quarterOf(on)
  for (const t of T(d, 'targets').filter(t => t.year === year && t.quarter === quarter)) {
    if (!finance && ['agents', 'referral_partners', 'referral_projects'].includes(t.metric)) continue
    const a = actualFor(d, t.metric, year, quarter, on), tone = targetTone(a.value, +t.target, year, quarter, on)
    if (a.value != null && tone !== 'good') add('Targets', tone, 'targets', t, `${TARGET_LABELS[t.metric] ?? t.metric}: ${a.value} of ${+t.target}`, `Quarter ${quarter} target. Actual from: ${a.source}`)
  }
  if (finance) {
    const r = receivables(d, on), cash = cashPosition(d, on)
    for (const i of r.open.filter(i => i.due_on < on)) add('Money', 'bad', 'invoices', i as any, `Invoice ${i.number}, ${i.customer}`, `$${i.owed.toLocaleString('en-US')} is ${days(i.due_on, on)} days late`)
    if (cash.balance == null) add('Money', 'bad', 'cash_balances', null, 'Cash balance is missing', 'Record the bank balance to see runway and the cash forecast')
    else if (cash.asOf! < addDays(on, -14)) add('Money', 'warn', 'cash_balances', null, 'Cash balance is out of date', `Last recorded ${nice(cash.asOf!)}`)
    const f = cashForecast({ balances: T(d, 'cash_balances'), invoices: T(d, 'invoices'), payments: T(d, 'payments'), expenses: T(d, 'expenses'), milestones: T(d, 'milestones') } as any, on)
    if (f.short) add('Money', 'bad', 'cash_balances', null, 'Cash runs short', `Recorded invoices and costs take cash below zero in the week of ${nice(f.short.from!)}`)
    for (const s of T(d, 'scenarios').slice(0, 1)) {
      const m = runModel(s.assumptions)
      if (m.founder.status === 'missing' || m.founder.status === 'unconfirmed') add('Money', 'warn', 'scenarios', s, 'Founder pay is not confirmed', 'Profit is shown before founder pay until it is')
      if (m.cash == null) add('Money', 'warn', 'scenarios', s, 'Opening cash is missing from the plan', 'Runway cannot be worked out')
    }
    for (const x of planClashes(d)) add('Conflicting information', 'warn', x.table, x.row, x.title, x.why)
    const c = capacityLoad(d)
    for (const l of c.levels) {
      if (l.max != null && l.count > l.max) add('Money', 'bad', 'capacity', c.settings as Row, `Too many ${l.cat} accounts`, `${l.count} active, limit ${l.max}`)
      for (const a of l.below.filter(a => ['none', 'needs_decision'].includes(a.floor_decision))) add('Needs approval', 'warn', 'accounts', a, `${a.name} pays below the minimum`, `$${(+a.monthly_billing).toLocaleString('en-US')} a month, minimum $${l.floor!.toLocaleString('en-US')}`)
    }
    if (c.load != null && c.load > 1) add('Money', 'bad', 'capacity', c.settings as Row, 'Team is overloaded', `${Math.round(c.need!)} hours needed, ${c.team} available`)
    for (const a of T(d, 'agents').filter(a => a.active && (a.agreement_status !== 'signed' || a.commission_rate == null))) add('Unassigned', 'warn', 'agents', a, a.name, a.agreement_status !== 'signed' ? 'No signed commission agreement recorded' : 'Commission rate is missing')
    for (const p of T(d, 'plan_versions').filter(p => p.status === 'proposed')) add('Needs approval', 'warn', 'plan_versions', p, `Plan ${p.number}: ${p.title}`, 'Proposed as the official plan')
  }
  return out
}
