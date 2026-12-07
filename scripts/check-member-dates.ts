// Checks the Joined on / date of birth / left on helpers (lib/member-dates.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-member-dates.ts --outDir /tmp/cmd --module commonjs --target es2020 --skipLibCheck && node /tmp/cmd/scripts/check-member-dates.js

import {
  isIsoDate, joinedOn, trackingSince, yearsBetween, ageOf, ageText, yearsBefore,
  dobProblem, joinedProblem, leftProblem, beltBeforeJoining, latestTodayIso,
} from '../lib/member-dates'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

// Dates
eq('real date', isIsoDate('2017-03-10'), true)
eq('30 Feb is not a date', isIsoDate('2026-02-30'), false)
eq('29 Feb in a leap year', isIsoDate('2024-02-29'), true)
eq('29 Feb in a non-leap year', isIsoDate('2025-02-29'), false)
eq('not a string', isIsoDate(null), false)

// Joined on: joined_on, else the record date
eq('joined_on wins', joinedOn({ joined_on: '2022-06-01', created_at: '2026-12-07T10:00:00Z' }), '2022-06-01')
eq('no joined_on → created_at day', joinedOn({ joined_on: null, created_at: '2026-10-05T18:30:00+00:00' }), '2026-10-05')
eq('neither → null', joinedOn({}), null)
eq('no person → null', joinedOn(null), null)
// Tracking always uses the record date, even with joined_on set
eq('tracking = created_at', trackingSince({ joined_on: '2022-06-01', created_at: '2026-12-07T10:00:00Z' }), '2026-12-07T10:00:00Z')

// Age from date of birth
eq('birthday today', yearsBetween('2017-12-07', '2026-12-07'), 9)
eq('birthday tomorrow', yearsBetween('2017-12-08', '2026-12-07'), 8)
eq('birthday yesterday', yearsBetween('2017-12-06', '2026-12-07'), 9)
eq('29 Feb: 28 Feb of a non-leap year = not yet', yearsBetween('2016-02-29', '2025-02-28'), 8)
eq('29 Feb: 1 Mar of a non-leap year = birthday passed', yearsBetween('2016-02-29', '2025-03-01'), 9)
eq('29 Feb: 29 Feb of a leap year', yearsBetween('2016-02-29', '2024-02-29'), 8)
eq('born today = 0', yearsBetween('2026-12-07', '2026-12-07'), 0)
eq('future DOB = null', yearsBetween('2027-01-01', '2026-12-07'), null)
eq('DOB 2017-03-10 on 7 Dec 2026', ageOf({ date_of_birth: '2017-03-10' }, '2026-12-07'), 9)
eq('no DOB → typed age', ageOf({ date_of_birth: null, age: 34 }, '2026-12-07'), 34)
eq('DOB wins over typed age', ageOf({ date_of_birth: '2017-03-10', age: 30 }, '2026-12-07'), 9)
eq('neither → null', ageOf({ age: null }, '2026-12-07'), null)
eq('age text', [ageText(8), ageText(1), ageText(0), ageText(null)], ['8 yrs', '1 yr', 'under 1 yr', ''])

// Validation
eq('100 years before', yearsBefore('2026-12-07', 100), '1926-12-07')
eq('100 years before 29 Feb 2024', yearsBefore('2024-02-29', 100), '1924-02-29')
eq('1 year before 29 Feb 2024', yearsBefore('2024-02-29', 1), '2023-02-28')
eq('dojo: DOB required', dobProblem('', '2026-12-07', true), "Enter the student's date of birth")
eq('gym: DOB optional', dobProblem(null, '2026-12-07', false), null)
eq('DOB in the future', dobProblem('2026-12-08', '2026-12-07', true), "Date of birth can't be in the future")
eq('DOB today is fine', dobProblem('2026-12-07', '2026-12-07', true), null)
eq('DOB 100 years ago today is fine', dobProblem('1926-12-07', '2026-12-07', true), null)
eq('DOB over 100 years ago', dobProblem('1926-12-06', '2026-12-07', true), "Date of birth can't be more than 100 years ago")
eq('DOB not a date', dobProblem('2017-02-30', '2026-12-07', true), 'Enter a valid date of birth')
eq('joined optional', joinedProblem(null, '2026-12-07'), null)
eq('joined in the future', joinedProblem('2026-12-08', '2026-12-07'), '"Joined on" can\'t be in the future')
eq('joined today', joinedProblem('2026-12-07', '2026-12-07'), null)
eq('past: left required', leftProblem('', '2021-01-01', '2026-12-07', true), 'Enter the date they left')
eq('archive: left optional', leftProblem('', '2021-01-01', '2026-12-07', false), null)
eq('left before joined', leftProblem('2020-12-31', '2021-01-01', '2026-12-07', true), '"Left on" can\'t be before "Joined on"')
eq('left = joined is fine', leftProblem('2021-01-01', '2021-01-01', '2026-12-07', true), null)
eq('left in the future', leftProblem('2026-12-08', '2021-01-01', '2026-12-07', true), '"Left on" can\'t be in the future')
eq('joined 2021, left 2024', leftProblem('2024-08-15', '2021-03-01', '2026-12-07', true), null)

// Belt since before joining: a soft note
eq('belt before joining', beltBeforeJoining('2020-01-01', '2022-06-01'), true)
eq('belt after joining', beltBeforeJoining('2025-09-01', '2022-06-01'), false)
eq('no belt date', beltBeforeJoining('', '2022-06-01'), false)

// Server "today" never refuses today's date: UTC+14
eq('UTC 7 Dec 23:00 → 8 Dec', latestTodayIso(new Date('2026-12-07T23:00:00Z')), '2026-12-08')
eq('UTC 7 Dec 05:00 → 7 Dec', latestTodayIso(new Date('2026-12-07T05:00:00Z')), '2026-12-07')

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
