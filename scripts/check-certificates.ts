// Checks the certificate rules (lib/certificates.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-certificates.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-certificates.js

import {
  normalizeCertNo, certNoProblem, issuedOnProblem, beltPairProblem, duplicateOf, sortCertificates, pendingResults,
  passedResults, certificateLine, certificateSearchLine, pendingLine, duplicateText, currentBeltCertText,
  certificateMatches, isDuplicateError, isResultTakenError,
} from '../lib/certificates'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

const ranks = [
  { id: 'w', belt_name: 'White', rank_order: 0 },
  { id: 'y', belt_name: 'Yellow', rank_order: 1 },
  { id: 'o', belt_name: 'Orange', rank_order: 2 },
]
const cert = (id: string, no: string, student_id: string, issued_on: string, extra: Record<string, unknown> = {}) => ({
  id, certificate_no: no, student_id, issued_on, from_belt: 'y', to_belt: 'o', entered_at: `${issued_on}T10:00:00Z`,
  grading_result_id: null as string | null, ...extra,
})

// Number
eq('trim + uppercase', normalizeCertNo(' dsska/26/1 '), 'DSSKA/26/1')
eq('blank number refused', certNoProblem('   '), 'Enter the certificate number')
eq('number ok', certNoProblem('2801'), null)
eq('41 characters refused', !!certNoProblem('x'.repeat(41)), true)

// Date
eq('future date refused', issuedOnProblem('2026-12-12', '2026-12-11'), "The date issued can't be in the future")
eq('today ok', issuedOnProblem('2026-12-11', '2026-12-11'), null)
eq('missing date refused', issuedOnProblem('', '2026-12-11'), 'Enter the date issued')

// Belts
eq('To lower than From refused', beltPairProblem('o', 'y', ranks), 'The To belt must be higher than the From belt')
eq('same belt refused', beltPairProblem('y', 'y', ranks), 'The To belt must be higher than the From belt')
eq('double promotion ok', beltPairProblem('w', 'o', ranks), null)
eq('missing belt refused', beltPairProblem('', 'o', ranks), 'Pick both belts')

// Duplicates
const gym = [cert('a', '2801', 's1', '2026-11-03'), cert('b', 'DSSKA/26/1', 's2', '2026-11-04')]
eq('" 2801 " is a duplicate', duplicateOf(' 2801 ', gym)?.id, 'a')
eq('dsska/26/1 is a duplicate', duplicateOf('dsska/26/1', gym)?.id, 'b')
eq('editing the same row is not a duplicate', duplicateOf('2801', gym, 'a'), null)
eq('new number free', duplicateOf('2802', gym), null)
eq('duplicate text', duplicateText(gym[0], 'Ravi K', ranks, 'IN'), '2801 is already given to Ravi K · Yellow → Orange · issued 3 Nov')
eq('DB unique error', isDuplicateError({ code: '23505', message: 'duplicate key value violates unique constraint "student_certificates_no_unique"' }), true)
eq('result taken is not a number duplicate', isDuplicateError({ code: '23505', message: 'duplicate key value violates unique constraint "student_certificates_result_unique"' }), false)
eq('result taken error', isResultTakenError({ code: '23505', message: '... "student_certificates_result_unique"' }), true)

// Lines
eq('list line', certificateLine(cert('c', '2801', 's1', '2026-12-12'), ranks, 'IN'), '#2801 · Yellow → Orange · issued 12 Dec 2026')
eq('search line', certificateSearchLine(cert('c', '2801', 's1', '2026-12-12'), ranks, 'IN'), 'Cert #2801 · Yellow → Orange · 12 Dec 2026')

// Passed results: only PASS on a COMPLETED exam, not removed
const raw = [
  { id: 'r1', student_id: 's1', from_rank_id: 'y', to_rank_id: 'o', exam_id: 'e1', result: 'pass', removed_at: null, grading_exams: { exam_date: '2026-12-01', status: 'completed' } },
  { id: 'r2', student_id: 's1', from_rank_id: 'w', to_rank_id: 'y', exam_id: 'e0', result: 'pass', removed_at: null, grading_exams: [{ exam_date: '2026-06-01', status: 'completed' }] },
  { id: 'r3', student_id: 's2', from_rank_id: 'w', to_rank_id: 'y', exam_id: 'e2', result: 'fail', removed_at: null, grading_exams: { exam_date: '2026-12-01', status: 'completed' } },
  { id: 'r4', student_id: 's3', from_rank_id: 'w', to_rank_id: 'y', exam_id: 'e3', result: 'pass', removed_at: null, grading_exams: { exam_date: '2026-12-20', status: 'scheduled' } },
  { id: 'r5', student_id: 's4', from_rank_id: 'w', to_rank_id: 'y', exam_id: 'e1', result: 'pass', removed_at: '2026-11-30T00:00:00Z', grading_exams: { exam_date: '2026-12-01', status: 'completed' } },
]
const passed = passedResults(raw)
eq('passed results', passed.map(r => r.id), ['r1', 'r2'])
eq('pending: newest exam first', pendingResults(passed, []).map(r => r.id), ['r1', 'r2'])
eq('pending: linked result gone', pendingResults(passed, [{ grading_result_id: 'r1' }]).map(r => r.id), ['r2'])
eq('pending line', pendingLine(passed[0], ranks, 'IN'), 'Passed Orange on 1 Dec · certificate not entered')

// Belt line
eq('belt line: cert for the current belt', currentBeltCertText('o', [cert('c', '2801', 's1', '2026-12-12')], []), 'Cert #2801')
eq('belt line: passed, no cert', currentBeltCertText('o', [], [passed[0]]), 'Cert no. not entered')
eq('belt line: belt set by hand', currentBeltCertText('o', [], []), null)
eq('belt line: no belt', currentBeltCertText(null, [], [passed[0]]), null)

// Sorting
eq('newest first', sortCertificates([cert('1', 'A', 's', '2026-01-01'), cert('2', 'B', 's', '2026-06-01')]).map(c => c.id), ['2', '1'])

// Search
eq('search exact match', certificateMatches(' 2801 ', gym).map(c => c.student_id), ['s1'])
eq('search: part of a number does not match', certificateMatches('280', gym), [])
eq('search: case', certificateMatches('dsska/26/1', gym).map(c => c.id), ['b'])
eq('empty search', certificateMatches('  ', gym), [])

if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nall ok')
