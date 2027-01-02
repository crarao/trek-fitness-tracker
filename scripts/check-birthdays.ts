// Checks the birthday rules (lib/birthdays.ts). Exits with 1 on a failed check.
//   npx --yes tsx scripts/check-birthdays.ts
import { type BirthdayStudent, birthdaysOn, upcomingBirthdays, turningAge, birthdayText, birthdayUrl } from '../lib/birthdays'
import { localNow } from '../lib/staff-attendance'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}
const S = (full_name: string, date_of_birth: string | null, extra: Partial<BirthdayStudent> = {}): BirthdayStudent =>
  ({ id: full_name, full_name, date_of_birth, ...extra })
const names = (l: BirthdayStudent[]) => l.map(s => s.full_name)
const soon = (l: BirthdayStudent[], today: string) => upcomingBirthdays(l, today).map(u => `${u.student.full_name} ${u.date}`)

console.log('1. Today and the next 7 days')
const today = '2027-01-02'
const list = [S('Today', '2018-01-02'), S('Tomorrow', '2016-01-03'), S('In7', '2015-01-09'), S('In8', '2015-01-10'), S('Yesterday', '2015-01-01'),
  S('NoDob', null), S('BadDob', '2015-02-30'), S('Archived', '2014-01-02', { archived_at: '2026-12-01' }), S('ArchivedSoon', '2014-01-03', { archived_at: '2026-12-01' })]
eq('today only; no date of birth, unreadable date and archived left out', names(birthdaysOn(list, today)), ['Today'])
eq('tomorrow and 7 days ahead in; today, 8 days ahead and yesterday out', soon(list, today), ['Tomorrow 2027-01-03', 'In7 2027-01-09'])
eq('turns 9', turningAge('2018-01-02', today), 9)
eq('on hold is not looked at: still listed', names(birthdaysOn([{ ...S('Held', '2018-01-02'), on_hold: true } as BirthdayStudent], today)), ['Held'])
eq('born today: no birthday yet', names(birthdaysOn([S('Baby', today)], today)), [])
eq('date of birth in the future: left out', names(birthdaysOn([S('Future', '2030-01-02')], today)), [])
eq('twins: one row each, by name', names(birthdaysOn([S('Diya', '2018-01-02'), S('Arjun', '2018-01-02')], today)), ['Arjun', 'Diya'])

console.log('2. 29 February')
const leap = [S('Leap', '2016-02-29')]
eq('normal year: 28 Feb', names(birthdaysOn(leap, '2027-02-28')), ['Leap'])
eq('normal year: not 1 Mar', names(birthdaysOn(leap, '2027-03-01')), [])
eq('normal year: turns 11 on 28 Feb', turningAge('2016-02-29', '2027-02-28'), 11)
eq('leap year: 29 Feb', names(birthdaysOn(leap, '2028-02-29')), ['Leap'])
eq('leap year: not 28 Feb', names(birthdaysOn(leap, '2028-02-28')), [])
eq('coming up, normal year', soon(leap, '2027-02-25'), ['Leap 2027-02-28'])

console.log('3. Year end')
const ny = [S('Jan5', '2016-01-05'), S('Jan1', '2017-01-01'), S('Dec31', '2015-12-31')]
eq('31 Dec looks into January, soonest first', soon(ny, '2026-12-31'), ['Jan1 2027-01-01', 'Jan5 2027-01-05'])
eq('31 Dec itself', names(birthdaysOn(ny, '2026-12-31')), ['Dec31'])
eq('the age is for the new year', turningAge('2017-01-01', '2027-01-01'), 10)

console.log("4. Today is the company's date")
const at = new Date('2027-01-01T20:00:00Z')   // 1:30 am on 2 Jan in India, 3 pm on 1 Jan in New York
eq('India is already on the 2nd', localNow('IN', at).date, '2027-01-02')
eq('US still on the 1st', localNow('US', at).date, '2027-01-01')

console.log('5. Messages')
const kid = S('Aarav Reddy', '2018-01-02', { guardian_name: 'Priya Reddy', guardian_phone: '+919876543210', guardian_relation: 'Mother', phone: '+919000000001' })
const adult = S('Aarav Reddy', '1990-01-02', { phone: '9876543211' })
eq('parent, India', birthdayText(kid, 'DSSKA', 'IN'), 'Namaste Priya 🙏\nWishing Aarav a very happy birthday from all of us at DSSKA! 🥋🎂')
eq('student, India', birthdayText(adult, 'DSSKA', 'IN'), 'Namaste Aarav 🙏\nHappy birthday, Aarav! Best wishes from all of us at DSSKA. 🥋🎂')
eq('parent, US', birthdayText({ ...kid, guardian_phone: '+15551234567' }, 'DSSKA', 'US'), 'Hi Priya, wishing Aarav a very happy birthday from all of us at DSSKA! 🥋🎂')
eq('student, US: the name once', birthdayText({ ...adult, phone: '+15551234567' }, 'DSSKA', 'US'), 'Hi Aarav, happy birthday! Best wishes from all of us at DSSKA. 🥋🎂')
eq('parent without a name', birthdayText({ ...kid, guardian_name: null }, 'DSSKA', 'IN').split('\n')[0], 'Namaste 🙏')
eq('never the age', /\d/.test(birthdayText(kid, 'DSSKA', 'IN')), false)
eq('link goes to the parent', birthdayUrl(kid, 'DSSKA', 'IN')?.split('?')[0], 'https://wa.me/919876543210')
eq("parent's number unreadable: to the student", birthdayUrl({ ...kid, guardian_phone: '12' }, 'DSSKA', 'IN')?.split('?')[0], 'https://wa.me/919000000001')
eq('no phone: no link', birthdayUrl(S('NoPhone', '2018-01-02'), 'DSSKA', 'IN'), null)

console.log(failed ? `\n${failed} FAILED` : '\nAll good')
process.exit(failed ? 1 : 0)
