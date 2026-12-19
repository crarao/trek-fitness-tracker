// Gym monthly report as a PDF (lib/gym-report.ts): drawn on A4 canvases from the report's numbers (saved snapshot
// or the live month) and saved with lib/pdf.ts, the same way as the progress report (lib/progress-pdf.ts). Nothing
// is stored: the PDF is made again from the data each time. Browser only: load with `await import()`.

import { imagesToPdf, type PdfPage } from './pdf'

export type PdfTile = { label: string; value: string; sub?: string | null; change?: string | null }
export type PdfSection = {
  title: string
  table?: { head: string[]; rows: string[][] } | null
  lines?: string[]                      // one row per line ("Priya · Coach Ravi · last 12 Nov")
  empty?: string                        // shown when there are no lines / rows
  more?: number                         // "+N more"
}
export type GymReportPdfInput = {
  companyName: string
  logoUrl?: string | null
  title: string                         // "November 2026"
  status: string                        // "Saved on 1 Dec 2026" / "So far — updates live"
  tiles: PdfTile[]
  sections: PdfSection[]
  footnotes: string[]
}

// 150 dpi A4, same as the progress report
const W = 1240
const H = 1754
const M = 90
const BOTTOM = H - 130
const FONT = '-apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif'
const ORANGE = '#f97316'
const DARK = '#111827'
const GRAY = '#6b7280'
const LINE = '#e5e7eb'
const TILE_BG = '#f9fafb'
const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const t = setTimeout(() => resolve(null), 4000)
    img.onload = () => { clearTimeout(t); resolve(img) }
    img.onerror = () => { clearTimeout(t); resolve(null) }
    img.src = url
  })
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1)
  return t + '…'
}

async function draw(input: GymReportPdfInput, withLogo: boolean): Promise<HTMLCanvasElement[]> {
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
    y = 90
  }
  const ensure = (h: number) => { if (y + h > BOTTOM) newPage() }

  // Header: logo (if it loads), gym name, month
  newPage()
  let x = M
  const logo = withLogo && input.logoUrl ? await loadImage(input.logoUrl) : null
  if (logo && logo.width && logo.height) {
    const h = 90, w = Math.min(200, (logo.width / logo.height) * h)
    ctx.drawImage(logo, M, y, w, h)
    x = M + w + 30
  }
  ctx.fillStyle = DARK
  ctx.font = font(44, 700)
  ctx.fillText(fit(ctx, input.companyName, W - M - x), x, y + 46)
  ctx.fillStyle = GRAY
  ctx.font = font(26, 500)
  ctx.fillText(`Monthly report · ${input.title}`, x, y + 86)
  y += 130
  ctx.font = font(22)
  ctx.fillText(input.status, M, y)
  y += 40

  // Tiles: 3 per row
  const cols = input.tiles.length === 4 ? 2 : 3, gap = 24, tw = (W - 2 * M - gap * (cols - 1)) / cols, th = 170
  input.tiles.forEach((t, i) => {
    if (i % cols === 0) { if (i) y += th + gap; ensure(th) }
    const tx = M + (i % cols) * (tw + gap)
    ctx.fillStyle = TILE_BG
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(tx, y, tw, th, 18); else ctx.rect(tx, y, tw, th)
    ctx.fill()
    ctx.fillStyle = GRAY
    ctx.font = font(21, 600)
    ctx.fillText(fit(ctx, t.label.toUpperCase(), tw - 40), tx + 22, y + 38)
    ctx.fillStyle = DARK
    ctx.font = font(48, 700)
    ctx.fillText(fit(ctx, t.value, tw - 40), tx + 22, y + 96)
    ctx.fillStyle = GRAY
    ctx.font = font(20)
    if (t.sub) ctx.fillText(fit(ctx, t.sub, tw - 40), tx + 22, y + 128)
    if (t.change) ctx.fillText(fit(ctx, t.change, tw - 40), tx + 22, y + 154)
  })
  if (input.tiles.length) y += th + 50

  // Sections
  for (const s of input.sections) {
    ensure(110)
    ctx.fillStyle = DARK
    ctx.font = font(28, 700)
    ctx.fillText(s.title, M, y + 28)
    y += 52
    ctx.strokeStyle = LINE
    ctx.lineWidth = 2
    if (s.table && s.table.rows.length) {
      const n = s.table.head.length
      const first = (W - 2 * M) * (n > 2 ? 0.5 : 0.7)
      const rest = ((W - 2 * M) - first) / Math.max(1, n - 1)
      const colX = (j: number) => (j === 0 ? M : M + first + rest * j)
      const row = (cells: string[], head: boolean) => {
        ensure(44)
        ctx.font = head ? font(21, 600) : font(24)
        ctx.fillStyle = head ? GRAY : DARK
        cells.forEach((c, j) => {
          if (j === 0) ctx.fillText(fit(ctx, c, first - 20), M, y + 28)
          else { ctx.textAlign = 'right'; ctx.fillText(c, colX(j) , y + 28); ctx.textAlign = 'left' }
        })
        y += 44
        ctx.beginPath(); ctx.moveTo(M, y - 6); ctx.lineTo(W - M, y - 6); ctx.stroke()
      }
      row(s.table.head, true)
      for (const r of s.table.rows) row(r, false)
    } else if (s.lines && s.lines.length) {
      for (const l of s.lines) {
        ensure(44)
        ctx.fillStyle = DARK
        ctx.font = font(24)
        ctx.fillText(fit(ctx, l, W - 2 * M), M, y + 28)
        y += 44
        ctx.beginPath(); ctx.moveTo(M, y - 6); ctx.lineTo(W - M, y - 6); ctx.stroke()
      }
    } else if (s.empty) {
      ensure(44)
      ctx.fillStyle = GRAY
      ctx.font = font(24)
      ctx.fillText(s.empty, M, y + 28)
      y += 44
    }
    if (s.more) {
      ensure(40)
      ctx.fillStyle = GRAY
      ctx.font = font(22)
      ctx.fillText(`+${s.more} more`, M, y + 28)
      y += 40
    }
    y += 34
  }

  // Footnotes, then the footer on every page
  // Footnotes wrap onto more lines (they used to be cut off with "…")
  for (const f of input.footnotes) {
    ctx.font = font(20)
    const lines: string[] = []
    let line = ''
    for (const word of f.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > W - 2 * M) { lines.push(line); line = word } else line = next
    }
    if (line) lines.push(line)
    for (const l of lines) {
      ensure(32)
      ctx.fillStyle = GRAY
      ctx.font = font(20)
      ctx.fillText(l, M, y + 22)
      y += 28
    }
    y += 6
  }
  pages.forEach((c, i) => {
    const g = c.getContext('2d')!
    g.fillStyle = GRAY
    g.font = font(20)
    g.fillText('Generated by CoachBoard · getcoachboard.com', M, H - 60)
    g.textAlign = 'right'
    g.fillText(`Page ${i + 1} of ${pages.length}`, W - M, H - 60)
    g.textAlign = 'left'
  })
  return pages
}

async function toPdf(pages: HTMLCanvasElement[]): Promise<Blob> {
  const out: PdfPage[] = []
  for (const c of pages) {
    const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/jpeg', 0.9))
    if (!blob) throw new Error('Could not draw the report')
    out.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height })
  }
  return imagesToPdf(out)
}

export async function downloadGymReportPdf(input: GymReportPdfInput, fileName: string) {
  let blob: Blob
  try {
    blob = await toPdf(await draw(input, true))
  } catch {
    // A logo the browser won't let us export (no CORS): draw it again without the logo
    blob = await toPdf(await draw(input, false))
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
