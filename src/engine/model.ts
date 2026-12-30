// Financial model. Pure functions: assumptions in, twelve months out. No plan figure lives in this file.
// Assumptions are one flat object so every number has its own history, comments and conflict check.

export type Kind = 'service' | 'saas' | 'share'
export type Value = number | string | number[] | null
export type Assumptions = Record<string, Value>
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface Stream {
  key: string; label: string; kind: Kind; price: number; adds: number[]; factor: number; delay: number; churn: number; lag: number
  share: number; delivery: number; software: number; support: number; accountCost: number; commission: number
}
export interface FieldDef { key: string; label: string; unit: 'money' | 'pct' | 'months' | 'days' | 'count' | 'monthly' | 'monthlyMoney' | 'text' | 'yesno' | 'month'; help?: string; nullable?: boolean }

export const STREAM_FIELDS: (FieldDef & { kinds?: Kind[] })[] = [
  { key: 'price', label: 'Price', unit: 'money', help: 'Per account per month, or the full project value for a referral share' },
  { key: 'share', label: 'Our share of the project', unit: 'pct', kinds: ['share'] },
  { key: 'adds', label: 'New per month', unit: 'monthly' },
  { key: 'factor', label: 'Share of planned acquisitions reached', unit: 'pct', help: '100% means every planned new account is won' },
  { key: 'delay', label: 'Launch delay', unit: 'months' },
  { key: 'churn', label: 'Accounts lost per month', unit: 'pct', kinds: ['service', 'saas'], help: 'Retention is 100% minus this' },
  { key: 'lag', label: 'Days until paid', unit: 'days' },
  { key: 'delivery', label: 'Delivery cost', unit: 'pct', kinds: ['service'], help: 'Percent of billing' },
  { key: 'software', label: 'Product software cost', unit: 'pct', kinds: ['saas'], help: 'Percent of billing' },
  { key: 'support', label: 'Onboarding and support cost', unit: 'pct', kinds: ['saas'], help: 'Percent of billing' },
  { key: 'account_cost', label: 'Software cost per account', unit: 'money', kinds: ['service', 'saas'], help: 'Per account per month' },
  { key: 'commission', label: 'Sales commission', unit: 'pct', help: 'Planning rate only. Each agent has their own agreed rate' },
]
export const GENERAL_FIELDS: { title: string; fields: FieldDef[] }[] = [
  { title: 'Where we are today', fields: [
    { key: 'now.billing', label: 'Current monthly billing', unit: 'money', nullable: true },
    { key: 'now.payroll', label: 'Current monthly payroll', unit: 'money', nullable: true },
    { key: 'now.software', label: 'Current monthly software', unit: 'money', nullable: true },
    { key: 'now.other', label: 'Other current monthly bills', unit: 'money', nullable: true },
    { key: 'now.receivables', label: 'Money owed to us', unit: 'money', nullable: true },
  ] },
  { title: 'Existing accounts', fields: [
    { key: 'existing.billing', label: 'Monthly billing kept', unit: 'money' },
    { key: 'existing.churn', label: 'Billing lost per month', unit: 'pct' },
    { key: 'existing.lag', label: 'Days until paid', unit: 'days' },
  ] },
  { title: 'Costs', fields: [
    { key: 'cost.payroll', label: 'Payroll per month', unit: 'money' },
    { key: 'cost.salary_reserve', label: 'Salary reserve per month', unit: 'money' },
    { key: 'cost.hires', label: 'Client-service hires', unit: 'monthlyMoney' },
    { key: 'cost.software', label: 'Base software per month', unit: 'money' },
    { key: 'cost.other', label: 'Other bills per month', unit: 'money' },
    { key: 'cost.builds', label: 'Outsourced development', unit: 'monthlyMoney' },
    { key: 'factor.delivery', label: 'Delivery cost level', unit: 'pct', help: '100% is as planned. 120% is a fifth higher' },
    { key: 'factor.dev', label: 'Development cost level', unit: 'pct', help: '100% is as planned' },
  ] },
  { title: 'Founder pay', fields: [
    { key: 'founder.monthly', label: 'Founder pay per month, total', unit: 'money', nullable: true },
    { key: 'founder.in_payroll', label: 'Already inside payroll?', unit: 'yesno', nullable: true },
  ] },
  { title: 'Cash', fields: [
    { key: 'cash.opening', label: 'Opening cash on 1 January', unit: 'money', nullable: true },
    { key: 'cash.receivables_month', label: 'Month existing invoices get paid', unit: 'month' },
    { key: 'cash.reserve', label: 'Reserve we never want to go below', unit: 'money', nullable: true },
  ] },
]

