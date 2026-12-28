// QR code of a link, as squares (parent form, #146): the screen draws it as SVG, the printed page on a canvas.
import qrcode from 'qrcode-generator'

export const QUIET = 4   // empty squares around the code; scanners need them

export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)))
}

export const qrSvgPath = (m: boolean[][]) =>
  m.flatMap((row, r) => row.flatMap((on, c) => (on ? [`M${c + QUIET} ${r + QUIET}h1v1h-1z`] : []))).join('')
