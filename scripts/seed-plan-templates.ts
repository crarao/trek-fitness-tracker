// Seeds the four global starter plan templates (lib/plan-templates.ts STARTER_TEMPLATES) into plan_templates /
// plan_template_days. Run AFTER supabase/migrations/20261217150000_plan_templates.sql.
//
//   npm run seed:templates                 dev (reads .env.local; refuses any other project)
//   npm run seed:templates -- --dry-run    no database: matches names against supabase/seed_exercises.sql and prints
//   npm run seed:templates -- --prod       Mumbai, only with SEED_PROD_CONFIRM=nptxjfvkqjuekgkspemu in the environment
//                                          and the prod URL + key in the environment (have a coach review the content first)
//
// Idempotent: the global templates are found by name and updated, their days upserted on
// (template_id, week_no, day_no). Nothing is ever deleted. Every exercise is matched to the starter exercise list;
// a name that isn't there uses the closest exercise, and every substitution is printed. No free-text exercises:
// a name with no match at all stops the script before anything is written.

import { readFileSync, existsSync } from 'fs'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { findExercise, nameKey, type Exercise } from '../lib/exercises'
import { STARTER_TEMPLATES, starterDays, type StarterItem } from '../lib/plan-templates'

const DEV_REF = 'nnxrmaiinbmxfwzefbwx'
const PROD_REF = 'nptxjfvkqjuekgkspemu'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const prod = args.includes('--prod')

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`)
  process.exit(1)
}

// The starter list from the repo's SQL file (dry run): names and aliases, ids made up
function exercisesFromSeedFile(): Exercise[] {
  const text = readFileSync('supabase/seed_exercises.sql', 'utf8')
  const out: Exercise[] = []
  const re = /\(null,\s*'((?:[^']|'')+)',\s*'[^']*',\s*'[^']*',\s*'\{([^}]*)\}'/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    out.push({ id: `seed-${out.length}`, company_id: null, name: m[1].replace(/''/g, "'"), aliases: m[2].split(',').map(s => s.trim()).filter(Boolean), muscle_group: null, equipment: null })
  }
  return out
}

async function main() {
  // Which project
  if (!prod && existsSync('.env.local')) config({ path: '.env.local', quiet: true } as never)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  const key = process.env.SUPABASE_SECRET_KEY || ''
  if (!dryRun) {
    if (!url || !key) fail('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed (.env.local for dev).')
    if (prod) {
      if (!url.includes(PROD_REF)) fail(`--prod: the URL is not the Mumbai project (${PROD_REF}).`)
      if (process.env.SEED_PROD_CONFIRM !== PROD_REF) fail(`--prod needs SEED_PROD_CONFIRM=${PROD_REF}. Have a coach review the templates on dev first.`)
    } else if (!url.includes(DEV_REF)) {
      fail(`This is not the dev project (${DEV_REF}): ${url}. Use --prod for Mumbai.`)
    }
  }
  console.log(dryRun ? 'Dry run (no database): names checked against supabase/seed_exercises.sql' : `Project: ${prod ? 'Mumbai (prod)' : 'dev'} — ${url}`)

  const supabase = dryRun ? null : createClient(url, key, { auth: { persistSession: false } })

  // The starter exercise list (company_id null, not archived)
  let library: Exercise[]
  if (supabase) {
    const { data, error } = await supabase.from('exercises').select('id, company_id, name, aliases, muscle_group, equipment, is_archived')
      .is('company_id', null).eq('is_archived', false).limit(2000)
    if (error) fail(`Could not read exercises: ${error.message}`)
    library = (data || []) as Exercise[]
  } else library = exercisesFromSeedFile()
  if (!library.length) fail('The starter exercise list is empty.')

  // Match every exercise first; stop before writing if any has no match
  const matched = new Map<string, { id: string; name: string }>()
  const substitutions = new Map<string, string>()
  const missing: string[] = []
  for (const t of STARTER_TEMPLATES) for (const day of t.days) for (const item of day.items) {
    if (matched.has(item.name)) continue
    const m = findExercise(item.name, library, { close: true })
    if (!m) { missing.push(item.name); continue }
    matched.set(item.name, { id: m.exercise.id, name: m.exercise.name })
    if (m.kind === 'close') substitutions.set(`${item.name} (not in the list)`, m.exercise.name)
  }
  if (missing.length) fail(`No exercise in the starter list for: ${missing.join(', ')}. Nothing was written.`)
  const resolve = (item: StarterItem) => matched.get(item.name)!
  // Every exercise whose name in the programme differs from the library's: the same exercise under the
  // library's name (renamed), or a different exercise (substitution: a coach should review these)
  const renamed = new Map<string, string>()
  for (const t of STARTER_TEMPLATES) for (const day of t.days) for (const item of day.items) {
    const lib = resolve(item)
    const asked = item.asked.replace(/^(warm-up|cool-down):\s*/i, '')
    if (nameKey(asked) === nameKey(lib.name)) continue
    // Gym shorthand read the long way before comparing: "DB" = dumbbell, "tricep" = triceps, "(… if needed)" dropped
    const spelled = asked.replace(/\(.*?\)/g, '').replace(/\bDB\b/gi, 'Dumbbell').replace(/\btricep\b/gi, 'Triceps').replace(/\bpush-ups\b/gi, 'Push-Up').trim()
    const same = [asked, spelled].some(n => findExercise(n, library, { close: false })?.exercise.id === lib.id)
    if (same) renamed.set(item.asked, lib.name)
    else substitutions.set(item.asked, `${lib.name}${item.note ? ` (note: "${item.note}")` : ''}`)
  }

  // Write: template by name (update or insert), then its days (upsert)
  for (const t of STARTER_TEMPLATES) {
    const rows = starterDays(t, resolve)
    if (!supabase) {
      console.log(`\n${t.name}: ${t.level}, ${t.days_per_week} days × ${t.weeks} weeks = ${rows.length} days`)
      for (const r of rows.filter(x => x.week_no === 1)) console.log(`  W1 D${r.day_no} ${r.title}: ${r.exercises.map(e => `${e.name} ${e.sets}×${e.reps}${e.kg ? ` @ ${e.kg} kg` : ''}`).join(' · ')}`)
      continue
    }
    const fields = { name: t.name, level: t.level, days_per_week: t.days_per_week, weeks: t.weeks, notes: t.notes, archived: false }
    const { data: found, error: findErr } = await supabase.from('plan_templates').select('id, name').is('company_id', null)
    if (findErr) fail(`Could not read plan_templates (has the SQL run?): ${findErr.message}`)
    const existing = (found || []).find(x => x.name.trim().toLowerCase() === t.name.trim().toLowerCase())
    let id = existing?.id as string | undefined
    if (id) {
      const { error } = await supabase.from('plan_templates').update(fields).eq('id', id)
      if (error) fail(`${t.name}: ${error.message}`)
    } else {
      const { data, error } = await supabase.from('plan_templates').insert({ ...fields, company_id: null, created_by: null }).select('id').single()
      if (error || !data) fail(`${t.name}: ${error?.message}`)
      id = data.id as string
    }
    const { error: dayErr } = await supabase.from('plan_template_days')
      .upsert(rows.map(r => ({ template_id: id, ...r })), { onConflict: 'template_id,week_no,day_no' })
    if (dayErr) fail(`${t.name} days: ${dayErr.message}`)
    console.log(`${existing ? 'Updated' : 'Added'}: ${t.name} (${rows.length} days)`)
  }

  console.log(`\nSubstitutions (${substitutions.size}): not in the exercise list as written, the closest exercise is used`)
  for (const [asked, used] of substitutions) console.log(`  ${asked} → ${used}`)
  console.log(`\nSame exercise, the list's name (${renamed.size})`)
  for (const [asked, used] of renamed) console.log(`  ${asked} → ${used}`)
  console.log('\nDone.')
}

main().catch(e => fail(e instanceof Error ? e.message : String(e)))