const num = (v: Value | undefined, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const opt = (v: Value | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const months = (v: Value | undefined) => Array.from({ length: 12 }, (_, i) => num(Array.isArray(v) ? v[i] : 0))
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
export const quarters = (a: number[]) => [0, 3, 6, 9].map(i => sum(a.slice(i, i + 3)))

export function streamsOf(a: Assumptions): Stream[] {
  return Object.keys(a).filter(k => k.endsWith('.kind')).map(k => k.slice(0, -5))
    .sort((x, y) => num(a[`${x}.sort`], 99) - num(a[`${y}.sort`], 99) || x.localeCompare(y))
    .map(key => ({
      key, label: String(a[`${key}.label`] ?? key), kind: a[`${key}.kind`] as Kind, price: num(a[`${key}.price`]), adds: months(a[`${key}.adds`]),
      factor: num(a[`${key}.factor`], 100), delay: Math.max(0, Math.round(num(a[`${key}.delay`]))), churn: num(a[`${key}.churn`]), lag: Math.max(0, num(a[`${key}.lag`])),
      share: num(a[`${key}.share`], 100), delivery: num(a[`${key}.delivery`]), software: num(a[`${key}.software`]), support: num(a[`${key}.support`]),
      accountCost: num(a[`${key}.account_cost`]), commission: num(a[`${key}.commission`]),
    }))
}

/** Money billed in month t arrives `days` later, split across two months when the lag is not a whole month. */
export function collect(billed: number[], days: number): number[] {
  const whole = Math.floor(days / 30), part = days / 30 - whole
  return billed.map((_, t) => (billed[t - whole] ?? 0) * (1 - part) + (billed[t - whole - 1] ?? 0) * part)
}

export interface StreamResult extends Stream { active: number[]; billing: number[]; costs: number[]; collected: number[]; billingTotal: number; costTotal: number; contribution: number }
export interface Result {
  streams: StreamResult[]
  existing: number[]; billing: number[]; recurring: number[]
  costs: Record<CostKey, number[]>; cost: number[]; balance: number[]
  collected: number[]; cashChange: number[]; cash: number[] | null
  total: { billing: number; cost: number; balance: number; owedAtYearEnd: number }
  lowest: { change: number; month: number }
  cashNeeded: number
  runwayMonth: number | null
  founder: { status: 'missing' | 'in_payroll' | 'added' | 'unconfirmed'; monthly: number | null }
}
export const COST_LABELS = {
  payroll: 'Payroll', hires: 'Client-service hires', founder: 'Founder pay', software: 'Base software', productSoftware: 'Product and account software',
  delivery: 'Service delivery', support: 'Onboarding and support', commission: 'Commissions', builds: 'Outsourced development', other: 'Other bills',
}
export type CostKey = keyof typeof COST_LABELS

export function runModel(a: Assumptions): Result {
  const zero = () => Array<number>(12).fill(0)
  const fDel = num(a['factor.delivery'], 100) / 100, fDev = num(a['factor.dev'], 100) / 100
  const costs = Object.fromEntries(Object.keys(COST_LABELS).map(k => [k, zero()])) as Record<CostKey, number[]>
  const streams = streamsOf(a).map(s => {
    const adds = Array.from({ length: 12 }, (_, t) => (s.adds[t - s.delay] ?? 0) * s.factor / 100)
    const active = zero(), billing = zero(), direct = zero()
    for (let t = 0; t < 12; t++) {
      active[t] = s.kind === 'share' ? adds[t] : (active[t - 1] ?? 0) * (1 - s.churn / 100) + adds[t]
      billing[t] = active[t] * s.price * (s.kind === 'share' ? s.share / 100 : 1)
      const parts: Partial<Record<CostKey, number>> = {
        delivery: billing[t] * s.delivery / 100 * fDel, support: billing[t] * s.support / 100 * fDel,
        productSoftware: billing[t] * s.software / 100 + active[t] * s.accountCost, commission: billing[t] * s.commission / 100,
      }
      for (const [k, v] of Object.entries(parts)) { costs[k as CostKey][t] += v; direct[t] += v }
    }
    return { ...s, active, billing, costs: direct, collected: collect(billing, s.lag), billingTotal: sum(billing), costTotal: sum(direct), contribution: sum(billing) - sum(direct) }
  })
  const existing = zero().map((_, t) => num(a['existing.billing']) * (1 - num(a['existing.churn']) / 100) ** t)
  const at = (f: (t: number) => number) => zero().map((_, t) => f(t))
  const monthly = opt(a['founder.monthly']), inPay = a['founder.in_payroll']
  const founder: Result['founder'] = { monthly, status: inPay === 'yes' ? 'in_payroll' : monthly == null ? 'missing' : inPay === 'no' ? 'added' : 'unconfirmed' }
  const hires = months(a['cost.hires']), builds = months(a['cost.builds'])
  costs.payroll = at(() => num(a['cost.payroll']) + num(a['cost.salary_reserve']))
  costs.hires = hires
  costs.founder = at(() => (founder.status === 'added' ? monthly! : 0))
  costs.software = at(() => num(a['cost.software']))
  costs.other = at(() => num(a['cost.other']))
  costs.builds = builds.map(v => v * fDev)
  const all = Object.values(costs)
  const recurring = at(t => existing[t] + sum(streams.filter(s => s.kind !== 'share').map(s => s.billing[t])))
  const billing = at(t => existing[t] + sum(streams.map(s => s.billing[t])))
  const cost = at(t => sum(all.map(c => c[t])))
  const balance = at(t => billing[t] - cost[t])
  const recMonth = Math.min(12, Math.max(1, Math.round(num(a['cash.receivables_month'], 1)))) - 1
  const existingIn = collect(existing, Math.max(0, num(a['existing.lag'])))
  const collected = at(t => existingIn[t] + sum(streams.map(s => s.collected[t])) + (t === recMonth ? num(a['now.receivables']) : 0))
  const cashChange = at(t => collected[t] - cost[t])
  let run = 0, lowest = { change: Infinity, month: 0 }
  const cumulative = cashChange.map((c, t) => { run += c; if (run < lowest.change) lowest = { change: run, month: t }; return run })
  const opening = opt(a['cash.opening']), reserve = num(a['cash.reserve'])
  const cash = opening == null ? null : cumulative.map(c => opening + c)
  const out = cash ? cash.findIndex(c => c < 0) : -1
  return {
    streams, existing, billing, recurring, costs, cost, balance, collected, cashChange, cash, lowest,
    cashNeeded: Math.max(0, -Math.min(0, lowest.change)) + reserve,
    runwayMonth: out < 0 ? null : out,
    total: { billing: sum(billing), cost: sum(cost), balance: sum(balance), owedAtYearEnd: sum(billing) + num(a['now.receivables']) - sum(collected) },
    founder,
  }
}

/** The position today, before any new sale. Missing inputs stay missing. */
export function today(a: Assumptions) {
  const billing = opt(a['now.billing'])
  const parts = ['now.payroll', 'now.software', 'now.other'].map(k => opt(a[k]))
  const costs = parts.some(p => p == null) ? null : sum(parts as number[])
  const gap = billing == null || costs == null ? null : costs - billing
  const plannedSoftware = opt(a['cost.software'])
  const gapAfter = gap == null || plannedSoftware == null ? null : gap - ((parts[1] as number) - plannedSoftware)
  return { billing, costs, gap, gapAfter, receivables: opt(a['now.receivables']) }
}

export interface Stress { id: string; label: string; unit: string; value: number; apply: (a: Assumptions, v: number) => Assumptions }
const each = (a: Assumptions, f: (s: Stream) => Assumptions) => Object.assign({}, a, ...streamsOf(a).map(f)) as Assumptions
export const STRESS_TESTS: Stress[] = [
  { id: 'churn', label: 'Churches leave every month', unit: '% per month', value: 5, apply: (a, v) => ({ ...a, 'church.churn': v }) },
  { id: 'half', label: 'Only part of the planned churches join', unit: '% of plan', value: 50, apply: (a, v) => ({ ...a, 'church.factor': num(a['church.factor'], 100) * v / 100 }) },
  { id: 'delay', label: 'Every product launches late', unit: 'months late', value: 2, apply: (a, v) => each(a, s => (s.kind === 'saas' ? { [`${s.key}.delay`]: s.delay + v } : {})) },
  { id: 'cost', label: 'Delivery and development cost more', unit: '% higher', value: 25, apply: (a, v) => ({ ...a, 'factor.delivery': num(a['factor.delivery'], 100) * (1 + v / 100), 'factor.dev': num(a['factor.dev'], 100) * (1 + v / 100) }) },
  { id: 'late', label: 'Clients pay late', unit: 'days later', value: 45, apply: (a, v) => ({ ...each(a, s => ({ [`${s.key}.lag`]: s.lag + v })), 'existing.lag': num(a['existing.lag']) + v }) },
]

// Cash forecast from real records ---------------------------------------------------------------
export interface CashEvent { date: string; label: string; amount: number; type: string; id: string; late?: boolean }
export interface CashInput {
  balances: { as_of: string; balance: number; created_at?: string }[]
  invoices: { id: string; number: string; customer: string; due_on: string; amount: number; status: string }[]
  payments: { invoice_id: string | null; amount: number }[]
  expenses: { id: string; title: string; expense_on: string; amount: number; status: string }[]
  milestones: { id: string; title: string; payment_due: string | null; payment_amount: number | null; payment_status: string }[]
}
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export const openInvoices = (inv: CashInput['invoices'], pay: CashInput['payments']) =>
  inv.filter(i => i.status === 'open').map(i => ({ ...i, owed: Math.round((i.amount - sum(pay.filter(p => p.invoice_id === i.id).map(p => +p.amount))) * 100) / 100 })).filter(i => i.owed > 0)
export const latestBalance = (b: CashInput['balances'], on: string) =>
  b.filter(x => x.as_of <= on).sort((x, y) => (x.as_of + (x.created_at ?? '')).localeCompare(y.as_of + (y.created_at ?? ''))).at(-1) ?? null

/** Thirteen weeks from today. Overdue items are expected this week and marked late, never dropped. */
export function cashForecast(input: CashInput, on: string, lateDays = 0, weeks = 13) {
  const start = latestBalance(input.balances, on)
  const events: CashEvent[] = [
    ...openInvoices(input.invoices, input.payments).map(i => ({ date: addDays(i.due_on, lateDays), label: `Invoice ${i.number}, ${i.customer}`, amount: i.owed, type: 'invoices', id: i.id })),
    ...input.expenses.filter(e => e.status === 'planned').map(e => ({ date: e.expense_on, label: e.title, amount: -e.amount, type: 'expenses', id: e.id })),
    ...input.milestones.filter(m => m.payment_due && m.payment_amount && ['requested', 'approved'].includes(m.payment_status)).map(m => ({ date: m.payment_due!, label: `Milestone: ${m.title}`, amount: -m.payment_amount!, type: 'milestones', id: m.id })),
  ].map(e => (e.date < on ? { ...e, date: on, late: true } : e)).sort((x, y) => x.date.localeCompare(y.date))
  let running = start ? +start.balance : null
  const rows = Array.from({ length: weeks }, (_, w) => {
    const from = addDays(on, w * 7), to = addDays(from, 6)
    const items = events.filter(e => e.date >= from && e.date <= to)
    const inn = sum(items.filter(e => e.amount > 0).map(e => e.amount)), out = -sum(items.filter(e => e.amount < 0).map(e => e.amount))
    if (running != null) running += inn - out
    return { from, to, items, in: inn, out, end: running }
  })
  return { start, rows, short: rows.find(r => r.end != null && r.end < 0) ?? null, unscheduled: input.milestones.filter(m => m.payment_amount && !m.payment_due && ['requested', 'approved'].includes(m.payment_status)).length }
}
