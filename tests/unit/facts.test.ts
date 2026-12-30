import { describe, expect, it } from 'vitest'
import { actualFor, agentStats, capacityLoad, cashPosition, findings, monthlyActuals, mrr, receivables, targetTone } from '../../src/engine/facts.ts'
import { COLS, edit, moveTo, settle, step, type Layout } from '../../src/engine/layout.ts'
const on = '2030-02-10'
const acc = (id: string, x: object = {}) => ({ id, name: id, category: 'managed', status: 'active', monthly_billing: 1000, floor_decision: 'none', started_on: '2029-01-01', ...x })
describe('facts', () => {
  it('says how many clients have no billing instead of counting them as zero', () => {
    expect(mrr({ accounts: [acc('a'), acc('b', { monthly_billing: null })] })).toEqual({ value: 1000, accounts: 2, missing: 1 }); expect(mrr({}).value).toBeNull()
  })
  it('keeps invoiced and collected apart', () => {
    const d = { invoices: [{ id: 'i', amount: 100, issued_on: '2030-01-05', due_on: '2030-01-30', status: 'open' }], payments: [{ id: 'p', invoice_id: 'i', amount: 40, received_on: '2030-02-01' }] }
    const m = monthlyActuals(d, 2030); expect(m.invoiced[0]).toBe(100); expect(m.collected[0]).toBe(0); expect(m.collected[1]).toBe(40); expect(receivables(d, on)).toMatchObject({ total: 60, overdue: 60 })
  })
  it('runway needs a balance and recorded spending', () => {
    expect(cashPosition({}, on)).toMatchObject({ balance: null, burn: null, runway: null })
    expect(cashPosition({ cash_balances: [{ id: 'c', as_of: '2030-02-01', balance: 600, source: 'bank' }], expenses: [{ id: 'e', amount: 300, expense_on: '2030-01-20', status: 'paid' }] }, on).runway).toBe(6)
  })
  it('a target is never shown as an actual', () => {
    expect(actualFor({ targets: [{ id: 't', metric: 'managed', target: 9 }] }, 'managed', 2030, 3, on)).toEqual({ value: null, source: 'Not started' })
    expect(actualFor({ accounts: [acc('a'), acc('b', { started_on: '2030-03-01' })] }, 'managed', 2030, 1, on).value).toBe(1)
    expect(targetTone(null, 5, 2030, 3, on)).toBe('none'); expect(targetTone(5, 5, 2030, 1, on)).toBe('good'); expect(targetTone(4, 5, 2029, 4, on)).toBe('bad')
  })
  it('commission is earned on money collected, and unknown without a rate', () => {
    const d = { accounts: [acc('a', { agent_id: 'g' })], invoices: [{ id: 'i', account_id: 'a', amount: 1000 }], payments: [{ id: 'p', invoice_id: 'i', amount: 400 }], agent_payments: [{ id: 'q', agent_id: 'g', amount: 10 }] }
    expect(agentStats(d, { id: 'g', commission_rate: 10 })).toMatchObject({ collected: 400, earned: 40, owed: 30 }); expect(agentStats(d, { id: 'g', commission_rate: null }).earned).toBeNull()
  })
  it('flags overload, prices below the minimum and critical work without an owner, each with its record', () => {
    const d = { accounts: [acc('a', { monthly_billing: 500 })], capacity: [{ id: 'c', floor_managed: 1000, max_managed: 25, hours_managed: 50, hours_strategic: 1, hours_church_support: 1, team_hours: 40 }], decisions: [{ id: 'd', title: 'D', priority: 'critical', status: 'proposed', deadline: '2030-01-01' }] }
    expect(capacityLoad(d).load).toBe(1.25)
    const f = findings(d, on, true)
    expect(f.map(x => x.title)).toEqual(expect.arrayContaining(['a pays below the minimum', 'Team is overloaded', 'Cash balance is missing', 'D']))
    expect(f.filter(x => x.row === 'd').map(x => x.group).sort()).toEqual(['Overdue', 'Unassigned']); expect(f.every(x => x.table)).toBe(true)
    expect(findings(d, on, false).some(x => x.group === 'Money')).toBe(false)
  })
})
describe('layout', () => {
  const l: Layout = [{ id: 'p', title: 'P', widgets: [{ id: 'a', type: 't', x: 0, y: 0, w: 4, h: 2 }, { id: 'b', type: 't', x: 2, y: 1, w: 9, h: 2 }] }, { id: 'q', title: 'Q', widgets: [] }]
  const clear = (ws: Layout[0]['widgets']) => ws.every((a, i) => a.x + a.w <= COLS && ws.every((b, j) => i === j || !(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)))
  it('never overlaps or leaves the grid', () => { expect(clear(settle(l[0].widgets))).toBe(true) })
  it('moves, reorders and removes', () => {
    expect(moveTo(l, 'a', 'q').map(p => p.widgets.map(w => w.id))).toEqual([['b'], ['a']]); expect(step(l, 'b', -1)[0].widgets[0].id).toBe('b'); expect(edit(l, 'a', () => null)[0].widgets).toHaveLength(1)
  })
})
