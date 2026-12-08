# Starter plan packages — proposal for discussion (8 Dec 2026)

Background: GigaGym gives new members a standard list for their first 1–3 weeks before a coach (or the member) tailors it. CoachBoard could ship the same thing: **ready-made starter plans** that a coach (PT) or a self-training member picks instead of building from scratch or using an AI plan.

Two parts:

1. **The packages** — a first set of exercise lists to discuss (and to send to GigaGym for comments).
2. **Evaluation** — how to make them a product feature that each gym can lightly adjust.

Nothing here is built. No SQL, no code change.

> **Decided 8 Dec (Anand):** gyms own their starter plans. CoachBoard provides 3–4 standard plans, copied into each gym at setup; the gym can edit them and add their own, up to **7 active plans per gym** (archived ones don't count). See "Decision" at the end of Part 2.

---

## Part 1 — Starter packages

### Rules every package follows

- **Only names from the starter exercise library** (`supabase/seed_exercises.sql`), so each exercise links to `exercise_id` and weight / reps progress, "same as last", the progress list and the monthly report work from day one.
- **Weight left empty.** The coach (or member) fills it in on the first session; after that the "Last: …" pre-fill takes over. The note says how to pick it.
- **Same shape as today's plans:** Mon…Sun, workout days have a focus, other days are rest. Fits `plan_json` as is.
- **Three weeks = three weekly plans.** Week 1 learn the movements (mostly machines, light), Week 2 more sets, Week 3 swap some machines for free weights. After Week 3 the coach builds a personal plan (or uses AI / copies one).
- Warm-up and cool-down are written as exercises so they can be ticked, but kept short.

Reps are shown as `sets × reps`; times as `5 min` / `30 s`. Rest is a suggestion.

---

### Package A — "First 3 weeks: Full body, 3 days" (beginner, any goal)

The default for most new members. Mon / Wed / Fri (days can be moved in the builder).

**Week 1 — learn the movements (same workout all three days)**

| Exercise | Week 1 | Rest | Note |
|---|---|---|---|
| Treadmill Walk | 1 × 5 min | — | Warm-up, brisk pace |
| Cat-Cow Stretch | 1 × 10 | — | |
| Leg Press | 2 × 12 | 60 s | Pick a weight you could do 15 times |
| Machine Chest Press | 2 × 12 | 60 s | |
| Lat Pulldown | 2 × 12 | 60 s | Pull to upper chest |
| Seated Leg Curl | 2 × 12 | 60 s | |
| Machine Shoulder Press | 2 × 12 | 60 s | |
| Seated Cable Row | 2 × 12 | 60 s | Chest up, squeeze shoulder blades |
| Plank | 2 × 20 s | 30 s | |
| Hamstring Stretch | 1 × 30 s | — | Cool-down |

**Week 2 — more work:** every strength exercise goes to **3 × 12**, Plank to **3 × 30 s**, add **Glute Bridge 2 × 15** after Seated Leg Curl and **Dead Bug 2 × 10** at the end.

**Week 3 — first free weights (Day A on Mon / Fri, Day B on Wed)**

| Day A | Sets × reps | | Day B | Sets × reps |
|---|---|---|---|---|
| Treadmill Walk | 1 × 5 min | | Stationary Bike | 1 × 5 min |
| World's Greatest Stretch | 1 × 5 each side | | Cat-Cow Stretch | 1 × 10 |
| Goblet Squat | 3 × 10 | | Dumbbell Romanian Deadlift | 3 × 10 |
| Dumbbell Bench Press | 3 × 10 | | Lat Pulldown | 3 × 10 |
| One-Arm Dumbbell Row | 3 × 10 each | | Seated Dumbbell Shoulder Press | 3 × 10 |
| Leg Extension | 2 × 12 | | Reverse Lunge | 2 × 10 each |
| Face Pull | 2 × 15 | | Seated Cable Row | 3 × 10 |
| Plank | 3 × 30 s | | Side Plank | 2 × 20 s each |
| Child's Pose | 1 × 30 s | | Hip Flexor Stretch | 1 × 30 s each |

---

### Package B — "First 3 weeks: Fat loss, 4 days" (beginner, weight loss)

Two strength circuits + two cardio / core days. Mon / Tue / Thu / Fri.

**Strength circuit (Mon, Thu)** — do the list once, rest 90 s, repeat. Week 1 = 2 rounds, Week 2 = 3 rounds, Week 3 = 3 rounds with 45 s rest between rounds.

| Exercise | Reps | Note |
|---|---|---|
| Treadmill Walk | 5 min | Warm-up |
| Bodyweight Squat | 15 | Week 3: Goblet Squat 12 |
| Incline Push-Up | 10 | Week 3: Push-Up or Knee Push-Up |
| Lat Pulldown | 12 | |
| Step-Up | 10 each | |
| Seated Cable Row | 12 | |
| Glute Bridge | 15 | |
| Mountain Climber | 20 | |

**Cardio + core (Tue, Fri)**

| Exercise | Week 1 | Week 2 | Week 3 |
|---|---|---|---|
| Elliptical or Stationary Bike | 15 min easy | 20 min | 20 min, 1 min fast / 2 min easy |
| Rowing Machine | 5 min | 8 min | 10 min |
| Dead Bug | 2 × 10 | 3 × 10 | 3 × 12 |
| Bird Dog | 2 × 10 | 3 × 10 | 3 × 12 |
| Plank | 2 × 20 s | 3 × 30 s | 3 × 40 s |
| Treadmill Walk (incline) | — | 10 min | 15 min |

Plan note: "Walk 7,000+ steps on rest days." (Calories stay on the session, as today.)

---

### Package C — "Returning lifter: Upper / Lower, 4 days" (has trained before)

For members who have lifted before and only need 1–2 weeks to settle in. Mon Upper 1 / Tue Lower 1 / Thu Upper 2 / Fri Lower 2. Week 1 = 3 × 10 at a comfortable weight, Week 2 = 3 × 8 heavier, Week 3 = 4 × 8.

| Upper 1 | Lower 1 | Upper 2 | Lower 2 |
|---|---|---|---|
| Barbell Bench Press | Barbell Back Squat | Barbell Overhead Press | Romanian Deadlift |
| Barbell Bent-Over Row | Leg Press | Lat Pulldown | Bulgarian Split Squat |
| Incline Dumbbell Press | Seated Leg Curl | Dumbbell Bench Press | Barbell Hip Thrust |
| Seated Cable Row | Leg Extension | One-Arm Dumbbell Row | Lying Leg Curl |
| Dumbbell Lateral Raise | Standing Calf Raise | Face Pull | Seated Calf Raise |
| Triceps Pushdown + Dumbbell Curl | Hanging Leg Raise | Overhead Triceps Extension + Hammer Curl | Pallof Press |

Warm-up on every day: Rowing Machine 5 min + World's Greatest Stretch 1 × 5 each side.

---

### Package D — "Gentle start: 50+ / low impact, 3 days"

Common ask in Indian gyms (parents of members, members with knee or back history). Machines and bodyweight, no jumping, no floor-to-standing in a hurry. Mon / Wed / Fri, same day all three weeks; Week 1 = 2 × 10, Week 2 = 2 × 12, Week 3 = 3 × 12.

| Exercise | Note |
|---|---|
| Stationary Bike — 8 min | Warm-up, easy |
| Cat-Cow Stretch — 10 | |
| Leg Press | Feet high and wide, don't lock the knees |
| Machine Chest Press | |
| Seated Cable Row | |
| Step-Up | Low step, hold the rail |
| Machine Shoulder Press | Light; skip if shoulder pain |
| Glute Bridge | |
| Bird Dog | |
| Wall Sit — 20 s | Week 3: 30 s |
| Seated Calf Raise | |
| Deep Breathing — 2 min | Cool-down |

Plan note: "Tell your coach about any pain. Medical conditions on your profile are shown to the coach before every session."

---

### Package E — "Lower body & core, 3 days" (toning / glutes, beginner)

Mon / Wed / Fri. Week 1 = 2 × 12, Week 2 = 3 × 12, Week 3 = 3 × 10 heavier, add Barbell Hip Thrust in place of Glute Bridge.

| Day 1 | Day 2 | Day 3 |
|---|---|---|
| Treadmill Walk 5 min | Stationary Bike 5 min | Treadmill Walk 5 min |
| Goblet Squat | Leg Press | Sumo Squat |
| Glute Bridge | Dumbbell Romanian Deadlift | Walking Lunge |
| Hip Abduction Machine | Cable Kickback | Step-Up |
| Seated Leg Curl | Leg Extension | Banded Lateral Walk |
| Lat Pulldown | Machine Chest Press | Seated Cable Row |
| Dead Bug | Side Plank | Plank |
| Pigeon Stretch | Hip Flexor Stretch | Hamstring Stretch |

(One upper-body pull or push each day so the upper body isn't skipped.)

---

### Not in the first set (later, if gyms ask)

- **Push / Pull / Legs, 6 days** — a "Week 4 onwards" plan for members who stay.
- **Home / no-equipment week** — for travel weeks (bodyweight + Surya Namaskar).
- **Trek prep** (the product's origin) — step-ups, stair climber, loaded walks.
- **Dojos: not applicable** — dojos have no Plans tab (attendance + class activities instead).

---

## Part 2 — Evaluation: a package each gym can lightly adjust

### What "lightly customised" should mean

From the GigaGym conversation and how setups already work (Client app setup, belts, branches are all done by super admin during the setup consultation), the realistic level is:

1. **Pick which packages a gym gets** (e.g. GigaGym: A, B, D; a women-only studio: A, E).
2. **Rename** ("GigaGym Week 1") and **swap a few exercises** for the machines the gym actually has (no hack squat → leg press).
3. **The gym's own lists**: if the gym already has a standard Week 1–3 on paper (GigaGym does), enter it once as *their* template.
4. Coaches **adjust per member** at assign time, exactly like editing an AI plan today. Nothing is locked.

Not in scope: a template marketplace, per-member automation, gyms building packages with progression rules.

### How it fits what's already built

| Already there | What templates reuse |
|---|---|
| `plan_json` (Mon…Sun, exercises with `exercise_id`, sets / reps / weight / rest / note) | A template **is** a `PlanJson` (or three of them). No new plan format. |
| "Copy plan from another client" sheet (`app/plan-copy-sheet.tsx`) | Same pattern: pick → days fill the editor → coach edits → **Assign**. Nothing saved until Assign. |
| Exercise library: shared starter list (`company_id` null) + each gym's own, archive not delete | Same two-level model: CoachBoard templates (`company_id` null, super admin only) + gym templates. |
| Self-training "Start from an earlier plan" (`MyPlan`, `libraryOnly`) | Add "Start from a gym template" next to it. All names are library names, so `libraryOnly` is fine. |
| AI plan cap per month | A template costs no AI call: a cheaper default for the first weeks. |

### Options

**Option 1 — Templates in code (`lib/starter-plans.ts`), no SQL.**
Fastest (a day). Same five packages for every gym; no rename, no swaps, no gym's own lists. Good only to test the idea with GigaGym. Doesn't meet "customised per gym".

**Option 2 — `plan_templates` table, super admin sets up per gym (recommended).**

```
plan_templates (never deleted: archived)
  ├── company_id → companies (null = CoachBoard starter template)
  ├── pack (text: 'full_body_3', 'fat_loss_4', …), name ("Full body, 3 days — Week 1")
  ├── audience (pt | self_training | both), level (beginner | returning | gentle), goal
  ├── week_no (1, 2, 3 …: order inside the pack), days_per_week
  ├── plan_json (PlanJson, same as weekly_plans)
  ├── source_template_id → plan_templates (null; set when copied from a starter, for "reset to CoachBoard version")
  └── is_archived, created_by, created_at, updated_at
```

- **Starter templates** (`company_id` null) are seeded from a SQL file like `seed_exercises.sql`, edited by super admin only.
- **Per gym**, in Super Admin → Companies → Edit → a new **Starter plans** card (next to Client app setup): tick the packs the gym gets → each ticked pack is **copied** into the gym's own rows (`company_id` = gym, `source_template_id` set). Then rename / swap exercises in the same `PlanEditor` used everywhere. Copy-on-enable means a later change to the CoachBoard version never silently changes a gym's lists.
- **Gym's own pack**: "+ New template" in that card (super admin), so GigaGym's paper lists can be typed in at setup.
- Phase 2 (optional): owner / partner can edit their gym's templates on a page like `/company/exercises`. Start with super admin only, as with belts and branches, and open it up if gyms ask.
- RLS: the usual four `iso plan_templates …` rules + the restrictive `active` rule; read = everyone signed in to the gym (their rows + starter rows only if the gym has none? → simpler: the app only ever lists the gym's own rows); insert / update = super admin (phase 2: + owner / partner for their gym); delete = nobody.

**Option 3 — store templates as `weekly_plans` on a hidden "Template" client per gym.** No new table, but it pollutes member counts, limits, reports, the copy sheet and the billable count. Not recommended.

### Where coaches and members see it

- **Client page → + New plan** (PT): a third choice next to *Generate with AI* and *Copy a plan*: **Start from a template** → list of the gym's packs → pick week → fills the editor. Title shows "From: Full body, 3 days — Week 1".
- **Assign the whole pack** (worth discussing): on Week 1, "Also assign Weeks 2 and 3" saves three `weekly_plans` rows with consecutive `week_start`. This fits the one-plan-per-week model, so done ticks, Today's schedule, adherence and reports keep working. To check before building: how screens treat plans with a future `week_start` (the client page's "this week" and the self-training repeat rule `expandOwnPlans` both pick the plan covering a date, so it should work, but it needs a test).
- **Self-training members → My Plan**: "Start from a gym template" fills the builder; they save as today. Because their plan repeats weekly until edited, the simplest version gives them Week 1 only and a hint "Week 2 is ready when you want more" — or the multi-week assign above.
- **Add member**: optional later — a "Starter plan" picker on the form for PT / self-training so the plan exists from day one (that's the GigaGym flow). Phase 2.
- **Gyms with no templates** see nothing new.
- **Dojos**: hidden (no Plans).

### Effort (rough)

| Step | Size |
|---|---|
| SQL: table + RLS + seed of the 5 packs (dev first, then Mumbai) | small |
| Super Admin card: tick packs → copy into gym, edit with `PlanEditor`, archive / restore | medium |
| + New plan → Start from a template (PT) | small (copy sheet pattern) |
| My Plan → Start from a gym template (self-training) | small |
| Assign Weeks 2–3 together | small–medium (test the future-week behaviour) |
| Check script (`scripts/check-plan-templates.ts`: every exercise name resolves to the library, 7 days, weeks in order) + smoke `data-testid` + one regression test | small |
| Phase 2: owner / partner edits their gym's templates; template on Add member | medium, later |

### Recommendation

Go with **Option 2, super admin–managed**, in the same style as Client app setup and belts: CoachBoard ships 4–5 starter packs, super admin ticks and tweaks them for each gym during setup, coaches start from them and adjust per member. It's light for gyms, makes setup a selling point ("your Week 1–3 lists, ready in the app"), costs no AI, and keeps every plan inside the existing `plan_json` → logging → reports chain.

### Decision (8 Dec) and what changes

- **Gyms own the plans.** At setup, the 3–4 CoachBoard standards (suggested: A Full body, B Fat loss, D Gentle start, + C or E) are copied into the gym as the gym's own rows. From then on they're the gym's: CoachBoard updates never touch them.
- **Owner / partner edit them** on a page like `/company/exercises` (rename, swap exercises, change weeks, archive / restore, + New plan). Super admin can do the same during the setup consultation. Coaches and members use them, can't edit them.
- **Limit: 7 active plans per gym** (a pack of Weeks 1–3 counts as one plan). Checked in the app and by a database trigger, like the PT limit; archived plans don't count. Could become a per-gym number later (`companies.template_limit`) if a gym needs more.
- RLS: read = everyone signed in to the gym; insert / update = owner / partner of the gym + super admin; delete = nobody (archive).
- **Cost:** none to run. A plan is a few KB of text; 7 per gym × 100 gyms is well under 5 MB of database space, inside the current Supabase plan. No AI calls (it lowers AI use, since coaches start from a template instead of generating). The only cost is building it.

### Questions for Anand / GigaGym

1. Can GigaGym share their actual Week 1–3 lists? They'd become their own pack (and a sanity check on ours).
2. Do they give **the same list to everyone** for the first weeks, or one per goal (fat loss / muscle / general)?
3. Should the starter plan be set **when the member is added**, or by the coach at the first session?
4. Weeks 2–3: assign all three at once, or one week at a time?
5. ~~Should owners edit their own templates?~~ Decided: yes, gyms own them (max 7).
6. Is this part of every plan, or a paid add-on ("Starter plan pack")?
