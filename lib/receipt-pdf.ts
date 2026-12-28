// A receipt as a one-page PDF (#139): the same content as the public page (app/receipt-view.tsx), drawn on an A4
// canvas like the reports. Nothing is stored. Browser only: load with `await import()`.

import { downloadPages, fit, loadImage } from './gym-report-pdf'
import { formatDate } from './locale'
import { formatMoneyExact } from './currency'
import { memberWord } from './labels'
import { type ReceiptView, modeLabel, receiptFileName, receiptPeriodText, totalDue } from './receipts'

const W = 1240, H = 1754, M = 100
const DARK = '#111827', GRAY = '#6b7280', LINE = '#e5e7eb', RED = '#dc2626'
const font = (size: number, weight = 400) => `${weight} ${size}px -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  return text.split('\n').flatMap(part => {
    const out: string[] = []
    let line = ''
    for (const word of part.trim().split(/\s+/)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > max) { out.push(line); line = word } else line = next
    }
    return [...out, line].map(l => fit(ctx, l, max))
  })
}

async function draw(r: ReceiptView, withLogo: boolean): Promise<HTMLCanvasElement[]> {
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
    if (r.voided) {
      ctx.save()
      ctx.translate(W / 2, H / 2)
      ctx.rotate(-Math.PI / 5)
      ctx.fillStyle = 'rgba(220, 38, 38, 0.14)'
      ctx.font = font(380, 800)
      ctx.textAlign = 'center'
      ctx.fillText('VOID', 0, 120)
      ctx.restore()
    }
    pages.push(c)
    y = 110
  }
  const text = (t: string, x: number, size: number, color = DARK, weight = 400, right = false) => {
    ctx.font = font(size, weight)
    ctx.fillStyle = color
    ctx.textAlign = right ? 'right' : 'left'
    ctx.fillText(t, x, y)
    ctx.textAlign = 'left'
  }
  const rule = () => { ctx.fillStyle = LINE; ctx.fillRect(M, y, W - 2 * M, 2) }
  const money = (n: number) => formatMoneyExact(n, r.currency)
  const { country } = r.company

  // Logo, name, address
  newPage()
  let x = M
  const logo = withLogo && r.company.logo_url ? await loadImage(r.company.logo_url) : null
  if (logo?.width && logo.height) {
    const h = 110, w = Math.min(260, (logo.width / logo.height) * h), pad = r.company.logo_dark ? 14 : 0
    if (pad) { ctx.fillStyle = DARK; ctx.fillRect(M, y - 14, w + 2 * pad, h + 2 * pad) }
    ctx.drawImage(logo, M + pad, y - 14 + pad, w, h)
    x = M + w + 2 * pad + 32
  }
  const top = y
  y += 34
  text(fit(ctx, r.company.name, W), x, 44, DARK, 700)
  ctx.font = font(24)
  for (const line of r.company.address ? wrap(ctx, r.company.address, W - M - x) : []) { y += 36; text(line, x, 24, GRAY) }
  y = Math.max(y + 60, top + 170)
  rule()

  y += 70
  text('Payment receipt', M, 36, DARK, 700)
  if (r.voided) text('VOID', W - M, 36, RED, 800, true)
  for (const [label, value] of [
    ['Receipt no.', r.receipt_no], ['Date', formatDate(r.issued_on, country, 'medium')], ['Received from', r.payer],
    ['Paid by', modeLabel(r.mode)], ...(r.ref ? [['Reference no.', r.ref]] : []),
  ]) {
    y += 48
    text(label, M, 26, GRAY)
    ctx.font = font(26, 600)
    text(fit(ctx, value, W - 2 * M - 260), M + 260, 26, DARK, 600)
  }

  // One line per person
  y += 80
  text(memberWord(r.company.business_type).one, M, 24, GRAY, 600)
  text('Amount', W - M, 24, GRAY, 600, true)
  y += 20
  rule()
  for (const l of r.lines) {
    if (y > H - 420) newPage()
    y += 52
    ctx.font = font(30, 600)
    text(fit(ctx, l.name, 720), M, 30, DARK, 600)
    text(money(l.amount), W - M, 30, DARK, 600, true)
    y += 38
    text(`${l.plan} · ${receiptPeriodText(l.start, l.end, country)}`, M, 24, GRAY)
    y += 26
    rule()
  }
  y += 66
  text('Total received', M, 32, DARK, 700)
  text(money(r.total), W - M, 40, DARK, 800, true)
  const due = totalDue(r)
  if (due > 0) {
    y += 54
    text('Balance due after this payment', M, 26, GRAY)
    text(money(due), W - M, 28, DARK, 600, true)
  }
  if (r.voided) {
    y += 60
    text('This receipt was cancelled and is not valid.', M, 26, RED, 600)
  }
  y = H - 100
  text('Payment receipt', M, 22, GRAY)
  return pages
}

export const downloadReceiptPdf = (r: ReceiptView) => downloadPages(withLogo => draw(r, withLogo), receiptFileName(r.receipt_no))
