import { expect, it } from 'vitest'
import { findings, ideaStage, planClashes } from '../../src/engine/facts.ts'
import { approvedDirection, driveId } from '../../src/engine/summary.ts'
const a = { year: 2030, 'app.kind': 'saas', 'app.label': 'App', 'app.price': 10, 'app.adds': Array(12).fill(1) }
it('an idea is official only when its decision is approved', () => {
  const s = (status: string | null, x = {}) => ideaStage({ id: 'i', status: 'new', decision_id: status && 'd', ...x }, [{ id: 'd', status }]).key
  expect([s(null), s('awaiting_approval'), s('changes_requested'), s('approved'), s('implemented'), s('rejected'), s(null, { status: 'clarify' }), s(null, { status: 'set_aside' })]).toEqual(['idea', 'proposal', 'proposal', 'official', 'official', 'rejected', 'clarify', 'aside'])
})
it('finds prices, targets and assumptions that disagree with the official plan, and nothing when they agree', () => {
  const d = (price: number, now: object, target: number) => ({ plan_versions: [{ id: 'v', status: 'official', scenario_id: 's', snapshot: { assumptions: a, targets: [{ metric: 'churches', year: 2030, quarter: 1, target: 5 }], products: [] } }], scenarios: [{ id: 's', name: 'Base', assumptions: { ...a, ...now } }], targets: [{ id: 't', metric: 'churches', year: 2030, quarter: 1, target }], products: [{ id: 'p', name: 'App', proposed_price: price, model_key: 'app' }] })
  expect(planClashes(d(10, {}, 5))).toEqual([]); expect(planClashes(d(12, { 'app.price': 11 }, 6)).map(x => x.table)).toEqual(['scenarios', 'targets', 'products'])
  expect(findings({ ideas: [{ id: 'i', title: 'Two prices', kind: 'conflict', status: 'new' }, { id: 'j', title: 'Idea', kind: 'idea', status: 'new' }] }, '2030-01-01', false).map(f => f.title)).toEqual(['Two prices'])
})
it('the exported direction holds only what was approved', () => {
  const t = approvedDirection({ direction: [{ id: '1', area: 'vision', status: 'approved', title: 'Mission', body: 'APPROVED TEXT', approved_by: 'u', approved_at: '2030-01-01T12:00:00Z' }, { id: '2', area: 'vision', status: 'draft', title: 'Draft', body: 'SECRET DRAFT' }], ideas: [{ id: 'i', title: 'LOOSE IDEA' }], decisions: [{ id: 'd', title: 'Yes', status: 'approved', final_decision: 'DO IT', decided_at: '2030-01-02T12:00:00Z' }, { id: 'e', title: 'OPEN ONE', status: 'awaiting_approval' }], products: [{ id: 'p', name: 'P', proposed_price: 777 }], targets: [{ id: 't', metric: 'churches', year: 2030, quarter: 1, target: 555, status: 'proposed' }], scenarios: [{ id: 's', name: 'DRAFT PLAN', assumptions: a }] }, '2030-02-01', () => 'Ann')
  for (const x of ['APPROVED TEXT', 'DO IT', 'Nothing approved yet: official plan']) expect(t).toContain(x); for (const x of ['SECRET', 'LOOSE', 'OPEN ONE', '777', '555', 'DRAFT PLAN']) expect(t).not.toContain(x)
})
it('reads folder and file links', () => { expect(['https://drive.google.com/drive/folders/1Ab_-c?usp=sharing', 'https://drive.google.com/drive/u/0/folders/1Ab_-c', 'https://docs.google.com/document/d/1Ab_-c/edit', ' 1Ab_-c '].map(driveId)).toEqual(Array(4).fill('1Ab_-c')); expect(driveId("x' or 'y")).toBeNull() })
