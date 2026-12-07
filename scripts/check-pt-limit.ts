// Checks the PT limit helpers (lib/pt-limit.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-pt-limit.ts --outDir /tmp/cpl --module commonjs --target es2020 --skipLibCheck && node /tmp/cpl/scripts/check-pt-limit.js

import { ptLimitMessage, ptLimitReached, isPtLimitError, becomesActivePt, dojoPtLimitWarning } from '../lib/pt-limit'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

eq('no limit', ptLimitReached(null, 500), false)
eq('undefined = no limit', ptLimitReached(undefined, 500), false)
eq('99 of 100: room for one more', ptLimitReached(100, 99), false)
eq('100 of 100: full', ptLimitReached(100, 100), true)
eq('over the limit (existing gym): full', ptLimitReached(100, 130), true)
eq('limit 0: no PT clients', ptLimitReached(0, 0), true)

// Same text as the trigger's: 'PT limit reached (%). Contact CoachBoard to increase your limit.'
eq('message', ptLimitMessage(100), 'PT limit reached (100). Contact CoachBoard to increase your limit.')
eq('trigger error recognised', isPtLimitError('PT limit reached (100). Contact CoachBoard to increase your limit.'), true)
eq('other error not', isPtLimitError('duplicate key value violates unique constraint'), false)
eq('empty not', isPtLimitError(null), false)

eq('new PT client', becomesActivePt(null, { client_type: 'pt' }), true)
eq('new member', becomesActivePt(null, { client_type: 'member' }), false)
eq('member → PT', becomesActivePt({ client_type: 'member' }, { client_type: 'pt' }), true)
eq('archived PT restored', becomesActivePt({ client_type: 'pt', archived_at: '2026-11-01' }, { client_type: 'pt', archived_at: null }), true)
eq('active PT edited', becomesActivePt({ client_type: 'pt' }, { client_type: 'pt' }), false)
eq('PT archived', becomesActivePt({ client_type: 'pt' }, { client_type: 'pt', archived_at: '2026-12-02' }), false)

eq('dojo: PT limit empty = fine', dojoPtLimitWarning(true, '150', ''), '')
eq('dojo: PT = client limit = fine', dojoPtLimitWarning(true, '150', '150'), '')
eq('dojo: PT above = fine', dojoPtLimitWarning(true, '150', '200'), '')
eq('dojo: PT below = warning', dojoPtLimitWarning(true, '150', '100'),
  'Every dojo student counts as PT, so this dojo can only add 100 students, not 150. Leave the PT limit empty or set it to 150.')
eq('gym: PT below is normal', dojoPtLimitWarning(false, '150', '100'), '')
eq('dojo: client limit empty = no warning', dojoPtLimitWarning(true, '', '100'), '')

if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nall ok')
