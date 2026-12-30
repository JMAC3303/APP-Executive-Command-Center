import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { cashForecast, collect, quarters, runModel, STRESS_TESTS, sum, today, type Assumptions } from '../../src/engine/model.ts'

// Round, invented numbers that can be checked by hand.
const base: Assumptions = {
  'now.billing': 1000, 'now.payroll': 1500, 'now.software': 400, 'now.other': 100, 'now.receivables': 500,
  'existing.billing': 1000, 'cost.payroll': 1500, 'cost.software': 300, 'cost.other': 100, 'cost.builds': [1000, ...Array(11).fill(0)],
  'svc.kind': 'service', 'svc.price': 200, 'svc.adds': [1, 1, ...Array(10).fill(0)], 'svc.delivery': 25, 'svc.commission': 10, 'svc.account_cost': 5,
  'church.kind': 'saas', 'church.price': 100, 'church.adds': Array(12).fill(10), 'church.software': 30,
  'ref.kind': 'share', 'ref.price': 1000, 'ref.share': 15, 'ref.adds': [2, ...Array(11).fill(0)],
}
const r = runModel(base)

describe('monthly model', () => {
  it('bills active accounts every month and referral shares once', () => {
    expect(r.streams.find(s => s.key === 'svc')!.billingTotal).toBe(23 * 200)
    expect(r.streams.find(s => s.key === 'church')!.billingTotal).toBe(78 * 10 * 100)
    expect(r.streams.find(s => s.key === 'ref')!.billing.slice(0, 2)).toEqual([300, 0])
    expect(r.total.billing).toBe(12000 + 4600 + 78000 + 300)
  })
  it('leaves referral shares out of recurring billing', () => expect(r.billing[0] - r.recurring[0]).toBe(300))
  it('adds up each cost', () => {
    expect(sum(r.costs.delivery)).toBe(1150); expect(sum(r.costs.commission)).toBeCloseTo(460); expect(sum(r.costs.productSoftware)).toBeCloseTo(23400 + 115)
    expect(r.total.cost).toBeCloseTo(18000 + 3600 + 1200 + 1000 + 1150 + 460 + 23515)
    expect(r.total.balance).toBeCloseTo(r.total.billing - r.total.cost)
  })
  it('recalculates when any assumption changes', () => expect(runModel({ ...base, 'church.price': 110 }).total.billing - r.total.billing).toBeCloseTo(7800))
  it('applies monthly loss before new accounts', () => expect(runModel({ ...base, 'church.churn': 10 }).streams.find(s => s.key === 'church')!.active.slice(0, 3)).toEqual([10, 19, 27.1]))
  it('a delay shifts new accounts later and drops what falls past December', () => {
    const c = runModel({ ...base, 'church.delay': 2 }).streams.find(s => s.key === 'church')!
    expect(c.active[1]).toBe(0); expect(c.active[2]).toBe(10); expect(c.active[11]).toBe(100)
  })
  it('conserves money between billing, cash collected and what is still owed', () => {
    const late = runModel({ ...base, 'church.lag': 45 })
    expect(late.total.billing).toBe(r.total.billing); expect(sum(late.collected)).toBeLessThan(sum(r.collected))
    expect(sum(late.collected) + late.total.owedAtYearEnd).toBeCloseTo(late.total.billing + 500)
  })
  it('splits part-month lags', () => expect(collect([100, 0, 0, 0], 45)).toEqual([0, 50, 50, 0]))
  it('quarters add to the year', () => expect(sum(quarters(r.billing))).toBeCloseTo(r.total.billing))
})

