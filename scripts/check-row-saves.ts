// Checks quick taps on one row (lib/row-saves.ts). Exits with 1 on a failed check.
//   npx --yes tsx scripts/check-row-saves.ts
import { rowSaves } from '../lib/row-saves'

type Row = { id: string; fee: boolean; result: string | null }
let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

// A screen and a database; reply = how long each save's answer takes, fail = the save is refused
function setup(mode: 'old' | 'new') {
  const db: Row = { id: 'a', fee: false, result: null }
  const s = { screen: { ...db } }
  const run = rowSaves<Row>()
  const send = async (fields: Partial<Row>, reply: number, fail = false) => {
    await wait(5)
    if (fail) { await wait(reply); return null }
    Object.assign(db, fields)
    const answer = { ...db }
    await wait(reply)
    return answer
  }
  const tap = async (fields: Partial<Row>, reply: number, fail = false) => {
    const before = s.screen
    s.screen = { ...s.screen, ...fields }
    if (mode === 'old') { s.screen = (await send(fields, reply, fail)) ?? before; return }
    const { patch } = await run(before, fields, () => send(fields, reply, fail))
    s.screen = { ...s.screen, ...patch }
  }
  return { db, s, tap }
}

async function main() {
  // The way the grading page did it before: the late first reply wipes the Pass from the screen
  const old = setup('old')
  const a = old.tap({ fee: true }, 80); await wait(20)
  await Promise.all([a, old.tap({ result: 'pass' }, 5)])
  eq('before the fix: Pass is saved but gone from the screen', [old.db.result, old.s.screen.result], ['pass', null])

  const late = setup('new')
  const b = late.tap({ fee: true }, 80); await wait(20)
  const c = late.tap({ result: 'pass' }, 5)
  eq('shown at once', late.s.screen, { id: 'a', fee: true, result: 'pass' })
  await b
  eq('the first reply leaves the later tap alone', late.s.screen, { id: 'a', fee: true, result: 'pass' })
  await c
  eq('both kept, screen = database', [late.s.screen, late.db], [{ id: 'a', fee: true, result: 'pass' }, { id: 'a', fee: true, result: 'pass' }])

  const flip = setup('new')
  await Promise.all([flip.tap({ result: 'pass' }, 60), flip.tap({ result: 'fail' }, 5)])
  eq('Pass then Fail quickly: Fail on both', [flip.s.screen.result, flip.db.result], ['fail', 'fail'])

  const refused = setup('new')
  await Promise.all([refused.tap({ fee: true }, 30, true), refused.tap({ result: 'pass' }, 5)])
  eq('a refused save goes back, the other tap stays', refused.s.screen, { id: 'a', fee: false, result: 'pass' })

  const both = setup('new')
  await Promise.all([both.tap({ result: 'pass' }, 20, true), both.tap({ result: 'fail' }, 5, true)])
  eq('both refused: back to what the database has', both.s.screen.result, null)

  if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
  console.log('\nall passed')
}
void main()
