'use client'

// Billable students over time (ROADMAP #122): one series, an SVG line; with a limit (super admin only) a hairline at
// the plan limit and a fainter one at limit + grace (solid, never dashed). Two sizes:
//   compact   = the owner card's 30-day sparkline (no axes, no limit: owners never see the plan)
//   full      = the super admin detail page's 90-day chart (y ticks, first / last date, limit labels)
// Hover / tap shows a crosshair and the day's numbers. Values are always in a table elsewhere on the page (detail page:
// the snapshot table), so the chart never carries information alone.

import { useMemo, useRef, useState } from 'react'

export type TrendPoint = { date: string; billable: number; active: number; onHold: number }

type Props = {
  points: TrendPoint[]          // oldest first
  limit?: number | null         // plan limit: super admin pages only; omit = no reference lines
  grace?: number
  compact?: boolean
  label: string                 // accessible name, e.g. "Billable students, last 30 days"
  dateText: (iso: string) => string
}

const LINE = '#38bdf8'          // sky-400: the series
const GRID = '#1f2937'          // gray-800: one step off the gray-900 surface
const REF = '#6b7280'           // gray-500: plan limit
const REF_FAINT = '#374151'     // gray-700: limit + grace
const SURFACE = '#111827'       // gray-900

export default function BillableTrend({ points, limit = null, grace = 0, compact = false, label, dateText }: Props) {
  const width = compact ? 300 : 640
  const height = compact ? 56 : 220
  const pad = compact ? { l: 4, r: 6, t: 6, b: 6 } : { l: 36, r: 72, t: 12, b: 24 }
  const wrap = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)

  const geo = useMemo(() => {
    const values = points.map(p => p.billable)
    const top = Math.max(limit != null ? limit + grace : 0, ...values)
    // Compact: a tight range so a month's movement is visible; full: from 0 with round ticks
    const yMax = compact ? top + 1 : niceCeil(top)
    const yMin = compact ? Math.max(0, Math.min(...values) - 2) : 0
    const iw = width - pad.l - pad.r
    const ih = height - pad.t - pad.b
    const x = (i: number) => pad.l + (points.length <= 1 ? iw : (i / (points.length - 1)) * iw)
    const y = (v: number) => pad.t + ih - ((v - yMin) / Math.max(1, yMax - yMin)) * ih
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.billable).toFixed(1)}`).join(' ')
    const area = points.length ? `${line} L${x(points.length - 1).toFixed(1)},${y(yMin).toFixed(1)} L${x(0).toFixed(1)},${y(yMin).toFixed(1)} Z` : ''
    const ticks = compact ? [] : tickValues(yMax)
    return { x, y, line, area, ticks, yMin, yMax }
  }, [points, limit, grace, compact, width, height, pad.l, pad.r, pad.t, pad.b])

  if (points.length < 2) return null
  const last = points.length - 1
  const h = hover ?? null

  const onMove = (clientX: number) => {
    const box = wrap.current?.getBoundingClientRect()
    if (!box) return
    const sx = ((clientX - box.left) / box.width) * width
    let best = 0
    for (let i = 1; i < points.length; i++) if (Math.abs(geo.x(i) - sx) < Math.abs(geo.x(best) - sx)) best = i
    setHover(best)
  }

  return (
    <div ref={wrap} className="relative select-none" data-testid={compact ? 'billable-sparkline' : 'billable-trend'}
      onPointerMove={e => onMove(e.clientX)} onPointerDown={e => onMove(e.clientX)} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block" role="img" aria-label={label}>
        {geo.ticks.map(t => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={geo.y(t)} y2={geo.y(t)} stroke={GRID} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={pad.l - 6} y={geo.y(t) + 4} textAnchor="end" fontSize={11} fill="#9ca3af">{t}</text>
          </g>
        ))}
        {limit != null && grace > 0 && limit + grace <= geo.yMax && (
          <line x1={pad.l} x2={width - pad.r} y1={geo.y(limit + grace)} y2={geo.y(limit + grace)} stroke={REF_FAINT} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
        {limit != null && limit >= geo.yMin && limit <= geo.yMax && (
          <line x1={pad.l} x2={width - pad.r} y1={geo.y(limit)} y2={geo.y(limit)} stroke={REF} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
        {!compact && (
          <>
            {limit != null && <text x={width - pad.r + 12} y={geo.y(limit) + 4} fontSize={11} fill="#9ca3af">Limit {limit}</text>}
            {limit != null && grace > 0 && <text x={width - pad.r + 12} y={geo.y(limit + grace) - 2} fontSize={11} fill="#6b7280">+{grace} grace</text>}
            <text x={pad.l} y={height - 6} fontSize={11} fill="#9ca3af">{dateText(points[0].date)}</text>
            <text x={width - pad.r} y={height - 6} fontSize={11} fill="#9ca3af" textAnchor="end">{dateText(points[last].date)}</text>
          </>
        )}
        <path d={geo.area} fill={LINE} fillOpacity={0.1} />
        <path d={geo.line} fill="none" stroke={LINE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {h !== null && (
          <line x1={geo.x(h)} x2={geo.x(h)} y1={pad.t} y2={height - pad.b} stroke="#9ca3af" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {/* Dots + tooltip as HTML over the SVG (the SVG scales uniformly, so % positions match) */}
      {[h ?? last].map(i => (
        <span key={i} aria-hidden className="absolute w-2.5 h-2.5 rounded-full pointer-events-none"
          style={{ left: `${(geo.x(i) / width) * 100}%`, top: `${(geo.y(points[i].billable) / height) * 100}%`, transform: 'translate(-50%, -50%)', background: LINE, boxShadow: `0 0 0 2px ${SURFACE}` }} />
      ))}
      {h !== null && (
        <div role="status" className="absolute top-0 z-10 pointer-events-none bg-gray-950 border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-gray-200 whitespace-nowrap shadow-lg"
          style={{ left: `${(geo.x(h) / width) * 100}%`, transform: `translateX(${geo.x(h) > width / 2 ? '-105%' : '5%'})` }}>
          <p className="text-gray-400">{dateText(points[h].date)}</p>
          <p className="font-semibold text-white">{points[h].billable} billable</p>
          <p className="text-gray-400">{points[h].active} active · {points[h].onHold} on hold</p>
        </div>
      )}
    </div>
  )
}

function niceCeil(v: number): number {
  if (v <= 10) return 10
  const step = v <= 50 ? 10 : v <= 200 ? 20 : 50
  return Math.ceil(v / step) * step
}

function tickValues(max: number): number[] {
  const step = max <= 10 ? 2 : max <= 50 ? 10 : max <= 200 ? 20 : max <= 500 ? 100 : 200
  const out: number[] = []
  for (let v = 0; v <= max; v += step) out.push(v)
  return out
}
