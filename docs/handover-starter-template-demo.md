# Handover — starter plan template demo (ROADMAP #125, 9 Dec 2026)

Paste this into a new chat: "Read `docs/handover-starter-template-demo.md` and build it."

## Goal

A **small demo on dev** of how starter plan templates will work in the app, to show GigaGym (and Anand) before the full #125 is built. One template, **5 exercises**, picked from the client page's **+ New plan**. Not the full feature.

## Background (already decided, don't re-discuss)

- Proposal: `docs/starter-plans-proposal.md`. GigaGym sheet: `docs/starter-plans-gigagym.html` / `docs/GigaGym-starter-plans.pdf`. ROADMAP **#125**.
- Final design (later, not this demo): gyms own their templates (3–4 CoachBoard standards copied in at setup, owner / partner edit, max 7 per gym), new `plan_templates` table.
- Order on + New plan, decided 8 Dec: **Start from a template** first, Copy a recent plan second, Generate with AI third. AI stays, just moves down. Nothing is removed.

## Demo scope: no SQL

Hard-code the template in code (Option 1 in the proposal), so nothing needs running in Supabase:

1. **`lib/starter-plans.ts`**: export `STARTER_PLANS: { id, name, who, plan: PlanJson }[]` with **one** template: **"Full body starter: Week 1"**, Mon / Wed / Fri workout days (same 5 exercises each day), other days rest, `note` "Starter plan: adjust weights for the member." Exercises (exact starter-library names from `supabase/seed_exercises.sql`, weight left empty):

   | name | sets | reps | rest | note |
   |---|---|---|---|---|
   | Leg Press | 2 | 12 | 60 s | Pick a weight you could do 15 times |
   | Machine Chest Press | 2 | 12 | 60 s | |
   | Lat Pulldown | 2 | 12 | 60 s | Pull to upper chest |
   | Seated Cable Row | 2 | 12 | 60 s | Chest up |
   | Plank | 2 | 20 s | 30 s | |

   Use the `PlanJson` / `PlanDay` / `PlanExercise` types from `lib/plan-structure.ts` (7 days, Mon…Sun, `version: 1`), and run it through `normalizePlan`.
2. **Client page → + New plan** (`app/company/client/[id]/page.tsx`: the New plan sheet near line ~2565, next to "Copy one of <name>'s recent plans" and "✨ Generate with AI" ~2612): add **Start from a template** as the **first** choice → a small list (one row: name + "5 exercises · Mon, Wed, Fri") → picking it opens the manual plan editor (`showPlanForm`, `newPlanJson`) filled with the template, so the same **Assign plan** bar and leave warning apply (`planDraftKind === 'manual'`). Nothing is saved until Assign. Link exercise ids the same way AI plans are on Assign (`linkPlanExercises`), so weight / reps logging and progress work.
3. Show it only where Plans exist: **not for dojos** (`isDojo`), only with the Training module on. Coaches can use it too (they can already create plans).
4. Optional if quick: self-training **My Plan** (`components/self-training/MyPlan.tsx`, next to "Start from an earlier plan" ~line 119) → "Start from a gym template" filling `PlanEditor`.

## Rules to follow (from CLAUDE.md)

- **Rule #1: no deletion.** Don't remove the AI or copy options, only reorder and add.
- Branch off **`origin/dev`**, PR targets **`dev`** (never `main`).
- Visible wording via `memberWord()` / `staffWord()`, never a hard-coded "Member".
- `data-testid` on the new choice (e.g. `start-from-template`) and the list rows; add a check script `scripts/check-starter-plans.ts` that asserts every template exercise name resolves in the starter library (`findExercise`, exact), 7 days, Mon…Sun.
- Update CLAUDE.md Key Files (one row for `lib/starter-plans.ts`) and note under #125 in ROADMAP.md that the demo shipped (PR number).
- Run `npx tsc --noEmit`, lint and the new check script before pushing.

## Done when

On the dev link, as the QA Gym owner, opening a **new** E2E PT member (never the seeded QA PT) → Plans → + New plan → Start from a template → the 5 exercises appear in the editor → Assign → the week shows on Plans, a day can be ticked and weights logged like any plan.
