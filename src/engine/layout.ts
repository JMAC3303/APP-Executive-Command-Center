export interface Widget { id: string; type: string; x: number; y: number; w: number; h: number; min?: boolean; full?: number; scenario?: string }
export interface Panel { id: string; title: string; widgets: Widget[] }
export type Layout = Panel[]
export const COLS = 6
const hit = (a: Widget, b: Widget) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
/** Clean up any saved or edited layout: inside the columns, no overlaps, no gaps above. */
export function settle(ws: Widget[]): Widget[] {
  const done: Widget[] = []
  for (const raw of [...ws].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const w = { ...raw, w: Math.min(COLS, Math.max(1, Math.round(raw.w) || 1)), h: Math.max(1, Math.round(raw.h) || 1), y: Math.max(0, Math.round(raw.y) || 0) }
    w.x = Math.min(COLS - w.w, Math.max(0, Math.round(raw.x) || 0))
    while (done.some(d => hit(d, w))) w.y++
    while (w.y > 0 && !done.some(d => hit(d, { ...w, y: w.y - 1 }))) w.y--
    done.push(w)
  }
  return done
}
export const edit = (l: Layout, id: string, fn: (w: Widget) => Widget | null): Layout => l.map(p => ({ ...p, widgets: settle(p.widgets.map(w => (w.id === id ? fn(w) : w)).filter((w): w is Widget => !!w)) }))
export const place = (l: Layout, panel: string, w: Omit<Widget, 'x' | 'y'>): Layout => l.map(p => (p.id !== panel ? p : { ...p, widgets: settle([...p.widgets, { ...w, x: 0, y: Math.max(0, ...p.widgets.map(i => i.y + i.h)) }]) }))
/** Move one step earlier or later in reading order. Works without a mouse. */
export function step(l: Layout, id: string, by: -1 | 1): Layout {
  return l.map(p => {
    const s = [...p.widgets].sort((a, b) => a.y - b.y || a.x - b.x), i = s.findIndex(w => w.id === id), j = i + by
    if (i < 0 || j < 0 || j >= s.length) return p
    ;[s[i], s[j]] = [s[j], s[i]]
    let y = 0
    return { ...p, widgets: settle(s.map(w => { const r = { ...w, x: 0, y }; y += w.h; return r })) }
  })
}
export function moveTo(l: Layout, id: string, panel: string): Layout {
  const w = l.flatMap(p => p.widgets).find(x => x.id === id)
  return w ? place(edit(l, id, () => null), panel, w) : l
}
