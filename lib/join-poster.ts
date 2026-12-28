// The QR code page for the front desk (#146): one A4 PDF, drawn in the browser like the receipts. Nothing is stored.
// Load with `await import()`.
import { downloadPages, fit, loadImage } from './gym-report-pdf'
import { QUIET, qrMatrix } from './qr'

const W = 1240, H = 1754
const font = (size: number, weight = 400) => `${weight} ${size}px -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`

export type Poster = { name: string; logo_url: string | null; logo_dark: boolean; url: string }

async function draw(p: Poster, withLogo: boolean): Promise<HTMLCanvasElement[]> {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.textAlign = 'center'
  const text = (t: string, y: number, size: number, color: string, weight = 400) => {
    ctx.font = font(size, weight)
    ctx.fillStyle = color
    ctx.fillText(fit(ctx, t, W - 160), W / 2, y)
  }

  const logo = withLogo && p.logo_url ? await loadImage(p.logo_url) : null
  if (logo?.width && logo.height) {
    const h = Math.min(180, (logo.height / logo.width) * 520), w = (logo.width / logo.height) * h
    if (p.logo_dark) { ctx.fillStyle = '#111827'; ctx.fillRect((W - w) / 2 - 20, 90, w + 40, h + 40) }
    ctx.drawImage(logo, (W - w) / 2, 110, w, h)
  }
  text(p.name, 410, 64, '#111827', 700)
  text('New student? Scan to join', 510, 52, '#111827', 600)

  const m = qrMatrix(p.url)
  const box = Math.floor(860 / (m.length + 2 * QUIET)), size = box * (m.length + 2 * QUIET)
  const x = Math.round((W - size) / 2), y = 560
  ctx.fillStyle = '#000000'
  m.forEach((row, r) => row.forEach((on, col) => { if (on) ctx.fillRect(x + (col + QUIET) * box, y + (r + QUIET) * box, box, box) }))

  text("Open your phone's camera and point it here", 1490, 36, '#374151')
  text(p.url.replace(/^https?:\/\//, ''), 1560, 32, '#374151', 600)
  text("Already in the dojo's student list? You don't need this form.", 1640, 28, '#6b7280')
  return [c]
}

export const downloadPoster = (p: Poster) => downloadPages(withLogo => draw(p, withLogo), 'new-student-qr-code.pdf')
