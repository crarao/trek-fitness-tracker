// Checks lib/day-ticks.ts. Run: npx tsx scripts/check-day-ticks.ts
import { addTicks, readTicks, ticksKey } from '../lib/day-ticks'

let failed = 0
const check = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`)
}
const D = '2027-01-02'
const one = addTicks(null, D, ['a'])
check('nothing saved yet', readTicks(null, D), [])
check('first tick is read back the same day', readTicks(one, D), ['a'])
check('later ticks are added, each once', readTicks(addTicks(one, D, ['b', 'a']), D), ['a', 'b'])
check('the next day starts empty', readTicks(one, '2027-01-03'), [])
check('the first tick of a new day replaces the old list', readTicks(addTicks(one, '2027-01-03', ['c']), '2027-01-03'), ['c'])
check('unreadable text = no ticks', readTicks('{oops', D), [])
check('wrong shape = no ticks', [readTicks('5', D), readTicks(`{"day":"${D}","ids":"a"}`, D), readTicks(`{"day":"${D}","ids":[1,"a"]}`, D)], [[], [], ['a']])
check('fees and birthdays, and two gyms, never mix', new Set([ticksKey('fees', '1'), ticksKey('birthdays', '1'), ticksKey('fees', '2')]).size, 3)
console.log(failed ? `${failed} FAILED` : 'All checks passed')
process.exit(failed ? 1 : 0)
