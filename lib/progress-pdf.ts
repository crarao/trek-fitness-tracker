// Progress report as a PDF the coach downloads and sends however they like (WhatsApp, email…).
// Drawn on A4-sized canvases (header, the week's numbers, the coach's message, charts for the
// last 8 weeks; or, for a monthly report (input.month), the month's numbers and charts per month) and saved with lib/pdf.ts. Browser only: load it with `await import()` when the
// coach taps Download PDF, so Chart.js and this code aren't in the page's first download.

import { type Country, formatDate } from './locale'
import { imagesToPdf, type PdfPage } from './pdf'
import type { WeekSummary } from './progress-share'
import { type PlanJson, daysInWeekOrder, exerciseDetail } from './plan-structure'
// Same grouping / numbers as the progress list (lib/progress.ts re-exports the exercise-log helpers)
import { type StrengthReport, changeText, weightText } from './progress'
import { withoutCalories } from './progress-share'
import { type CoachCard, coachTitle, nameWithoutCoach } from './coach-profile'

// The line chart of one exercise under the Strength table (off since 14 Nov, see the strength section)
const SHOW_EXERCISE_CHART = false

export type ProgressPdfInput = {
  companyName: string
  clientName: string
  weekStart: string                                  // 'YYYY-MM-DD'
  country: Country
  text: string                                       // the coach's (edited) message
  // Reviewed monthly report (2 Dec): plain "This month" lines drawn instead of `text`, so the printed
  // report doesn't read like a WhatsApp chat (lib/review-report.ts reportHighlights)
  highlights?: string[] | null
  week?: WeekSummary                                 // weekly report (left out for a monthly one)
  fourWeeks?: { done: number; planned: number } | null // plan days done over the last 4 weeks
  totals?: { start: string; sessions: number; minutes: number }[] // per week, oldest first
  // Monthly report (Share progress → Month, lib/monthly-report.ts): replaces the week's subtitle,
  // tiles and weekly charts with the month's range, tiles and per-month charts
  month?: {
    rangeText: string                                // "1–30 Nov 2026", "1–14 Nov 2026 (so far)"
    tiles: [string, string][]                        // [label, value]
    months: { month: string; sessions: number; minutes: number }[] // "2026-11", oldest first
  } | null
  plan?: { weekStart: string; json: PlanJson } | null // the week's day-by-day plan, if it has one
  strength?: StrengthReport | null                    // weight per exercise per month (#80), from lib/exercise-logs.ts
  showCalories?: boolean                              // calorie tile and the message's calorie part; off unless true (5 Nov)
  // The gym's reviewed monthly report (19 Nov, app/company/reports, lib/review-report.ts): sessions and
  // volume per week, new bests / stalled / not done, the coach's note and (self-training) the plateau line
  review?: {
    weeks: { label: string; sessions: number; volume: number }[]
    newBests: string[]
    stalled: string[]
    notDone: string[]
    coachNote: string
    closing: string | null
  } | null
  // The gym's logo in the header (17 Dec); dark = companies.logo_needs_dark_bg (white-on-black logos sit on a dark strip).
  // A logo that can't be loaded is left out (the name still shows), never a broken report.
  logo?: { url: string; dark: boolean } | null
  // "Your coach" block at the end (17 Dec, lib/coach-profile.ts cardFrom): the client's coach, when they have a profile
  coach?: CoachCard | null
}

// 150 dpi A4
const W = 1240
const H = 1754
const M = 90                 // side margin
const BOTTOM = H - 120       // content stops here; the footer goes below
const FONT = '-apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif'
const ORANGE = '#f97316'
const DARK = '#111827'
const GRAY = '#6b7280'
const GREEN = '#16a34a'
const RED = '#dc2626'
const LINE = '#e5e7eb'

const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r)
  else ctx.rect(x, y, w, h)
  ctx.fill()
}

// A picture for the canvas (logo, coach photo). crossOrigin so the canvas can still be saved; null if it
// doesn't load within a few seconds or the server doesn't allow it.
function loadImage(url: string | null | undefined, ms = 6000): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null)
  return new Promise(resolve => {
    const img = new Image()
    const timer = setTimeout(() => resolve(null), ms)
    img.crossOrigin = 'anonymous'
    img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth ? img : null) }
    img.onerror = () => { clearTimeout(timer); resolve(null) }
    img.src = url
  })
}