describe('missing information stays missing', () => {
  it('never treats unknown opening cash as zero', () => { expect(r.cash).toBeNull(); expect(r.runwayMonth).toBeNull() })
  it('still says how much opening cash the plan needs', () => {
    const poor = runModel({ ...base, 'church.adds': Array(12).fill(0) })
    expect(poor.cashNeeded).toBeGreaterThan(0)
    const exact = runModel({ ...base, 'church.adds': Array(12).fill(0), 'cash.opening': poor.cashNeeded })
    expect(Math.min(...exact.cash!)).toBeCloseTo(0)
    expect(runModel({ ...base, 'church.adds': Array(12).fill(0), 'cash.opening': poor.cashNeeded - 1 }).runwayMonth).not.toBeNull()
  })
  it('shows no gap when a current figure is unknown', () => { expect(today({ ...base, 'now.payroll': null }).gap).toBeNull(); expect(today(base)).toMatchObject({ costs: 2000, gap: 1000, gapAfter: 900 }) })
  it('counts founder pay only once its place is confirmed', () => {
    expect(r.founder.status).toBe('missing')
    expect(runModel({ ...base, 'founder.monthly': 100 }).founder.status).toBe('unconfirmed')
    expect(runModel({ ...base, 'founder.monthly': 100, 'founder.in_payroll': 'no' }).total.cost - r.total.cost).toBeCloseTo(1200)
    expect(runModel({ ...base, 'founder.monthly': 100, 'founder.in_payroll': 'yes' }).total.cost).toBeCloseTo(r.total.cost)
  })
})

describe('stress tests', () => {
  const run = (id: string) => { const t = STRESS_TESTS.find(x => x.id === id)!; return runModel(t.apply(base, t.value)) }
  it('each one hurts, and only late payment leaves billing alone', () => {
    for (const id of ['churn', 'half', 'delay']) expect(run(id).total.billing).toBeLessThan(r.total.billing)
    expect(run('cost').total.cost).toBeGreaterThan(r.total.cost)
    expect(run('late').total.balance).toBeCloseTo(r.total.balance); expect(run('late').lowest.change).toBeLessThan(r.lowest.change)
  })
})

describe('thirteen-week cash forecast', () => {
  const input = {
    balances: [{ as_of: '2030-01-01', balance: 1000 }],
    invoices: [{ id: 'a', number: '1', customer: 'X', due_on: '2030-01-10', amount: 500, status: 'open' }, { id: 'b', number: '2', customer: 'Y', due_on: '2029-12-01', amount: 200, status: 'open' }, { id: 'c', number: '3', customer: 'Z', due_on: '2030-01-10', amount: 999, status: 'void' }],
    payments: [{ invoice_id: 'a', amount: 100 }],
    expenses: [{ id: 'e', title: 'Rent', expense_on: '2030-01-20', amount: 1700, status: 'planned' }, { id: 'f', title: 'Old', expense_on: '2030-01-20', amount: 50, status: 'paid' }],
    milestones: [{ id: 'm', title: 'Build', payment_due: '2030-01-21', payment_amount: 300, payment_status: 'approved' }, { id: 'n', title: 'Later', payment_due: '2030-01-21', payment_amount: 300, payment_status: 'not_requested' }],
  }
  const f = cashForecast(input, '2030-01-01')
  it('uses unpaid amounts, planned costs and requested or approved payments', () => {
    expect(f.rows[0].end).toBe(1200); expect(f.rows[0].items[0].late).toBe(true)
    expect(f.rows[1].end).toBe(1600); expect(f.rows[2].end).toBe(-400); expect(f.short!.from).toBe('2030-01-15')
  })
  it('has no balance without a recorded opening balance', () => expect(cashForecast({ ...input, balances: [] }, '2030-01-01').rows.every(x => x.end === null)).toBe(true))
  it('moves money in later when clients pay late', () => expect(cashForecast(input, '2030-01-01', 30).rows[1].in).toBe(0))
})

// The real plan is private and not in this repository. When its file is present, check that it reproduces its own stated totals.
const file = new URL('../../private/plan.json', import.meta.url)
describe.skipIf(!existsSync(file))('private plan file', () => {
  it('reproduces every total stated in the source document', () => {
    const { tables, checks } = JSON.parse(readFileSync(file, 'utf8'))
    const plan = tables.scenarios.find((s: { kind: string }) => s.kind === 'aggressive').assumptions
    const p = runModel(plan), t = today(plan)
    const got: Record<string, number | null> = { annual: p.total.billing, costs: p.total.cost, balance: p.total.balance, december: p.recurring[11], q1: quarters(p.billing)[0], q2: quarters(p.billing)[1], q3: quarters(p.billing)[2], q4: quarters(p.billing)[3], now_costs: t.costs, now_gap: t.gap, now_gap_after: t.gapAfter, receivables: t.receivables }
    for (const [k, v] of Object.entries(checks as Record<string, number>)) expect(Math.abs(got[k]! - v), `${k}: ${got[k]} vs ${v}`).toBeLessThanOrEqual(1)
  })
})
