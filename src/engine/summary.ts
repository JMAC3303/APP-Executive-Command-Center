import type { Data, Row } from './facts.ts'
import { TARGET_LABELS } from './facts.ts'
import { quarters, runModel } from './model.ts'

const nice = (d?: string | null) => d ? new Date(d.length > 10 ? d : d + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''
const usd = (v: number) => (v < 0 ? '-' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('en-US')
/** Everything leadership has approved, and nothing else, as one document for the shared Drive folder. */
export function approvedDirection(d: Data, on: string, person: (id?: string | null) => string): string {
  const t = (k: string) => d[k] ?? [], out = ['# LIFE OS approved company direction', '', `Exported ${nice(on)} from the Executive Command Center. It lists only what James and Jay have approved. Ideas, drafts and open proposals are left out.`]
  const none = (x: string) => out.push('', `Nothing approved yet: ${x}.`)
  for (const [area, title] of [['vision', 'Company vision'], ['model', 'Business model']]) {
    out.push('', `## ${title}`)
    const rows = t('direction').filter(x => x.area === area && x.status === 'approved')
    if (!rows.length) none(`${title.toLowerCase()} text`)
    for (const r of rows) out.push('', `### ${r.title}`, '', String(r.body), '', `Approved by ${person(r.approved_by)}, ${nice(r.approved_at)}.`)
  }
  out.push('', '## Official plan')
  const p = t('plan_versions').find(x => x.status === 'official')
  if (!p) none('official plan')
  else {
    const r = runModel(p.snapshot.assumptions)
    out.push('', `Version ${p.number}: ${p.title}. Approved by ${person(p.reviewed_by)}, ${nice(p.reviewed_at)}. These are forecasts, not results.`, '', `- Billing for the year: ${usd(r.total.billing)}`, `- Costs for the year: ${usd(r.total.cost)}`, `- Balance for the year: ${usd(r.total.balance)}`, ...quarters(r.billing).map((q, i) => `- Quarter ${i + 1} billing: ${usd(q)}`))
  }
  const line = (title: string, rows: string[]) => { out.push('', `## ${title}`); if (rows.length) out.push('', ...rows); else none(title.toLowerCase()) }
  line('Approved targets', t('targets').filter(x => x.status === 'approved').map(x => `- ${TARGET_LABELS[x.metric] ?? x.metric}, quarter ${x.quarter} ${x.year}: ${+x.target}`))
  line('Approved prices and launch dates', t('products').filter(x => x.approved_price != null || x.approved_launch).map(x => `- ${x.name}: ${[x.approved_price != null && usd(+x.approved_price), x.approved_launch && `launch ${nice(x.approved_launch)}`].filter(Boolean).join(', ')}`))
  line('Official decisions', officialDecisions(d).map(x => `- **${x.title}** ${x.final_decision ?? ''} (${person(x.decided_by)}, ${nice(x.decided_at)})`))
  return out.join('\n') + '\n'
}
export const officialDecisions = (d: Data): Row[] => (d.decisions ?? []).filter(x => ['approved', 'implemented'].includes(x.status)).sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at)))
/** Accepts a Drive folder link or a plain ID. */
export const driveId = (s: string) => s.trim().match(/\/folders\/([\w-]+)/)?.[1] ?? s.trim().match(/\/d\/([\w-]+)/)?.[1] ?? s.trim().match(/[?&]id=([\w-]+)/)?.[1] ?? (/^[\w-]+$/.test(s.trim()) ? s.trim() : null)
