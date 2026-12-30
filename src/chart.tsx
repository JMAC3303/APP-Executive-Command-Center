import { useEffect, useRef, useState } from 'react'
import { money, short } from './core.tsx'
export interface Series { name: string; values: (number | null)[]; slot: 1 | 2 | 3 }
const nice = (v: number) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].find(m => m * p >= v)! * p }
/** Lines or grouped columns on one axis, with a hover readout and a table of the same numbers. */
export function Chart({ series, labels, bars, height = 190, title, fmt = short, full = (v: number) => money(v), mark }: { series: Series[]; labels: string[]; bars?: boolean; height?: number; title: string; fmt?: (v: number) => string; full?: (v: number) => string; mark?: { value: number; label: string } }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(400), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false)
  useEffect(() => { const o = new ResizeObserver(e => setW(Math.max(220, e[0].contentRect.width))); if (box.current) o.observe(box.current); return () => o.disconnect() }, [])
  const all = [...series.flatMap(s => s.values).filter((v): v is number => v != null), ...(mark ? [mark.value] : [])]
  const step = nice((Math.max(0, ...all) - Math.min(0, ...all)) / 3 || 1), hi = Math.ceil(Math.max(0, ...all) / step) * step || step, lo = Math.floor(Math.min(0, ...all) / step) * step
  const L = 48, R = 8, T = 8, B = 20, W = w - L - R, H = height - T - B, n = labels.length, y = (v: number) => T + H * (hi - v) / (hi - lo), x = (i: number) => bars || n < 2 ? L + W * (i + .5) / n : L + W * i / (n - 1)
  const bw = Math.min(24, (W / n - 4) / series.length - 2), ticks: number[] = []; for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t)
  const every = Math.ceil(n / Math.max(2, Math.floor(W / 44)))
  const bar = (cx: number, v: number) => { const a = y(0), b = y(v), h = Math.abs(a - b), r = Math.min(4, h, bw / 2), d = v >= 0 ? -1 : 1; return `M${cx - bw / 2},${a}V${b - d * r}Q${cx - bw / 2},${b} ${cx - bw / 2 + r},${b}H${cx + bw / 2 - r}Q${cx + bw / 2},${b} ${cx + bw / 2},${b - d * r}V${a}Z` }
  return <figure className="chart" ref={box}>
    <div className="legend">{series.length > 1 && series.map(s => <span key={s.name}><i className={'s' + s.slot} />{s.name}</span>)}<button className="link" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></div>
    {table ? <div className="scroll"><table className="plain"><caption className="sr">{title}</caption><thead><tr><th />{series.map(s => <th key={s.name} className="n">{s.name}</th>)}</tr></thead><tbody>{labels.map((l, i) => <tr key={l + i}><th>{l}</th>{series.map(s => <td key={s.name} className="n">{s.values[i] == null ? 'None' : full(s.values[i]!)}</td>)}</tr>)}</tbody></table></div>
      : <div className="plot"><svg width={w} height={height} role="img" aria-label={`${title}. ${series.map(s => `${s.name}: ${labels[0]} ${s.values[0] == null ? 'none' : full(s.values[0]!)}, ${labels[n - 1]} ${s.values[n - 1] == null ? 'none' : full(s.values[n - 1]!)}`).join('. ')}`}
        onPointerMove={e => { const px = e.clientX - e.currentTarget.getBoundingClientRect().left; setAt(Math.max(0, Math.min(n - 1, bars ? Math.floor((px - L) / W * n) : Math.round((px - L) / W * (n - 1))))) }} onPointerLeave={() => setAt(null)}>
        {ticks.map(t => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className={Math.abs(t) < step / 100 ? 'axis' : 'gridl'} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{fmt(t)}</text></g>)}
        {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 4} textAnchor={!bars && i === 0 ? 'start' : !bars && i === n - 1 ? 'end' : 'middle'}>{l}</text>)}
        {bars ? series.map((s, si) => s.values.map((v, i) => v ? <path key={s.name + i} d={bar(x(i) + (si - (series.length - 1) / 2) * (bw + 2), v)} className={'f' + s.slot} opacity={at == null || at === i ? 1 : .55} /> : null))
          : series.map(s => <path key={s.name} className={'l' + s.slot} d={s.values.reduce((d, v, i) => v == null ? d : d + (d && s.values[i - 1] != null ? 'L' : 'M') + x(i) + ',' + y(v), '')} />)}
        {mark && <g><line x1={L} x2={w - R} y1={y(mark.value)} y2={y(mark.value)} className="mark" /><text x={w - R} y={y(mark.value) - 4} textAnchor="end">{mark.label}</text></g>}
        {at != null && !bars && <><line x1={x(at)} x2={x(at)} y1={T} y2={T + H} className="axis" />{series.map(s => s.values[at] != null && <circle key={s.name} cx={x(at)} cy={y(s.values[at]!)} r={4} className={'dot f' + s.slot} />)}</>}
      </svg>{at != null && <div className="tip" style={x(at) > w / 2 ? { right: w - x(at) + 10 } : { left: x(at) + 10 }}><b>{labels[at]}</b>{series.map(s => <span key={s.name}><i className={'s' + s.slot} />{s.name} <b>{s.values[at] == null ? 'None' : full(s.values[at]!)}</b></span>)}</div>}</div>}
  </figure>
}