// Splits text into lines that fit maxWidth (keeps the coach's line breaks; '' = blank line)
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = []
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let line = ''
    for (const word of para.split(/ +/)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > maxWidth) { out.push(line); line = word }
      else line = next
    }
    out.push(line)
  }
  return out
}

async function chartImage(kind: 'bar' | 'line', labels: string[], data: (number | null)[], width: number, height: number, fromZero = true) {
  const { Chart, CategoryScale, LinearScale, BarElement, LineElement, PointElement, Filler, BarController, LineController } = await import('chart.js')
  Chart.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Filler, BarController, LineController)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ticks = { color: GRAY, font: { size: 17, family: FONT } }
  const chart = new Chart(canvas, {
    type: kind,
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: kind === 'bar' ? 'rgba(249, 115, 22, 0.75)' : 'rgba(249, 115, 22, 0.12)',
        borderColor: ORANGE,
        borderWidth: kind === 'bar' ? 0 : 4,
        borderRadius: 6,
        pointRadius: 6,
        pointBackgroundColor: ORANGE,
        tension: 0.3,
        cubicInterpolationMode: 'monotone', // no dip below zero between points
        spanGaps: true,                     // weeks / months with nothing logged: join the points around them
        fill: kind === 'line',
      }],
    },
    options: {
      responsive: false,
      animation: false,
      devicePixelRatio: 1,
      events: [],
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: {
        x: { ticks, grid: { display: false } },
        y: { ticks: { ...ticks, precision: 0 }, grid: { color: '#e5e7eb' }, beginAtZero: fromZero },
      },
    },
  })
  // Copy the drawing before closing the chart (destroy() clears its canvas)
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  copy.getContext('2d')!.drawImage(canvas, 0, 0)
  chart.destroy()
  return copy
}

