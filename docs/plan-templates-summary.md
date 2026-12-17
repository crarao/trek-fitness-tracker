# Starter plan templates — work summary (17 Dec 2026)

A coach picks a starter programme on a client's page, it fills the client's next 3 weeks, and the coach tweaks it.

## Status

| Step | State |
|---|---|
| Code | PR #246 merged into `dev` (merge commit `30b917d`). `main` untouched. |
| SQL on dev (`nnxrmaiinbmxfwzefbwx`) | Run by Anand, 17 Dec. Check returned 10 policies. |
| Templates seeded on dev | Done, 17 Dec. 4 templates, every exercise linked to the starter list. |
| Testing on the dev link | Not done yet (Anand). |
| Regression R52 | Not run yet. It runs in the GitHub workflow after the dev build is deployed. |
| SQL on Mumbai (`nptxjfvkqjuekgkspemu`) | Not run. Only after testing on dev and a coach's review of the substitutions. |
| Seed on Mumbai | Not run. `npm run seed:templates -- --prod` with `SEED_PROD_CONFIRM=nptxjfvkqjuekgkspemu`. |

Dev link: https://getcoachboard-git-dev-craraos-projects.vercel.app/login/qagym

## Step 0

The code had no templates table and no "Start from template" flow, so all of Parts A–C were built.

## Part A — Data

Migration `supabase/migrations/20261217150000_plan_templates.sql`. It only adds things: no drop, delete or truncate.

- **`plan_templates`**: `name`, `level` (beginner / intermediate), `days_per_week`, `weeks` (3), `company_id` (null = global, set = a gym's own), `notes`, `archived`, `created_by`, `created_at`, `updated_at`. Names are unique among global templates and within each gym.
- **`plan_template_days`**: `template_id`, `week_no`, `day_no` (unique together), `title`, `exercises` (jsonb in the same shape plans use, no weights).
- **Who can do what (RLS):**
  - Owner, partners and coaches read the global templates and their own gym's.
  - Global templates can only be written by super admin.
  - A gym's own templates can be written by its owner, its coaches, and partners with the training switch.
  - Nobody deletes (templates are archived instead), and archived logins get nothing.
  - A trigger stops a gym login moving a template to another gym or making it global.

## Part B — Applying a template

Client page → **+ New plan → Start from a template**. Owners, partners and coaches can do this for PT clients and self-training members.

1. Pick a programme. The list is grouped by level and shows days per week and "3 weeks".
2. Pick a start date: next Monday by default, today allowed, never the past.
3. Pick the weekdays. Defaults: 3 days = Mon/Wed/Fri, 4 days = Mon/Tue/Thu/Fri, 5 days = Mon–Fri. You must pick exactly the template's number of days.
4. Preview the 3 weeks, then **Apply**.

**What Apply does:**
- The days are **copied** into ordinary `weekly_plans` rows, one per week, so editing the client's plan never changes the template.
- In each 7-day window the picked weekdays, in date order, get day 1, 2, 3…
- If the client already has plans on those dates, it first asks **"Replace the plan for these dates?"**

**How a replace works (nothing is deleted):**
- Gym-made plans that start inside the range are edited in place. Dates inside the range get the template; later dates keep what they had.
- A plan that started earlier is left as it is. The newer template week covers those dates.
- A self-training member's own repeating plan is never edited.

**Save as my gym's template:** in a plan's ⋯ menu. It saves that plan's workout days as a 1-week gym template, without weights.

## Part C — The four global templates

Seed script `scripts/seed-plan-templates.ts` (`npm run seed:templates`):
- Default is dev only. `--prod` needs an explicit confirmation. `--dry-run` doesn't touch the database.
- Re-running it updates the templates by name; it never makes copies.
- Every exercise is matched to the starter exercise list and every substitution is printed. It never adds free-text exercises.

On dev the seed was written through the Supabase connection, using the script's own matching code, because this session had no `.env.local`.

| Template | Days | Exercises | Sets × reps (weeks 1 → 2 → 3) |
|---|---|---|---|
| Beginner – 3 days (full body) | 9 | 63 | 2×12 → 3×12 → 3×10; planks 3 × 20 s → 30 s → 40 s; rest 60–90 s |
| Beginner – 4 days (upper / lower) | 12 | 96 | main 3×12 → 3×10 → 4×10; accessories 2 × 12–15 |
| Beginner – 5 days (push / pull / legs / upper / lower) | 15 | 105 | 3×12 → 3×10 → 4×10; rest 60–90 s |
| Intermediate – 4 days (upper / lower, barbell) | 12 | 87 | compounds 4×8 → 4×6 → 5×5 (2 min rest); accessories 3 × 10–12 (75 s) |

Every day has the same warm-up and cool-down every week. Every template's notes read "Starter programme. Review with your coach. Not medical advice."

### Substitutions — a coach should review these before prod

| Written in the brief | Used |
|---|---|
| Warm-up: treadmill or bike | Treadmill Walk (note: "or stationary bike") |
| Cool-down: stretching | Hamstring Stretch (note covers the full stretch) |
| DB split squat | Bulgarian Split Squat |
| Overhead press | Barbell Overhead Press |
| Barbell Romanian deadlift | Romanian Deadlift |
| Front squat or leg press | Front Squat (note: "or leg press") |

Another 23 are the same exercise under the list's own name (e.g. DB row → One-Arm Dumbbell Row).

### Choices where the brief left room

- In the beginner templates, side planks follow the plank timings.
- In the 4-day beginner template, curls, raises, pushdowns, calf raises and core work count as accessories.
- In the intermediate template, pull-ups and dips count as accessories.

## Files

| File | What |
|---|---|
| `supabase/migrations/20261217150000_plan_templates.sql` | Tables, RLS, triggers, grants |
| `lib/plan-templates.ts` | Rules (dates, weekdays, scheduling, replace actions, save as template) and the four starters |
| `scripts/check-plan-templates.ts` | About 60 checks of those rules (all pass) |
| `scripts/seed-plan-templates.ts` + `package.json` (`seed:templates`) | Seed script |
| `app/plan-template-sheet.tsx` | The Start from a template and Save as my gym's template sheets |
| `app/company/client/[id]/page.tsx` | Button in + New plan, the sheets, the ⋯ menu entry |
| `e2e-regression/plan-templates.spec.ts` | Regression R52 |
| `CLAUDE.md` | Data model, key files and conventions entries |

## Checks done

- `scripts/check-plan-templates.ts`: all passed.
- Type check clean. No new lint errors. `next build` passed.
- Dry run of the seed: 4 templates, 6 substitutions.
- On dev: 4 templates with 9 / 12 / 15 / 12 days, and no exercise without a link to the starter list.

**Not checked yet:** the sheets in a browser, and R52.

## Still to do (Anand)

1. Test on the dev link: a coach applies Beginner 3-day to a PT client (Mon/Wed/Fri gives 9 days, and week 3 differs from week 1). Then edit a day and check the template is unchanged, apply again to see the replace question, try the other templates on a self-training member, and log a session from a template day.
2. Have a coach review the substitutions.
3. Run the SQL on Mumbai, then the seed with `--prod`. Fill in the "Run in:" line at the bottom of the migration file.
4. Merge `dev` into `main` when ready.
