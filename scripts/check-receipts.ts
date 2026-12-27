// Prints the receipt rules (lib/receipts.ts, #139) for sample inputs. Fails (exit 1) on a wrong answer.
//   npx tsc scripts/check-receipts.ts --outDir /tmp/crec --module commonjs --target es2020 --skipLibCheck && node /tmp/crec/scripts/check-receipts.js
import {
  type PeriodPayment, type ReceiptShare, cleanPrefix, defaultPrefix, dueAfter, modeLabel, paidForText, prefixProblem, receiptFileName,
  receiptMessage, receiptPeriodText, receiptYear, validToken,
} from '../lib/receipts'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} → ${JSON.stringify(got)}${ok ? '' : ` (expected ${JSON.stringify(want)})`}`)
}

const token = 'abcDEF123_-abcDEF123_-ab'
eq('link check', [token, token.slice(1), token + 'x', token.replace('a', '%'), ''].map(validToken), [true, false, false, false, false])

const pay = (amount: number, at: string, extra: Partial<PeriodPayment> = {}): PeriodPayment =>
  ({ membership_id: 'm1', amount, created_at: at, voided_at: null, legacy: false, ...extra })
const period = { id: 'm1', price: 4500, cancelled_at: null }
const pays = [pay(3000, '2027-01-04T10:00:00.5+00:00'), pay(1500, '2027-01-20T10:00:00+00:00'), pay(999, '2027-01-04T09:00:00+00:00', { membership_id: 'm2' })]
eq('first receipt keeps its balance after the rest is paid', dueAfter(period, pays, pays[0].created_at), 1500)
eq('second receipt: nothing due', dueAfter(period, pays, pays[1].created_at), 0)
eq('a void payment is due again', dueAfter(period, [{ ...pays[0], voided_at: 'x' }, pays[1]], pays[1].created_at), 3000)
eq('a payment from before receipts always counts', dueAfter(period, [pay(1000, '2028-01-01T00:00:00+00:00', { legacy: true }), pays[0]], pays[0].created_at), 500)
eq('a cancelled period owes nothing', dueAfter({ ...period, cancelled_at: 'x' }, pays, pays[0].created_at), 0)

eq('period: the last day, not the next due day', receiptPeriodText('2027-01-01', '2027-04-01', 'IN'), '1 Jan 2027 – 31 Mar 2027')
eq('paid for', [
  paidForText([{ name: 'Aarav Rao', period: 'Jan–Mar' }]), paidForText([{ name: 'Aarav Rao', period: 'Jan–Mar' }, { name: 'Diya Rao', period: 'Jan–Mar' }]),
  paidForText([{ name: 'Aarav Rao', period: 'Jan–Mar' }, { name: 'Diya Rao', period: 'Jan' }])],
['Aarav (Jan–Mar)', 'Aarav and Diya (Jan–Mar)', 'Aarav (Jan–Mar) and Diya (Jan)'])

const share: ReceiptShare = { receipt_no: 'DSSKA/26-27/0042', share_token: token, total: 4500, currency: 'INR',
  lines: [{ name: 'Aarav Rao', period: 'Jan–Mar' }],
  person: { full_name: 'Aarav Rao', phone: '+919876543210', guardian_name: 'Priya Rao', guardian_phone: '+919876500000' } }
const parent = receiptMessage(share, 'https://dsska.getcoachboard.com', 'IN')
eq('dojo: to the parent', [parent.text, parent.toParent, parent.url.startsWith('https://wa.me/919876500000?text=')],
  [`Namaste Priya 🙏\nReceipt DSSKA/26-27/0042 · ₹4,500 received for Aarav (Jan–Mar).\nView: https://dsska.getcoachboard.com/r/${token}`, true, true])
const own = receiptMessage({ ...share, person: { full_name: 'Aarav Rao', phone: '+919876543210' } }, '', 'IN')
eq('gym: to the member, no parent', [own.to, own.toParent, own.url.startsWith('https://wa.me/919876543210?')], ['Aarav Rao', false, true])
const none = receiptMessage({ ...share, person: { full_name: 'Aarav Rao', phone: null } }, '', 'IN')
eq('no number: pick the chat in WhatsApp', [none.hasNumber, none.url.startsWith('https://wa.me/?text=')], [false, true])

eq('number year', [receiptYear('IN', '2027-03-31'), receiptYear('IN', '2027-04-01'), receiptYear('US', '2027-03-31'), receiptYear('IN', '2100-01-01')], ['26-27', '27-28', '2027', '99-00'])
eq('prefix when none is set', [defaultPrefix('dsska', 'x'), defaultPrefix(null, 'Reach Top Fitness Club'), defaultPrefix(null, '—')], ['DSSKA', 'REACHTOPFITN', 'CB'])
eq('prefix check', [cleanPrefix(' ds ska '), prefixProblem(''), prefixProblem('DSS-1'), !!prefixProblem('A'), !!prefixProblem('A/B'), !!prefixProblem('ABCDEFGHIJKLM')], ['DSSKA', '', '', true, true, true])
eq('mode, file name', [modeLabel('upi'), modeLabel('not_recorded'), receiptFileName('DSSKA/26-27/0042')], ['UPI', 'Not recorded', 'Receipt DSSKA-26-27-0042.pdf'])

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1) }
console.log('\nAll receipt checks passed')