// Small trend line in a table row: orange line, a dot on the last point, a break where a month has
// no weight. Scaled between the row's lowest and highest weight (flat line in the middle if equal).
// `slots` = months in the longest row, so every row uses the same month width and ends at the right edge.
function sparkline(ctx: CanvasRenderingContext2D, data: (number | null)[], slots: number, x: number, y: number, w: number, h: number) {
  const vals = data.filter((v): v is number => v != null)
  if (vals.length < 2) return
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = 5
  const step = (w - 2 * pad) / Math.max(slots - 1, 1)
  const px = (i: number) => x + w - pad - (data.length - 1 - i) * step
  const py = (v: number) => (hi === lo ? y + h / 2 : y + h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad))
  ctx.save()
  ctx.strokeStyle = ORANGE
  ctx.fillStyle = ORANGE
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  let drawing = false
  data.forEach((v, i) => {
    if (v == null) { drawing = false; return }
    if (drawing) ctx.lineTo(px(i), py(v))
    else { ctx.moveTo(px(i), py(v)); drawing = true }
  })
  ctx.stroke()
  // A point with no neighbour on either side (gaps around it) still shows as a small dot
  data.forEach((v, i) => {
    if (v != null && data[i - 1] == null && data[i + 1] == null && i !== data.length - 1) {
      ctx.beginPath(); ctx.arc(px(i), py(v), 4, 0, Math.PI * 2); ctx.fill()
    }
  })
  let last = data.length - 1
  while (data[last] == null) last--
  ctx.beginPath()
  ctx.arc(px(last), py(data[last]!), 5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export async function buildProgressPdf(input: ProgressPdfInput): Promise<Blob> {
  const pages: HTMLCanvasElement[] = []
  let ctx!: CanvasRenderingContext2D
  let y = 0
  const newPage = () => {
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = ORANGE
    ctx.fillRect(0, 0, W, 14)
    ctx.textBaseline = 'alphabetic'
    pages.push(c)
    y = 100
  }
  const ensure = (h: number) => { if (y + h > BOTTOM) newPage() }
  const heading = (text: string) => {
    ensure(70)
    ctx.fillStyle = GRAY
    ctx.font = font(22, 600)
    ctx.fillText(text.toUpperCase(), M, y + 22)
    y += 50
  }

  const [logoImg, coachImg] = await Promise.all([loadImage(input.logo?.url), loadImage(input.coach?.photo_url)])

  // Header: logo (on a dark strip when the gym asked for it), then the gym's name
  newPage()
  let nameX = M
  if (logoImg) {
    const dark = !!input.logo?.dark
    const boxH = 84
    const pad = dark ? 14 : 0
    const h = boxH - 2 * pad
    const w = Math.min((logoImg.naturalWidth / logoImg.naturalHeight) * h, 360)
    const top = y - 8
    if (dark) {
      ctx.fillStyle = DARK
      roundRect(ctx, M, top, w + 2 * pad + 8, boxH, 18)
    }
    ctx.drawImage(logoImg, M + pad + (dark ? 4 : 0), top + pad, w, h)
    nameX = M + w + 2 * pad + (dark ? 8 : 0) + 28
  }
  ctx.fillStyle = DARK
  ctx.font = font(46, 700)
  ctx.fillText(input.companyName || 'Progress report', nameX, y + 40, W - M - nameX - 260)
  ctx.fillStyle = GRAY
  ctx.font = font(24, 500)
  ctx.textAlign = 'right'
  ctx.fillText(input.month ? 'Monthly report' : 'Progress report', W - M, y + 38)
  ctx.textAlign = 'left'
  y += logoImg ? 130 : 100   // a logo is taller than the name line
  ctx.fillStyle = DARK
  ctx.font = font(36, 600)
  ctx.fillText(input.clientName, M, y)
  y += 46
  ctx.fillStyle = GRAY
  ctx.font = font(26)
  ctx.fillText(input.month ? input.month.rangeText : `Week of ${formatDate(input.weekStart, input.country, 'medium')}`, M, y)
  y += 40
  ctx.fillStyle = '#e5e7eb'
  ctx.fillRect(M, y, W - 2 * M, 2)
  y += 50

  // The week's numbers
  const { week, fourWeeks } = input
  const tiles: [string, string][] = input.month ? input.month.tiles : !week ? [] : [
    week.planned ? ['This week', `${week.done} of ${week.planned} days`] : ['This week', `${week.sessions.length} session${week.sessions.length === 1 ? '' : 's'}`],
    ...(fourWeeks && fourWeeks.planned ? [['Last 4 weeks', `${Math.round((fourWeeks.done / fourWeeks.planned) * 100)}%`] as [string, string]] : []),
    ['Minutes', week.minutes.toLocaleString('en-US')],
    ...(input.showCalories && week.kcal ? [['Calories (est.)', `~${week.kcal.toLocaleString('en-US')}`] as [string, string]] : []),
  ]
  const gap = 24
  const tileW = (W - 2 * M - gap * (tiles.length - 1)) / tiles.length
  tiles.forEach(([label, value], i) => {
    const x = M + i * (tileW + gap)
    ctx.fillStyle = '#fff7ed'
    roundRect(ctx, x, y, tileW, 150, 20)
    ctx.fillStyle = GRAY
    ctx.font = font(21, 600)
    ctx.fillText(label.toUpperCase(), x + 26, y + 48)
    ctx.fillStyle = ORANGE
    ctx.font = font(tiles.length > 3 ? 38 : 44, 700)
    ctx.fillText(value, x + 26, y + 112, tileW - 40)
  })
  y += 150 + 60

  // The coach's message, as edited (without the calorie estimate unless showCalories)
  const message = (input.showCalories ? input.text : withoutCalories(input.text)).trim()
  if (input.highlights?.length) {
    heading('This month')
    for (const item of input.highlights) {
      ctx.font = font(28)
      const lines = wrap(ctx, item, W - 2 * M - 34)
      ensure(lines.length * 42 + 10)
      lines.forEach((line, i) => {
        if (i === 0) {
          ctx.fillStyle = ORANGE
          ctx.beginPath()
          ctx.arc(M + 8, y + 20, 7, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = DARK
        ctx.font = font(28)
        ctx.fillText(line, M + 34, y + 30)
        y += 42
      })
      y += 10
    }
    y += 30
  } else if (message) {
    heading('Message from your coach')
    ctx.font = font(28)
    const lines = wrap(ctx, message, W - 2 * M)
    for (const line of lines) {
      const h = line ? 42 : 22
      ensure(h)
      ctx.fillStyle = DARK
      ctx.font = font(28)
      if (line) ctx.fillText(line, M, y + 30)
      y += h
    }
    y += 40
  }

  // Charts: last 8 weeks, or the last months for a monthly report (with the year when they cross one)
  const months = input.month?.months
  const withYear = !!months && new Set(months.map(m => m.month.slice(0, 4))).size > 1
  const series = months
    ? months.map(m => ({ label: formatDate(`${m.month}-01`, input.country, withYear ? 'monthYear' : 'month'), sessions: m.sessions, minutes: m.minutes }))
    : (input.totals ?? []).map(t => ({ label: formatDate(t.start, input.country, 'dayMonth'), sessions: t.sessions, minutes: t.minutes }))
  const labels = series.map(t => t.label)
  // Side by side, so a usual week fits on one page
  const chartGap = 40
  const chartW = (W - 2 * M - chartGap) / 2
  const chartH = 320
  ensure(50 + chartH)
  const charts = [
    [months ? 'Sessions per month' : 'Sessions per week', 'bar', series.map(t => t.sessions)],
    [months ? 'Minutes per month' : 'Minutes per week', 'line', series.map(t => t.minutes)],
  ] as const
  for (const [i, [title, kind, data]] of charts.entries()) {
    const x = M + i * (chartW + chartGap)
    ctx.fillStyle = GRAY
    ctx.font = font(22, 600)
    ctx.fillText(title.toUpperCase(), x, y + 22)
    ctx.drawImage(await chartImage(kind, labels, [...data], chartW, chartH), x, y + 50)
  }
  y += 50 + chartH + 40

  // Strength by exercise (#80): heaviest weight per month, last 3 months, change since the first
  // month and a small trend line per row (the chart of the most logged exercise is off, SHOW_EXERCISE_CHART). Kept together on one page.
  const st = input.strength
  if (st && st.rows.length) {
    const rowH = 50
    const colW = 130
    const changeW = 160
    const trendW = 150
    const nameW = W - 2 * M - colW * st.months.length - changeW - trendW
    const changeX = W - M - trendW // right edge of the change column
    const trendSlots = Math.max(...st.rows.map(r => r.trend?.length ?? 0))
    ensure(70 + rowH * (st.rows.length + 1) + 20)
    heading('Strength by exercise')
    ctx.fillStyle = GRAY
    ctx.font = font(20)
    ctx.textAlign = 'right'
    ctx.fillText('heaviest set each month (kg × reps)', W - M, y - 28)
    // Header row
    ctx.font = font(21, 600)
    ctx.textAlign = 'left'
    ctx.fillText('Exercise', M, y + 30)
    ctx.textAlign = 'right'
    st.months.forEach((m, i) => ctx.fillText(formatDate(`${m}-01`, input.country, 'month'), M + nameW + colW * (i + 1) - 10, y + 30))
    ctx.fillText(st.since ? `Since ${formatDate(`${st.since}-01`, input.country, 'month')}` : 'Progress', changeX, y + 30)
    ctx.fillText('Trend', W - M, y + 30)
    ctx.textAlign = 'left'
    y += rowH
    ctx.fillStyle = LINE
    ctx.fillRect(M, y - 8, W - 2 * M, 2)
    for (const r of st.rows) {
      ctx.fillStyle = DARK
      ctx.font = font(25, 500)
      ctx.fillText(r.name, M, y + 28, nameW - 20)
      ctx.textAlign = 'right'
      ctx.font = font(25)
      r.values.forEach((v, i) => {
        ctx.fillStyle = v == null ? GRAY : DARK
        const reps = r.reps?.[i]
        ctx.font = font(reps ? 22 : 25)
        ctx.fillText(v == null ? '—' : reps ? `${weightText(v)} × ${reps}` : weightText(v), M + nameW + colW * (i + 1) - 10, y + 28, colW - 14)
      })
      ctx.font = font(25)
      const [txt, color] = r.sinceStart != null
        ? [changeText(r.sinceStart), r.sinceStart > 0 ? GREEN : r.sinceStart < 0 ? RED : GRAY]
        : [r.first ? 'New' : '—', GRAY]
      ctx.fillStyle = color
      ctx.font = font(24, r.sinceStart != null ? 700 : 400)
      ctx.fillText(txt, changeX, y + 28)
      ctx.textAlign = 'left'
      if (r.trend) sparkline(ctx, r.trend, trendSlots, W - M - 120, y + 2, 120, 32)
      y += rowH
      ctx.fillStyle = LINE
      ctx.fillRect(M, y - 8, W - 2 * M, 1)
    }
    y += 30
    // 14 Nov: the single-exercise chart is switched off (the table above already shows each
    // exercise month by month). Kept, not deleted: set SHOW_EXERCISE_CHART to true to bring it back.
    if (SHOW_EXERCISE_CHART && st.chart) {
      const h = 280
      ensure(50 + h + 30)
      ctx.fillStyle = GRAY
      ctx.font = font(22, 600)
      ctx.fillText(`${st.chart.name.toUpperCase()} · ${st.chart.months.length === 1 ? 'THIS MONTH' : `LAST ${st.chart.months.length} MONTHS`} (KG)`, M, y + 22, W - 2 * M)
      const chartLabels = st.chart.months.map(m => formatDate(`${m}-01`, input.country, 'month'))
      ctx.drawImage(await chartImage('line', chartLabels, st.chart.data, W - 2 * M, h, false), M, y + 50)
      y += 50 + h + 40
    }
  }

  // Coach review (reviewed monthly report only)
  const rv = input.review
  if (rv) {
    const textBlock = (text: string, size: number, color: string, lineH: number) => {
      ctx.font = font(size)
      for (const line of wrap(ctx, text, W - 2 * M - 40)) {
        ensure(lineH)
        ctx.fillStyle = color
        ctx.font = font(size)
        if (line) ctx.fillText(line, M + 20, y + size)
        y += lineH
      }
    }
    if (rv.weeks.length) {
      const chartW = (W - 2 * M - 40) / 2, chartH = 280
      ensure(50 + chartH + 40)
      heading('Week by week')
      const wl = rv.weeks.map(w => w.label)
      const pair = [['Sessions', rv.weeks.map(w => w.sessions)], ['Volume (kg × reps)', rv.weeks.map(w => w.volume)]] as const
      for (const [i, [title, data]] of pair.entries()) {
        const x = M + i * (chartW + 40)
        ctx.fillStyle = GRAY
        ctx.font = font(20, 600)
        ctx.fillText(title.toUpperCase(), x, y + 20)
        ctx.drawImage(await chartImage('bar', wl, [...data], chartW, chartH), x, y + 40)
      }
      y += 40 + chartH + 40
    }
    heading('Coach review')
    const lists: [string, string[], string][] = [
      ['New bests', rv.newBests, '#15803d'],
      ['Stalled (no increase in 3+ sessions)', rv.stalled, '#b45309'],
      ['In the plan, not done for 2+ weeks', rv.notDone, '#b91c1c'],
    ]
    for (const [title, names, color] of lists) {
      ensure(80)
      ctx.fillStyle = color
      ctx.font = font(24, 700)
      ctx.fillText(title, M, y + 26)
      y += 40
      textBlock(names.length ? names.join(' · ') : 'None', 24, names.length ? DARK : GRAY, 34)
      y += 14
    }
    const note = rv.coachNote.trim()
    if (note) {
      y += 10
      ensure(80)
      ctx.fillStyle = GRAY
      ctx.font = font(22, 600)
      ctx.fillText('FROM YOUR COACH', M, y + 22)
      y += 40
      textBlock(note, 26, DARK, 38)
      y += 10
    }
    if (rv.closing) {
      ctx.font = font(26, 600)
      const lines = wrap(ctx, rv.closing, W - 2 * M - 60)
      const boxH = 40 + lines.length * 38
      ensure(boxH + 30)
      y += 10
      ctx.fillStyle = '#fff7ed'
      roundRect(ctx, M, y, W - 2 * M, boxH, 20)
      ctx.fillStyle = ORANGE
      lines.forEach((line, i) => { ctx.font = font(26, 600); ctx.fillText(line, M + 30, y + 46 + i * 38) })
      y += boxH + 30
    }
  }

  // The week's plan, day by day (structured plans only; text plans are left out)
  if (input.plan) {
    const days = daysInWeekOrder(input.plan.json, input.plan.weekStart).filter(d => !d.rest || d.exercises.length)
    if (days.length) {
      heading(`Plan for the week of ${formatDate(input.plan.weekStart.slice(0, 10), input.country, 'dayMonth')}`)
      for (const d of days) {
        ensure(48 + Math.min(d.exercises.length, 3) * 38)
        ctx.fillStyle = ORANGE
        ctx.font = font(26, 700)
        ctx.fillText(d.day, M, y + 28)
        ctx.fillStyle = DARK
        ctx.font = font(26, 600)
        ctx.fillText(d.rest ? 'Rest day' : d.focus || 'Workout', M + 90, y + 28, W - 2 * M - 90)
        y += 46
        for (const e of d.exercises) {
          ensure(38)
          const detail = exerciseDetail(e)
          ctx.font = font(23)
          ctx.fillStyle = GRAY
          ctx.textAlign = 'right'
          if (detail) ctx.fillText(detail, W - M, y + 24)
          ctx.textAlign = 'left'
          const detailW = detail ? ctx.measureText(detail).width + 30 : 0
          ctx.fillStyle = DARK
          ctx.fillText(e.name, M + 90, y + 24, W - 2 * M - 90 - detailW)
          y += 38
        }
        y += 16
      }
      if (input.plan.json.note) {
        ctx.font = font(22)
        for (const line of wrap(ctx, input.plan.json.note, W - 2 * M)) {
          ensure(32)
          ctx.fillStyle = GRAY
          ctx.font = font(22)
          ctx.fillText(line, M, y + 22)
          y += 32
        }
      }
    }
  }

  // Your coach (17 Dec): photo, name, tagline, up to 3 categories, one stat line and the profile link written out
  if (input.coach) {
    const c = input.coach
    const boxH = 300
    ensure(boxH + 70)
    y += 20
    heading('Your coach')
    ctx.fillStyle = '#fff7ed'
    roundRect(ctx, M, y, W - 2 * M, boxH, 24)
    const r = 80
    const cx = M + 40 + r
    const cy = y + 40 + r
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.closePath()
    if (coachImg) {
      ctx.clip()
      const side = Math.min(coachImg.naturalWidth, coachImg.naturalHeight)
      ctx.drawImage(coachImg, (coachImg.naturalWidth - side) / 2, (coachImg.naturalHeight - side) / 2, side, side, cx - r, cy - r, 2 * r, 2 * r)
    } else {
      ctx.fillStyle = '#fed7aa'
      ctx.fill()
      ctx.fillStyle = '#c2410c'
      ctx.font = font(56, 700)
      ctx.textAlign = 'center'
      const parts = nameWithoutCoach(c.name).split(/\s+/)
      ctx.fillText(((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase(), cx, cy + 20)
      ctx.textAlign = 'left'
    }
    ctx.restore()
    const tx = cx + r + 40
    const tw = W - M - 40 - tx
    let ty = y + 70
    ctx.fillStyle = DARK
    ctx.font = font(36, 700)
    ctx.fillText(coachTitle(c.name), tx, ty, tw)
    ty += 42
    if (c.tagline) {
      ctx.fillStyle = GRAY
      ctx.font = font(24)
      ctx.fillText(c.tagline, tx, ty, tw)
      ty += 44
    }
    if (c.categories.length) {
      ctx.font = font(20, 600)
      let chipX = tx
      for (const cat of c.categories) {
        const cw = ctx.measureText(cat).width + 32
        if (chipX + cw > tx + tw) break
        ctx.fillStyle = '#ffedd5'
        roundRect(ctx, chipX, ty - 6, cw, 38, 19)
        ctx.fillStyle = '#c2410c'
        ctx.fillText(cat, chipX + 16, ty + 20)
        chipX += cw + 12
      }
      ty += 66
    }
    if (c.statLine) {
      ctx.fillStyle = ORANGE
      ctx.font = font(22, 600)
      ctx.fillText(c.statLine, tx, ty, tw)
      ty += 36
    }
    if (c.address) {
      ctx.fillStyle = DARK
      ctx.font = font(22)
      ctx.fillText(c.address, tx, ty, tw)
    }
    y += boxH + 20
  }

  // Footer on every page
  const made = formatDate(new Date(), input.country, 'medium')
  pages.forEach((c, i) => {
    const g = c.getContext('2d')!
    g.fillStyle = GRAY
    g.font = font(20)
    g.fillText(`${input.companyName} · made ${made}`, M, H - 60)
    g.textAlign = 'right'
    g.fillText(`Page ${i + 1} of ${pages.length}`, W - M, H - 60)
    g.textAlign = 'left'
  })

  const pdfPages: PdfPage[] = []
  for (const c of pages) {
    const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/jpeg', 0.9))
    if (!blob) throw new Error('Could not draw the report')
    pdfPages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height })
  }
  return imagesToPdf(pdfPages)
}

// Saves the PDF to the phone / computer (Downloads)
export async function downloadProgressPdf(input: ProgressPdfInput, fileName: string) {
  const blob = await buildProgressPdf(input)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
