@AGENTS.md

# ⛔ RULE #1 — NO DELETION (read before doing anything)

Claude must never delete anything in this project — code or data.

- **Code / files:** do not delete files or folders, do not `git rm`, do not delete branches, do not force-push, do not reset or discard commits. Do not remove existing features or blocks of code. Editing a line in place is fine; removing code that isn't being directly replaced is not.
- **Database (Supabase):** never run `DELETE`, `DROP`, `TRUNCATE`, or `ALTER TABLE ... DROP COLUMN`, and never write migrations or scripts that do. Never reset the database. Never delete auth users.
- **If a task seems to need a deletion:** stop, explain exactly what would be deleted and why, and wait. Only proceed if Anand explicitly approves that specific deletion in the conversation.
- This rule is about what Claude does. It does not mean removing the app's own delete features (delete client, archive, delete company) — leave those as they are.

`.claude/settings.json` also blocks common delete commands as a backstop. Do not edit or weaken it.

# CoachBoard — Session Reference

## Project Overview

Multi-tenant fitness coaching SaaS (white-labeled as "CoachBoard"). Companies sign up, add clients, assign AI-generated workout plans, and track progress. Originally trek-focused; now supports gym, pilates, yoga, cycling, and general coaching.

**Stack:** Next.js 16 (App Router) · Supabase (Postgres + Auth) · Tailwind CSS 4 · Chart.js · Anthropic Claude Haiku (AI plans + insights) · Vercel (hosting)

**Stage:** Active development. Core flows fully working. First customer trial underway as of April 2026. Work goes to the `dev` branch first (dev Supabase + dev link), then `main` = production on Vercel; see Conventions → Dev / prod setup.

---

## User Roles

Roles are stored in `profiles.role`. Login always goes through `/login`, then redirects by role.

### `super_admin` → `/admin`
Platform owner (Anand). Manages all companies: create, edit, activate/deactivate, set `client_limit` and `pt_limit`, toggle per-company feature flags (`feedback_enabled`, `ai_insights_enabled`, `session_notes_enabled`, `client_module_enabled`), manage subscription status, add/remove partner logins per company.

### `company_admin` → `/company`, `/company/client/[id]`
Coach/org admin scoped to their own company. Creates and manages clients (up to `client_limit`), assigns AI-generated weekly plans (Claude Haiku, business-type-aware), reviews session logs, provides written feedback on sessions. Sees subscription countdown banner when account is near expiry.

### `partner` → `/company` (shown as the gym's word: "Manager", … — ROADMAP #125)
Staff login for a gym (receptionist, branch manager). Same dashboard view as `company_admin`, limited by their **switches**. Added by super admin (Companies → Edit → Partner Logins) **or by the owner** (dashboard → Managers section, `app/company/managers-section.tsx`), up to `companies.partner_limit` (default 2; only super admin changes it). Default password = phone number. Only the owner adds / turns off managers, changes their switches and resets their passwords; a manager never manages managers.
- **Switches** (`profiles.staff_permissions` jsonb; `lib/staff-permissions.ts`): `money`, `members`, `leads`, `coaches`, `training`. A key set to `false` = refused; missing key / null column = allowed (partners from before 8 Dec keep everything). New managers from the owner start with everything but money. Read them with `staffCan(role, perms, key)` (pages) / `callerCan(caller, key)` (API routes); never compare the jsonb by hand.
- **Enforced in the database** (`supabase/migrations/20261208120000_manager_permissions.sql`): `staff_can(key)` + restrictive `iso <table> manager <action>` rules — memberships read / update / delete need money, insert needs members (a manager without money can record a fee, never read amounts back); `subscription_payments` read needs money; `leads` needs leads; `member_holds` writes need members; plans, sessions, feedback, exercise logs, attendance, class logs and leave writes need training; trigger `protect_staff_access` (client edits need members, diet plan needs training; `staff_permissions` and a partner's `archived_at` only from the server). **A manager without money never queries `memberships`**: plan + dates (+ currency, no amounts) come from `rpc('gym_membership_status')`, and Back from hold moves the end date with `rpc('extend_membership_end')`.
- **Turned off, never deleted** (`/api/managers`: `archived_at` + Auth ban, like coaches): `proxy.ts` sends an open session to `/login?off=partner`, `getCaller` answers 403 `PARTNER_OFF_MESSAGE`, and `get_my_role()` / `is_active_login()` treat an archived partner as no login. Turning one back on counts against the limit. Super admin's Remove (delete) is unchanged.
- **The word:** `companies.partner_word` (super admin, Companies → Edit → Partner Logins → Called; empty = "Partner"), via `partnerWord()` / `partnerWordPlural()`. Only the visible word changes: role, routes and variables stay `partner`.
- Future: will be scoped to a branch via `branch_id` when branch filtering ships.

### `coach` → `/coach`, `/company/client/[id]` (ROADMAP #40)
Gym coach. Added by the owner or a partner from the dashboard's Coaches section (no limit, not counted in `client_limit`); turned off with `archived_at` + an auth ban via `/api/set-coach-active`, never deleted. `/coach` is today's training list (who is expected today, done or not; no missed / follow-up prompts). Sees **all PT clients** of the gym plus staff names: opens any PT client, sees plans, sessions, progress and the "Before you start" card, marks done, logs sessions, creates and edits plans (AI cap applies; `generate-plan` and `ai-plan-usage` allow `PLAN_ROLES`). Can't see payments / amounts, revenue, leads or settings, can't add / edit / archive / delete members, change the primary coach, give feedback (reads it) or delete plans. Membership only as plan and dates from `rpc('pt_membership_status')`: **never query `memberships` as a coach**. Every other API route is `STAFF` only and returns 403 to coaches. **Login / password:** India = phone number, first password = the phone number; other countries = email + password, or phone + country code (password = the number), see `staffLogin`. The owner / a partner sets a new password from Coaches → Password (`/api/reset-password` allows their own gym's coach logins); the coach changes their own from Password on `/coach` (`supabase.auth.updateUser`).

### `client` → `/client`
End user. Logs workout sessions, views assigned weekly plans, tracks progress via charts (activities/week, minutes/week, day streak), requests AI coaching insights. Feature visibility is controlled by per-company feature flags. **Archived client = locked out** (same `archived_at` check as coaches, no Auth ban): `proxy.ts` sends an open session to `/login?off=client` (signed out there), `getCaller` answers 403 `CLIENT_OFF_MESSAGE`, and the login page signs an archived client straight out again with "Your account is inactive. Please contact your gym." Restore (`archived_at` null) lets them in on the next request.

---

## Data Model

```
companies
  ├── name, email, phone, logo_url
  ├── is_active, is_trial, trial_end
  ├── client_limit, pt_limit
  ├── partner_limit (default 2)       ← owner-level partner logins; super admin only
  ├── partner_word (text, null = "Partner") ← the gym's word for a partner login ("Manager"); super admin only (#125)
  ├── feedback_enabled, ai_insights_enabled, session_notes_enabled
  ├── client_module_enabled
  ├── country (IN | AE | US | CA, default IN) ← HOME country: date format, phone code, client login method (Super Admin label "Home country")
  ├── currency (INR | AED | USD | CAD) ← BASE currency, pre-filled from the country, super admin can change it; always in allowed_currencies (DB check)
  ├── multi_country_enabled (bool, default false) ← super admin switch: clients from other countries / payments in other currencies (#75)
  ├── allowed_currencies (text[], default {INR}) ← currencies the gym takes; base always included
  ├── business_type (gym | martial_arts | yoga | pilates | cycling | trek | general) ← super admin sets it (Create / Edit company, lib/labels.ts BUSINESS_TYPES); empty counts as general. martial_arts = a dojo: Students wording, parent details ticked by default, reminders to the parent
  ├── company_type (gym | coach, default gym) ← super admin only; 'coach' = individual coach (#60), see lib/company-type.ts
  ├── grading_enabled (bool, default false) ← super admin only (belt grading; Super Admin → Companies → Edit → Belt grading, dojos). Off = no belt fields anywhere
  ├── upi_id (text, nullable) ← super admin sets it; added to the dojo fee reminder to parents (db/2026-11-07-upi-id.md). Owners can't change it
  ├── banner_has_branding (bool, default false) ← super admin switch: the uploaded banner already has the gym's name / logo, so the login shows it whole without name / tagline / logo on top (db/2026-10-31-banner-branding.md; readable logged out)
  └── slug (unique, nullable)          ← super admin sets it; gym address <slug>.getcoachboard.com (lib/tenant.ts) and login link /login/<slug> (→ /login?company=<slug>). Rules in lib/company-slug.ts, DB guard db/2026-10-31-company-slug.md

profiles (one per user, linked to a company)
  ├── role (super_admin | company_admin | partner | client | coach)
  ├── company_id → companies
  ├── client_type (member | pt)       ← PT = personal training client
  ├── archived_at (timestamptz null)  ← null = active, set = archived (for a coach / manager: login turned off)
  ├── staff_permissions (jsonb, null)  ← partners only: {"money": false, …}; false = refused, missing = allowed (#125, lib/staff-permissions.ts)
  ├── primary_coach_id → profiles     ← client's coach, picked from a dropdown (PT: primary coach; regular member: optional trainer). Soft link, never limits access; owner/partner set it. trainer_name = old free-text field, read-only now
  ├── photo_url (text, null)          ← owner / partner / sensei photo only (shown only with companies.staff_photos_enabled, super admin switch, default off), never clients (db/2026-12-07-staff-photos.md; set via /api/staff-photo)
  ├── full_name, email, phone          ← clients: international format +919876543210 (db/2026-11-01-multi-country.md); staff: India 10 digits, others +<code><digits>
  ├── country, currency (clients)      ← client's own country / default payment currency (= the gym's unless multi-country); clients can't change them
  ├── branch_id → branches, batch_id → batches (clients, nullable) ← a dojo student's branch and home batch (#77, db/2026-11-03-branches-batches.md); they can attend any batch. Clients / coaches can't change them (protect_profile_columns); must be in the same gym, batch at that branch
  ├── guardian_name, guardian_phone, guardian_relation (clients, nullable) ← parent / guardian (Dojo Build 1, #53, db/2026-11-03-guardian.md); phone stored like phone (+E.164); relation Mother / Father / Guardian. Reminders and progress shares go to this phone when it's valid
  ├── current_rank_id → belt_ranks, rank_achieved_on (date) (clients, nullable) ← the student's CURRENT belt and since when (belt grading). Belt must be in the same gym (FK on (company_id, current_rank_id)); clients / coaches can't change them (protect_profile_columns)
  └── fitness fields: goal, age, gender, height_cm, weight_kg,
      fitness_level, food_preference (Vegetarian | Non-Vegetarian | Eggetarian | Vegan | Jain),
      meals_per_day (smallint 2–6), available_days,
      medical_conditions, emergency_contact_name/phone,
      trainer_name, diet_plan

memberships (one row per plan period, multiple per profile)
  ├── profile_id → profiles
  ├── company_id → companies
  ├── plan_type (1 Month | 3 Months | 6 Months | 1 Year)
  ├── amount_paid
  ├── currency (not null) ← the currency it was paid in; filled from the gym's currency if not sent (trigger fill_membership_currency); NEVER changes once saved (trigger protect_membership_currency)
  ├── start_date, end_date
  └── created_at

weekly_plans
  ├── client_id → profiles
  ├── week_start, plan_details, workout_time
  └── created_at

logged_sessions
  ├── client_id → profiles
  ├── session_date, duration_minutes, notes
  ├── weekly_plan_id → weekly_plans (nullable)
  └── created_at

session_feedback
  ├── session_id → logged_sessions
  ├── star_rating (nullable)
  └── admin_feedback

leads (enquiries, #52; never deleted: they end as joined or lost)
  ├── company_id → companies
  ├── name, phone, source (walk_in | instagram | referral | website | whatsapp | other)
  ├── interest (membership | pt | trial | other)
  ├── status (new | trial | joined | lost)
  ├── follow_up_date (date), last_contacted_at, lost_reason, notes
  ├── converted_profile_id → profiles (set by "Convert to member")
  ├── created_by → profiles (defaults to auth.uid())
  └── created_at, updated_at (trigger keeps updated_at current)

branches (#77; never deleted: archived)
  ├── company_id → companies, name (unique per gym, case-insensitive), address
  └── is_archived, created_at

batches (#77, a class at one branch; never deleted: archived)
  ├── company_id → companies, branch_id → branches, name (unique per branch)
  ├── days text[] (Mon…Sun), start_time, end_time (time)
  └── is_archived, created_at

attendance (#78; never deleted: untap = present false)
  ├── company_id → companies, batch_id → batches, profile_id → profiles (client), class_date (date)
  ├── present (bool), is_drop_in (bool: not their home batch)
  ├── marked_by → profiles (who tapped last), marked_at
  └── unique (batch_id, profile_id, class_date)

belt_ranks (a gym's belt ladder; supabase/migrations/20261110120000_belt_grading.sql)
  ├── company_id → companies, rank_order (unique per gym), belt_name, kyu / dan (both null = e.g. White; never both), color_hex, min_months_from_previous
  ├── set up by super admin only (app/belts-editor.tsx; DB rule 20261112130000_belt_ranks_super_admin.sql)
  └── is_active (turn off instead of deleting; a belt used by a student or history can't be deleted: FK), created_at

student_grades (belt history: one row each time profiles.current_rank_id changes)
  ├── company_id, student_id → profiles, rank_id → belt_ranks (same gym), achieved_on (date, null = unknown)
  ├── source (joined | backfill | manual | exam), exam_id → grading_exams (null; exams are Phase 2)
  └── created_by → profiles, created_at

grading_exams (a grading exam; never deleted: Cancel = status 'cancelled')
  ├── company_id, exam_date, exam_time, venue (a branch name or typed), fee_amount (null = no fee), notes
  ├── belt_fees jsonb (fee per belt graded TO, {rank id: amount}; missing = fee_amount; 20261112120000_belt_grading_fee_brown1.sql)
  └── status (scheduled | completed | cancelled), created_by, created_at, updated_at (trigger)

grading_exam_candidates (who sits an exam; supabase/migrations/20261111120000_belt_grading_phase2.sql adds the last two + the trigger)
  ├── exam_id, student_id (unique together), from_rank_id (current belt when picked), to_rank_id (next belt)
  ├── fee_paid, result (pass | fail), notice_sent_at, result_sent_at
  └── removed_at (untick = removed, never erased), cancel_sent_at (Tell parent: cancelled)
      Trigger grading_candidate_checks: one SCHEDULED exam per student; a completed / cancelled exam's list + results locked

member_holds (On hold periods, #121; supabase/migrations/20261207150000_member_holds.sql; never deleted)
  ├── company_id, profile_id → profiles (a client of the gym), started_on, expected_return_on, ended_on (null = on hold now; one open row per member)
  ├── reason (Exams | Travel | Health | Fees | Other), note, plan_extended_days (chosen on Back from hold; 0 = not extended)
  └── created_by, ended_by, created_at. RLS: owner / partner / coach read their gym's; owner / partner add + edit; nobody deletes; clients nothing

plans (CoachBoard plans by student count, #122; supabase/migrations/20261207180000_billable_counts.sql)
  ├── code (small | medium | large, unique), name, max_students, price_paise (int, paise), sort_order, is_active
  └── RLS: super admin reads; only the server / SQL writes; nobody deletes. Owners never see plans or prices

dojo_subscriptions (one per dojo, #122)
  ├── company_id (unique) → companies, plan_id → plans, discount_paise (int, default 0), grace_students (default 5)
  ├── due_day (1–28, default 10), started_on, notes, created_at, updated_at (trigger)
  └── RLS: super admin only (read / add / edit; Super Admin → Dojo plans → a dojo); owners / partners can't read it; nobody deletes

student_count_snapshots (one row per dojo per IST day, #122; upserted on (company_id, snapshot_date), never deleted)
  ├── company_id, snapshot_date, active_count, on_hold_count, archived_count, billable_count, plan_id (plan that day)
  └── written only by take_student_count_snapshots() (service role); super admin reads all, owner / partner their own dojo

dojo_billable_counts (VIEW, security_invoker: live counts per dojo (business_type martial_arts); billable = active + on hold, archived free)

subscription_payments (what a gym paid CoachBoard, #118; db/2026-12-06-subscription-payments.md; never deleted: voided)
  ├── company_id → companies, amount, currency, paid_on, period_start, period_end (inclusive), method, reference, note (the gym sees it)
  ├── created_by, created_at, voided_at / voided_by (void = hidden from the gym, super admin sees it struck through)
  └── RLS: super admin reads / adds / edits; owner + partners read their gym's; nobody deletes

exercise_logs (weight / reps per exercise per session, #80)
  ├── session_id → logged_sessions, client_id → profiles, company_id → companies (copies, checked by RLS)
  ├── exercise_id → exercises (null = name not in the library), exercise_name (copy), name_key (generated)
  ├── position, sets, reps, weight (null = bodyweight), unit (kg; lb allowed, not in the app), set_details jsonb (unused)
  └── logged_by → profiles, created_at  (cascades with the session / client / company)

exercises (exercise library, #74; never deleted: archived)
  ├── company_id → companies (null = shared starter list, super admin only edits)
  ├── name (unique per gym, case-insensitive), aliases text[], muscle_group, equipment
  ├── is_archived, created_by → profiles, created_at
  └── plans keep a copy of the name in plan_json (+ optional exercise_id, weight)
```

**Membership history is preserved.** Every renewal inserts a new `memberships` row. `Correct Current` updates the latest row (for typos only). Latest membership = `ORDER BY start_date DESC LIMIT 1`.

**Archive convention.** `archived_at IS NULL` = active client. Setting `archived_at` hides the client from the dashboard, member list, and `client_limit` count. Renewing a membership auto-clears `archived_at`.

**On hold convention (#121, `supabase/migrations/20261207150000_member_holds.sql`, `lib/holds.ts`).** On hold = open `member_holds` row (`ended_on` null). Counts toward limits and billing; excluded from attendance, reminders, missed counts and exam picking. Belt eligibility is always `beltEligibleOn` (adds hold days; `lib/belts.ts eligibility` calls it); never compute it from `rank_achieved_on` alone. Archived = gone, not billed. A hold covers its start day up to (not including) the Back on day; an open hold runs to today. Months are 30 days (labels and the belt gap). Archiving closes an open hold. Pages probe the table: an error = not there yet = no On hold anywhere.

---

## Key Files

| Concern | File |
|---|---|
| Supabase browser client | `lib/supabase.ts` |
| Supabase admin client | Instantiated inline in each API route (no shared helper) |
| Public landing page (getcoachboard.com) | `app/page.tsx` — logged-in users redirect to `/dashboard` |
| Home page sections | hero → audience cards → #gyms → #coaches → testimonials (hidden until filled) → FAQ → #contact. Orange = gyms, blue = coaches. Only claims the product supports today. |
| Landing page content (testimonials, Instagram, walkthrough video IDs) | `app/landing-content.ts` |
| API auth check (every `/api` route calls this first) | `lib/auth-server.ts` (`getCaller`, `checkCanManageClient`) |
| Landing page contact form | `app/contact-form.tsx` → `app/api/contact/route.ts` → `contact_requests` table (read in /admin → Requests) |
| Auth + role routing | `app/login/page.tsx`, `app/dashboard/page.tsx` |
| Proxy (formerly middleware): login + role check per section | `proxy.ts` |
| Super admin UI | `app/admin/page.tsx` |
| Company admin dashboard | `app/company/page.tsx` |
| Client detail (coach view) | `app/company/client/[id]/page.tsx` |
| Leads / enquiries page | `app/company/leads/page.tsx` |
| Branches & batches page (dojos, owner / partner) | `app/company/batches/page.tsx` |
| Branches editor (super admin only; Super Admin → Companies → Edit) | `app/branches-editor.tsx` |
| Branch / batch rules (days, times, labels, sorting; check: `scripts/check-batches.ts`) | `lib/batches.ts` |
| Attendance roll call (one batch, one day) / all of today (table by batch) / monthly attendance (owner, partner, sensei) | `app/company/attendance/[batchId]/page.tsx`, `app/company/attendance/today/page.tsx`, `app/company/attendance/page.tsx` |
| Attendance rules (today's batches, roll call, month counts, parent message; check: `scripts/check-attendance.ts`) | `lib/attendance.ts` |
| Dojo class activities list (owner / partner) | `app/company/activities/page.tsx` |
| Class activities checklist + 7-day lock rules (roll call; check: `scripts/check-dojo-activities.ts`). Not `lib/activities.ts` (that one is session activity types) / save a class as logged with its ticks (All of today) | `lib/dojo-activities.ts` / `lib/class-save.ts` |
| Dojo leave + availability rules (`leaveOn`, `leaveText`, `expectedDays`, `availabilityValue`, `attendsLabel`; check: `scripts/check-leave.ts`) | `lib/leave.ts` |
| Dojo holidays calendar (owner / partner) / rules (`holidayFor`, `holidaysShown`, `canAdd`, `monthGrid`; check: `scripts/check-holidays.ts`) | `app/company/holidays/page.tsx` / `lib/holidays.ts` |
| Today's absentees + absence WhatsApp (owner / partner) / rules (`absenteesFor`, `absenceMessage`, `fillTemplate`, the Send-to-all run; check: `scripts/check-absences.ts`) | `app/company/absentees/page.tsx` / `lib/absences.ts` |
| Month by month card for one student (student page Progress + Class reports → By student → Months) / its loader | `app/student-months.tsx` / `lib/class-history.ts` |
| Dojo class reports (owner / partner / sensei: By day, By student, By activity, Grading) / rules (`indexClasses`, `loggedDays`, `dayReport`, `studentDays`, `studentTotals`, `activityReport`, `readiness`; check: `scripts/check-class-reports.ts`) | `app/company/attendance/reports/page.tsx` / `lib/class-reports.ts` |
| Server check that a client's branch / batch is in their gym (create-user, update-client) | `lib/placement-server.ts` |
| Leads rules (sources, follow-up state, WhatsApp wording, summary) | `lib/leads.ts` |
| Exercise library rules (search, labels, recent) | `lib/exercises.ts` (check: `scripts/check-exercises.ts`) |
| Weight / reps logs: parse plan text, match names to the library, pre-fill from last log, monthly top weight / volume (check: `scripts/check-exercise-logs.ts`) | `lib/exercise-logs.ts` |
| Per-exercise progress chart (old, kept, no longer shown since 19 Nov) | `app/exercise-progress.tsx` |
| Per-exercise progress list (summary strip, one row per exercise, filters, detail sheet; `mode` coach / client / self) | `components/progress/ExerciseProgress.tsx` |
| Progress list numbers: rows per exercise, range, new bests / stalled / not done, chart axis (re-exports the exercise-log helpers; the PDF imports from here; check: `scripts/check-progress.ts`) | `lib/progress.ts` |
| Plan builder: editor, exercise picker sheet, copy-plan sheet | `app/plan-editor.tsx`, `app/exercise-picker.tsx`, `app/plan-copy-sheet.tsx` |
| + New plan → "Copy one of <name>'s recent plans": last 5 started plans (one per week) with days done, ✓ / ✗ per day, exercises ticked / logged, top lifts (check: `scripts/check-recent-plans.ts`) | `lib/recent-plans.ts` (UI in the client page's New plan sheet) |
| Manage the gym's exercises (owner / partner) | `app/company/exercises/page.tsx` |
| Client app | `app/client/page.tsx` |
| Client app switches per gym (defaults by company type, card rows, `CLIENT_APP_OFF_MESSAGE`; the database mirrors them in `client_setting()`) | `lib/clientSettings.ts` |
| Self-training members: own plan repeats weekly (`ownPlanOn`, `expandOwnPlans` = in-memory weekly copies for the counters, `realPlanId`; check: `scripts/check-self-training.ts`) | `lib/self-training.ts` |
| Self-training member's My Plan (builder, library-only picker, day logging with set rows) | `components/self-training/MyPlan.tsx` |
| Set rows under a ticked exercise (coach plan day + self-training day) | `app/set-rows.tsx` |
| Monthly reports (owner / partner, super admin `?company=`): month, Generate / Generate all, coach note, PDF + WhatsApp to the member | `app/company/reports/page.tsx` |
| Reviewed monthly report numbers (weeks, new bests, stalled, not done, plateau line) | `lib/review-report.ts` |
| CoachBoard payments: super admin editor (Companies → Edit) / the gym's read-only page (from the CoachBoard Plan card) / rules (`durationText`, `periodEndFor`, `paidUntil`, `paymentProblem`, `paymentBanner` = home page banner 7 days before the paid period ends (amber) and after it (red), replaces the 20-day "Subscription renews" banner once a payment exists; check: `scripts/check-subscription-payments.ts`) | `app/subscription-payments-editor.tsx` / `app/company/billing/page.tsx` / `lib/subscription-payments.ts` |
| Super Admin → **Money** tab: CoachBoard income per month (Earned = each payment spread **by months** over its period, a billing month counts in the calendar month it starts in; periods that aren't whole months by days; Cash in = by date paid), run-rate, paid in advance, renewals due (30 days), lapsed, paid customers with no payment recorded; currencies never added together; no GST (not registered); expenses later / rules (`monthSlices`, `earnedByMonth`, `cashByMonth`, `gymStatuses`, `runRate`, `paidInAdvance`; check: `scripts/check-platform-income.ts`) | `app/admin/money-tab.tsx` / `lib/platform-income.ts` |
| Coach home (today's training list) | `app/coach/page.tsx` |
| Coach rules (today's rows, Before you start, covering) | `lib/coach-today.ts` (check: `scripts/check-coach-today.ts`) |
| Today's schedule (owner / partners, gyms + individual coaches; read-only, PT sessions by workout time) | `app/company/today/page.tsx` |
| Today's schedule rules (expected / trained / not logged, covering, coach filter, time labels; check: `scripts/check-today-schedule.ts`) | `lib/today-schedule.ts` |
| Company type helpers (`isGym`, `isCoachCompany`, `companyType`) | `lib/company-type.ts` |
| Joined on / date of birth / left on rules (`joinedOn` = shown, `trackingSince` = `created_at` for tracking, `ageOf`, `dobProblem`, `joinedProblem`, `leftProblem`, `beltBeforeJoining`; check: `scripts/check-member-dates.ts`) | `lib/member-dates.ts` |
| Business type list + wording (`BUSINESS_TYPES`, `businessType`, `memberWord`, `isDojo`) | `lib/labels.ts` |
| Parent / guardian rules (`pickRecipient`, `reminderRecipient`, `reminderText`, `hasGuardian`; check: `scripts/check-guardian.ts`) | `lib/guardian.ts` |
| Phones + phone logins: country table (IN / AE / US / CA), `loginEmailFor`, `validLocalDigits`, `toE164`, `splitE164`, `displayPhone`, `waDigits`, `staffLogin` (check: `scripts/check-phone.ts`) | `lib/phone.ts` |
| Money: `formatMoney` (₹ / AED / $ / CA$), `groupByCurrency`, `formatMoneyByCurrency` | `lib/currency.ts` |
| Country-code picker (login, Add member, staff logins) — the one shared component | `app/country-code-picker.tsx` |
| Company slug rules (suggest from name, validate, reserved words, uniqueness check) | `lib/company-slug.ts` |
| Branded login link `/login/<slug>` (forwards to `/login?company=<slug>`) | `app/login/[slug]/page.tsx` |
| Gym subdomains: read the gym from the host (`tenantSlugFromHost`, `rootHost`, `gymAddress`) | `lib/tenant.ts` |
| Gym logo / banner upload (super admin edit panel → public Storage bucket `branding/<company id>/`, shrunk in the browser; rule in `db/2026-10-31-branding-upload.md`) | `lib/branding-upload.ts` |
| Login stock banner + tagline per business type (login page and the admin preview) | `lib/login-branding.ts` |
| Owner / partner header: full name big ("Grand Master"), "DSSKA · Owner" below (`staffHeader`, 7 Dec; old `signedInLabel` kept) and the old "<Company> Admin" placeholder name (`isPlaceholderOwnerName`; owner's name on Create company, Rename in Companies → Edit → Admin Login; check: `scripts/check-owner-name.ts`) | `lib/owner-name.ts` |
| API: create user | `app/api/create-user/route.ts` |
| API: delete user | `app/api/delete-user/route.ts` |
| API: delete company | `app/api/delete-company/route.ts` |
| API: update client | `app/api/update-client/route.ts` |
| API: turn a coach login off / on | `app/api/set-coach-active/route.ts` |
| Manager (partner) switches + the gym's word for them (`staffCan`, `normalizePermissions`, `permissionSummary`, `partnerWord`; check: `scripts/check-staff-permissions.ts`) / owner's Managers section / API: a manager's switches, on / off (owner of the gym or super admin) | `lib/staff-permissions.ts` / `app/company/managers-section.tsx` / `app/api/managers/route.ts` |
| API: rename a coach / change their phone (phone login follows) | `app/api/update-coach/route.ts` |
| API: AI plan generation | `app/api/generate-plan/route.ts` |
| API: AI coaching insights | `app/api/ai-insights/route.ts` |
| API: AI diet chart (staff, reads profile server-side) | `app/api/generate-diet/route.ts` |
| API: password reset | `app/api/reset-password/route.ts` |
| API: is a client username free (any gym) / give a no-login client a username login | `app/api/check-username/route.ts`, `app/api/create-login/route.ts` (shared: `lib/username-server.ts`) |
| Client username box (live check + suggestions; Add member, Create login) | `app/username-field.tsx` |
| Belt rules (labels, chip text, history labels / order; check: `scripts/check-belts.ts`) / server checks + history rows | `lib/belts.ts` / `lib/belts-server.ts` |
| Belt grading exams list + schedule (owner / partner; senseis read-only) / one exam: edit, cancel, pick students / shared exam form | `app/company/grading/page.tsx`, `app/company/grading/[examId]/page.tsx`, `app/company/grading/exam-form.tsx` |
| Belt grading setup per gym (super admin only: Grading switch, Add standard belts, edit / add / turn off belts; Super Admin → Companies → Edit, dojos) | `app/belts-editor.tsx` |
| Last branch chip picked, remembered per phone (dashboard, Attendance month, All of today, grading exam; only with 2+ active branches) | `lib/branch-memory.ts` |
| Home + Log out bar at the top of every inner screen (owner / partner / sensei pages under `/company/…`) | `app/page-nav.tsx` |
| Belt chip (circle in the belt colour + "8 kyu" / "White"; student list, sensei home, roll call, All of today, student page) | `app/belt-chip.tsx` |
| Dojo owner / partner home (only in attendanceMode; gets the dashboard's state, handlers and existing sections as props / slots) | `app/company/dojo-home.tsx` |
| Monthly progress report: month picker (change of year), month / week counts, WhatsApp text, per-month chart totals, strength gains (check: `scripts/check-monthly-report.ts`) | `lib/monthly-report.ts` |
| On hold rules (`holdLength`, `holdDaysBetween`, `beltEligibleOn`, `memberStatus`, `notOnHold`, `holdsAsLeaves`; check: `scripts/check-holds.ts`) | `lib/holds.ts` |
| Plans + billable students (#122): meter state (`meterState`: normal / approaching / grace / over), `nextPlan`, `monthlyPaise`, `formatPaise`, `rupeesToPaise`, `planLine`, `stateMessage`, `istToday`; check: `scripts/check-billing-plans.ts` | `lib/billing-plans.ts` |
| Owner / partner home card "Students counted" (count, active / on hold, 30-day sparkline; never the plan or price; dojos only) / the trend chart (sparkline + 90-day; limit lines only on super admin pages) | `app/plan-meter-card.tsx` / `app/billable-trend.tsx` |
| Super Admin → Dojo plans (table, totals, Take snapshot now) / one dojo (trend, snapshots, edit plan) | `app/admin/dojos/page.tsx` / `app/admin/dojos/[id]/page.tsx` |
| API: daily snapshot (Vercel Cron, `CRON_SECRET`) / snapshot now (super admin) / save a dojo's plan (super admin) | `app/api/cron/snapshots/route.ts` / `app/api/admin/snapshots/route.ts` / `app/api/admin/dojo-subscription/route.ts` |
| Owner / partner / sensei photos (no member photos): shrink on the phone to a 320 px JPEG + upload (`uploadStaffPhoto`, `initials`; check: `scripts/check-staff-photo.ts`) / round photo + Add / Change / Remove (`StaffAvatar`, `PhotoPicker`; Settings → Your photo, Senseis → Edit, sensei home Settings; the photo replaces the logo in the header) / API (own photo; owner / partner their senseis'; super admin any staff; public `branding` bucket, server key) | `lib/staff-photo.ts` / `app/staff-photo.tsx` / `app/api/staff-photo/route.ts` |
| Dojo home rules (batch state, today summary, who marked, fees to collect, not seen, parent line; latestMembership / daysLeft / membershipStatus moved here from the dashboard; check: `scripts/check-dojo-home.ts`) | `lib/dojo-home.ts` |

All active code is in `/app`. `/src` was deleted — it was a legacy directory.

---

## Reference Files

Sales, pricing, and product reference documents (HTML) — open in a browser, do not edit.

| Document | Path |
|---|---|
| Feature overview | `Reference Files/coachboard-features.html` |
| Infrastructure costs | `Reference Files/coachboard-infra-costs.html` |
| Pricing | `Reference Files/coachboard-pricing.html` |
| What's included (Manage) | `Reference Files/coachboard-whats-included.html` |
| **Pricing v2 (revised Apr 2026)** | `Reference Files/coachboard-pricing-4k.html` |

---

## What's Built (as of April 2026)

### Manage module (all companies)
- Member list with search (name/phone) and status filter tabs (All / Active / Expiring / Expired / **Archived**)
- Stat cards: Total Members, Expiring Soon (with ₹ at risk), Expired, This Month revenue
- Revenue card drill-in: tap to expand → breakdown by plan type + 6-month trend
- Plan breakdown bar chart (active + expiring members by plan type)
- CoachBoard subscription countdown card (green/amber/red)
- Add member form (full-screen overlay): name, phone, email, plan, amount, dates, trainer, diet, PT flag
- Edit member panel: name/phone + membership section (Renew = new row, Correct = update existing)
- Archive client: sets `archived_at`; archived clients hidden from dashboard and slot count
- Restore client: from archived tab list or from client detail page; renewing auto-restores
- Delete client: full cascade (session_feedback → logged_sessions → weekly_plans → memberships → profiles → auth)
- Delete company: full cascade including all members and auth users
- Partner logins: super_admin adds/removes per company; partner routes to `/company`
- PT member type: `client_type = 'pt'` flag; PT badge in list; separate slot counter
- Mobile-first + PWA: installable, responsive across phone/tablet/desktop
- WhatsApp reminders: one-tap pre-filled message for expiring/expired members

### Train module (PT clients, gated by `client_module_enabled`)
- 4-tab client detail view: Profile · Plans · Sessions · Progress
- AI plan generation (Claude Haiku, heading-only format, `max_tokens: 300`)
- Coach can edit generated plan before assigning
- Weekly plan assign/edit/delete
- Session logging by client (date, duration, notes)
- Coach feedback per session (written)
- Progress charts: activities/week (bar) + minutes/week (line) — Chart.js
- Day streak tracker
- AI coaching insights (client-triggered, `max_tokens: 200`)
- Membership card on PT profile tab (plan, dates, days left, history)

### Super admin controls per company
- `client_limit` — max active (non-archived) clients
- `pt_limit` — max active PT clients (nullable = no limit). **Enforced** (2 Dec): trigger `enforce_pt_limit` refuses a NEW active PT client (Add member, Edit → PT, Restore, Renew that restores) at the limit, for everyone incl. super admin; existing PT clients are never blocked. `create-user` and the dashboard check first; messages from `lib/pt-limit.ts` (check: `scripts/check-pt-limit.ts`). SQL `supabase/migrations/20261202120000_pt_limit.sql`. Pricing is per PT clients (up to 100 on the PT plan), not per branch. For a dojo (every student is PT) Companies → Edit warns in amber when the PT limit is below the client limit (`dojoPtLimitWarning`, 7 Dec); it doesn't block saving
- `client_module_enabled` — gates entire Train module
- `feedback_enabled`, `ai_insights_enabled`, `session_notes_enabled` — sub-feature toggles
- `ai_reports_enabled` — gates Monthly AI Coach Reports (Manage Pro tier)
- `is_active`, `is_trial`, `trial_end` — subscription state

---

## To-Do List

> **Current priorities live in [`ROADMAP.md`](ROADMAP.md)** — numbered items Anand refers to in chat ("do #11"). Tick items off there (with the PR number) when they ship. The notes below are older background detail.

### Current Sprint — Next Up
1. **Automated SMS reminders + reports** — daily cron (Vercel Cron or Supabase Edge Function) finds members expiring in 7 days or lapsed, triggers SMS via MSG91 or Twilio
2. **Member photos** *(pushed ~2 months, paying customer only)*
3. **Native app** *(pushed ~2 months)*

### Core Features Pending
- **Branch-level filtering** — requires `branch_id uuid nullable FK` column added to `profiles` in Supabase first; critical for The Fitness Edge demo ("show me just Jubilee Hills"); partner logins already built, just need this column
- **Coach assignment** — add `coach_id` on client record so owners see who handles whom; needed for accountability reports and coaches seeing only their clients
- **Owner-level multi-branch dashboard** — aggregate view across all branches with drill-in per branch; most important screen for The Fitness Edge pitch
- **Testing module integration** — pending
- **Payment tracking table** — separate `payments` table (`membership_id`, `profile_id`, `company_id`, `amount`, `payment_date`, `payment_method`, `notes`) for installment support; backfill existing `amount_paid` values; revenue dashboard switches to summing `payments.amount` by `payment_date`; build when a real installment case arises
- **Lapsed-member follow-up view** — filtered list of expired members with "Send reminder" action

### US Market Adaptation
- **Currency localization** — swap ₹ symbols and INR formatting for $ / USD throughout all UI and data display
- **Phone number format** — US 10-digit numbers; update auth email convention (`{phone}@getcoachboard.in`) and `update-client` sync accordingly; may need E.164 normalization
- **SMS provider** — replace MSG91 with a US-capable provider (Twilio recommended); update cron/reminder logic
- **Stripe integration** — replace Razorpay with Stripe for US billing; subscription webhooks, plan upgrade/downgrade
- **Locale / timezone** — ensure date formatting, week-start day, and timezone handling work for US gyms
- **Compliance** — review data residency requirements; consider US Supabase region

### AI Upsell Layer — Monthly Coach Reports (Manage Pro)

**Pricing gate:** `ai_reports_enabled` flag on `companies`. Enables a Manage Pro tier (target ₹5,500/month vs ₹4,000 Standard). Super admin toggles per company.

**What it does:** On the 1st of each month, a Vercel Cron job runs per active company with `ai_reports_enabled = true`, pulls data, generates a plain-English business intelligence report via Claude Haiku, and emails it to the company_admin.

**Report sections:**

1. **Member health** — total active, new this month, expiring in 30 days, lapsed (expired + not renewed), churn vs prior month
2. **Revenue signals** — this month collections (sum of `memberships.amount_paid` where `start_date` in current month), renewal value due in next 30 days, at-risk MRR (expiring members with no upcoming renewal)
3. **Engagement** *(only if `client_module_enabled`)* — sessions logged this month vs last, clients silent for 14+ days (no `logged_sessions` entry), average sessions per PT client, top 3 most active clients
4. **AI narrative** — Claude Haiku generates a 4–6 sentence plain-English summary tying the numbers together: what's healthy, what needs attention, one suggested action. `max_tokens: 300`. Business type always passed as context (same pattern as plan generation).
5. **Program suggestions** *(only if `client_module_enabled`)* — for PT clients with 6+ weeks of logged sessions whose `weekly_plans` hasn't been updated in 3+ weeks, flag them by name as "ready for plan refresh". No AI call needed — pure query logic.

**Implementation checklist:**
- [ ] Add `ai_reports_enabled boolean default false` to `companies` in Supabase
- [ ] Add super admin toggle in `app/admin/page.tsx` (same pattern as other flags)
- [ ] Add email provider — **Resend** (resend.com): free tier 3,000 emails/month, $20/mo beyond; integrates cleanly with Next.js API routes via `npm install resend`; add `RESEND_API_KEY` env var
- [ ] Create `app/api/generate-monthly-report/route.ts` — takes `company_id`, runs all queries, calls Haiku, sends email via Resend
- [ ] Add Vercel Cron in `vercel.json`: `{ "crons": [{ "path": "/api/cron/monthly-reports", "schedule": "0 6 1 * *" }] }` — runs 6am on 1st of each month
- [ ] Create `app/api/cron/monthly-reports/route.ts` — fetches all companies with `ai_reports_enabled = true`, calls generate-monthly-report for each
- [ ] Secure cron route with `CRON_SECRET` header check (Vercel passes this automatically on Pro)

**Key queries needed:**
- New members: `profiles` where `created_at >= first of month` and `company_id` and `archived_at IS NULL`
- Expiring soon: `memberships` where `end_date` between today and +30 days, latest per profile
- At-risk MRR: expiring members × their `amount_paid` with no future membership row
- Silent PT clients: `profiles` where `client_type = 'pt'` and no `logged_sessions` row in last 14 days
- Plan stale: `profiles` pt clients where latest `weekly_plans.created_at` older than 21 days

**Email format:** Plain HTML, mobile-readable. Not a PDF. Subject: `"Your CoachBoard Monthly Report — [Month] [Year]"`. From: `reports@getcoachboard.in`.

**Shared cron infrastructure with SMS reminders** — the daily SMS cron (sprint item 1) and this monthly cron share the same pattern; build SMS cron first, this slots in naturally alongside it.

### Infrastructure (future)
- **Razorpay integration** — subscription webhooks, plan upgrade/downgrade, billing page; required to scale past 3-4 paying customers
- **Supabase Storage** — buckets for progress photos and workout plan PDFs with RLS (clients see only their own files)
- **Supabase RLS** — in place (see Known Issues → RLS status)

---

## Known Issues / Tech Debt

**RLS status (hardened 30 Oct 2026, `db/2026-10-30-rls-hardening.md`; history in `db/2026-10-25-rls-remaining.md`).** RLS is ON for every table. Each company-owned table has exactly four rules, `iso <table> <action>`, plus (17 Nov) one restrictive `iso <table> active` rule that refuses archived clients / coaches (`profiles` has four: `iso profiles active select|insert|update|delete`); cross-company test passed 117 / 117 on production. Who can do what from the browser:
- `companies`: members read their own row; super admin reads / creates / edits / deletes all; the owner may update their row, and trigger `protect_company_columns` limits that to `logo_url` / `banner_url`. Logged out (`anon`): the branded login page calls `rpc('get_company_branding', { p_slug })` (security definer, one gym's `name, slug, logo_url, banner_url, business_type, banner_has_branding`; `db/2026-10-31-company-branding-rpc.md`). The old open rule "Public can read company branding" (`USING (true)`) was dropped 31 Oct (that file's Step 2): logged out, `companies` returns 0 rows, so never read it logged out.
- `profiles`: everyone reads and updates their own row; staff read their gym and update its **clients**; coaches read their gym's PT clients and coaches (owner / partner names via `rpc('gym_staff')`); super admin all. **Only the server creates profiles**; only super admin deletes from the browser (partner removal). Trigger `protect_profile_columns` locks `role` / `company_id`, and for clients + coaches `client_type`, `archived_at`, `primary_coach_id`.
- `memberships`: staff of the gym (the profile must be in the same gym), clients read their own, super admin all; coaches nothing (plan + dates only via `pt_membership_status()`).
- `weekly_plans`, `logged_sessions`: staff of the client's gym; coaches for PT clients (no deletes); clients read their own and log their own sessions (`logged_by` empty or themselves); `weekly_plan_id` must belong to the same client.
- `session_feedback`: staff of the gym; coaches read PT clients'; clients read their own and add a star rating only (no `admin_feedback`, no edit / delete).
- `branches`, `batches` (#77, `db/2026-11-03-branches-batches.md`, `db/2026-11-03-branches-super-admin.md`): everyone signed in to the gym reads; **branches: only super admin adds / edits** (pricing per branch); **batches: owner / partner add and edit their gym's** (the branch must be in the same gym); super admin all; no delete (archive).
- `attendance` (#78, `db/2026-11-03-attendance.md`): owner / partner / coach read and mark their gym's (the batch and the student must be in the gym; a coach only PT students; `marked_by` = the person saving); a student reads their own; super admin all; no delete (untap = `present false`).
- `leads`: staff of the gym read / add / update, super admin reads all, no delete. `ai_usage`, `contact_requests`: super admin read (server writes).
- `exercise_logs` (#80, `db/2026-11-05-exercise-logs.md`): client reads / edits own; owner / partner their gym's (read, add, edit, delete); coach their gym's PT clients' (read, add, edit, no delete); super admin all. Every write checks the session belongs to `client_id`, the client is in `company_id`, and `exercise_id` is the starter list or that gym's; `logged_by` = the person saving.
- `exercises` (#74, `db/2026-11-01-exercise-library.md`): everyone signed in reads the starter list + their gym's; owner / partner / coach add and edit their gym's; starter list super admin only; no delete (archive).
- `session_metrics` (not used by the app yet): same reach as `logged_sessions` — client own sessions, staff their gym's client sessions, coaches their gym's PT client sessions (no delete), super admin all (`db/2026-10-31-session-metrics-rls.md`, run on Mumbai 31 Oct). `client_goals`: RLS on, no rules, not used — locked on purpose.
- API routes and `proxy.ts` use the server key, so RLS doesn't affect them; every route checks the caller with `getCaller()`. Blocked updates / deletes return 0 rows without an error: use `.select()` after update / delete and check rows when it matters.

**RLS rules (company isolation, 30 Oct 2026).** Follow these for every table and policy:
- **Helpers:** `get_my_role()` and `get_my_company_id()` — `stable security definer set search_path = public`, reading `profiles` where `id = auth.uid()`. Always call them as `(select public.get_my_role())` so they run once per query, not per row.
- **Scoping pattern:** every company-owned row is visible / writable only when `company_id = (select public.get_my_company_id())`, or the caller is `super_admin`. INSERT and UPDATE repeat the scope in `WITH CHECK` so nobody can write or move a row into another company. Child tables without `company_id` go through the parent: `exists (select 1 from profiles p where p.id = client_id and p.company_id = (select public.get_my_company_id()))` (`session_feedback` goes through `logged_sessions` then `profiles`). A row that points at another row (e.g. `memberships.profile_id`, `logged_sessions.weekly_plan_id`) must also check that row is in the same company / client.
- **Roles:** staff (`company_admin`, `partner`) = full access to their company. `coach` = their company's PT clients, plans and sessions only; never `memberships` (amounts), `leads` or company settings; staff names come from `rpc('gym_staff')` (id, name, role, archived only), never from owner / partner profile rows (`lib/gym-staff.ts`). `client` = own profile, plans, sessions, star ratings. Profiles are created only by the server (`create-user`).
- **Every new table needs RLS on and all four policies (select, insert, update, delete) in the same transaction**, named `iso <table> <action>`, **plus the restrictive `iso <table> active` rule** (`as restrictive for all to authenticated using / with check ((select public.is_active_login()))`; re-running step 3 of `db/2026-11-17-archived-logins-rls.md` adds it to any table missing one), plus an explicit `GRANT` to `authenticated` (never to `anon`; logged-out users get only the five branding columns of `companies`). A missing policy shows up as a save that silently does nothing.
- Test with the cross-company script (kept outside the public repo); it creates two throwaway gyms, checks every role, and rolls everything back.

**Auth is client-side only.** The proxy (`proxy.ts`) runs SSR auth and role checks but pages also do their own `useEffect → getUser() → redirect`. Not a security hole (the proxy handles it) but the redundant client-side checks could be cleaned up.

**No server components.** Every page is `'use client'`. All Supabase queries run in the browser. Fine for now; reconsider when SEO or initial load performance matters.

**Phone login convention (login identifier rule, #75).** Phone logins are Supabase Auth emails built **only** by `loginEmailFor(country, localDigits)` in `lib/phone.ts` — never inline:
- India (+91) → `9876543210@getcoachboard.in` (unchanged, no migration of existing users)
- every other country → full digits with the country code: `971501234567@getcoachboard.in` (UAE), `15551234567@getcoachboard.in` (US / Canada)
- Digits: IN 10, AE 9, US 10, CA 10. `isPhoneLogin(email)` tells phone logins from real emails.
- **Clients:** `loginMethod(country)` (lib/locale.ts) is `'phone'` only for India; clients from anywhere else log in with email. A client's country = the gym's, or their own in a multi-country gym.
- **Clients without a login (2 Nov):** a login is optional. With no email (and, for India, no valid 10-digit phone) the member is added without one: the coach enters everything and shares progress. `create-user` (`no_login: true`) gives them a placeholder Auth user `client-<uuid>@nologin.getcoachboard.in` with a random password nobody knows (`NO_LOGIN_DOMAIN`, `isNoLogin`, `shownEmail` in lib/phone.ts); screens show "No login", never the placeholder, and hide Reset Password. Not a phone login, so `update-client` never moves it. Owner / partners give them a login later from the client page → ⋯ → **Create login** (username + password, `/api/create-login`: changes that same Auth user's email / password and `profiles.email`; only for `isNoLogin` clients, real logins use Reset password).
- **Client usernames (9 Nov):** every **new** client login, in every country, is a username + password; the phone is contact / WhatsApp only (new clients never get a phone login). Outside India an email login is still offered when no username is given; in India the Add form has no email field. Existing phone and email logins are unchanged and keep working. A username is stored as `<username>@user.getcoachboard.in` (`USERNAME_DOMAIN`, `usernameEmail`, `usernameOf`, `isUsernameLogin`); **unique across all gyms**, guaranteed by Supabase Auth's unique email (`create-user` / `create-login` also check first and return 409 + free suggestions, `lib/username-server.ts`). Rules in `usernameProblem` (3–20 chars, a–z 0–9 . - _, starts / ends with a letter or number, at least one letter, no @, reserved words). The login page tells the three apart with `loginInputKind` (@ = email, a letter = username, else phone). Not a phone login (`update-client` never moves it), not shown as an email (`shownEmail` = ''); screens show "Username anand.k". Username box with live check and suggestions: `app/username-field.tsx` → `/api/check-username` (staff). Check: `scripts/check-username.ts`.
- **Staff** (`staffLogin` in lib/phone.ts): India phone (password = number). Other countries: email + password, or with no email the phone + country code (password = number). Existing US staff keep their email logins.
- **Server checks (`lib/login-rules.ts`, check: `scripts/check-login-rules.ts`):** `create-user` re-checks every login whatever the form sent: password ≥ 6 on every path that sets one (staff too); a client **email** login only with no username and the client's country (else the gym's) not India, trimmed + lowercased, valid format, never `getcoachboard.in` or any subdomain (`isOwnDomain`; those addresses are built only by the server); the username path runs `usernameProblem` first, then the uniqueness check. Staff logins (incl. phone logins on `getcoachboard.in` from `staffLogin`) are not domain-checked. `create-login` uses the same password rule; it only ever builds `usernameEmail`. Supabase Auth / profile errors are logged and answered with plain 400 messages (`authErrorMessage`), never the raw text. Regression: `e2e-regression/login-guard.spec.ts` (R25–R28).
- **Archived logins in the database (`db/2026-11-17-archived-logins-rls.md`):** besides the app lock-out, an archived client / coach gets nothing from Supabase even with a token taken straight from Auth (Auth still accepts the password): `get_my_role()` / `get_my_company_id()` return null for them, and every RLS table has a restrictive `iso <table> active` rule (`is_active_login()`). Only exception: they may read their own `profiles` row (the login page's message). Restore gives it all back on the next request. Regression R29.

This is load-bearing — `update-client` (Indian numbers only) and `update-coach` sync the auth email when the phone changes. `scripts/check-phone.ts` fails if a page builds `@getcoachboard.in` inline.

**Admin client instantiated ad-hoc.** `SUPABASE_SECRET_KEY` is used inline in each API route. No shared helper. Follow the same pattern when adding new privileged routes.

**`branch_id` not yet added.** Partner logins are built but branch-level filtering is not. `branch_id uuid nullable` needs to be added to `profiles` in Supabase before that ships.

---

## Smoke tests

Playwright smoke tests (`e2e/smoke.spec.ts`, shared fixture `e2e/fixtures.ts`, config `playwright.config.ts`, ROADMAP #81) open the live app on a phone-sized Chromium (Pixel 7) and check that each role's home and key pages load: home page, login, wrong password, logged-out guard, branded login, unknown gym, owner / partner / coach / solo coach / dojo owner / sensei, wrong gym's address, super admin (local only). GitHub Action `.github/workflows/smoke.yml` runs them after every successful Production deploy (Vercel `deployment_status`), daily at 07:30 IST, and by hand (Actions → Smoke tests → Run workflow). The HTML report is uploaded as an artifact (14 days), with screenshot, video and trace for failures.

- **QA companies (prod and dev, same phones):** QA Gym (`qagym`), the QA solo coach (`qasolo`) and the QA dojo (`qadojo`), marked as test accounts (TEST badge). Their seeded records (QA Active, QA Expired, QA PT, QA Lead, QA Solo Client, QA Student, QA Daily) are what the tests look for: **never edit, archive or delete them**, and never use the QA companies for demos. Dev setting: QA Solo's client limit is **2** (regression test R13 relies on it).
- **Logins:** `QA_LOGINS` = JSON `{"gymOwner":{"id":"<phone or email>","password":"…"}, "gymPartner":…, "gymCoach":…, "soloOwner":…, "dojoOwner":…, "dojoSensei":…}` (the id may also be called `phone` / `email` / `identifier` / `login` / `username`, or give a pair `["<id>","<password>"]`). GitHub secret `QA_LOGINS` for the Action; locally in `.env.e2e` (ignored by git, like every `.env*`) with `E2E_BASE_URL`. `SUPERADMIN_ID` / `SUPERADMIN_PASSWORD` go only in your local `.env.e2e` (test S16), **never in the workflow**.
- **Write guard:** the fixture lets through only GET / HEAD / OPTIONS, POST to `/rest/v1/rpc/*` (read-only RPCs) and `/auth/v1/*` (login); every other request to `/rest/v1`, `/api` or `/storage/v1` is aborted and the test fails listing method + URL. Smoke tests must never write to Mumbai; a page that writes just by being opened fails here. The fixture also fails on any console error / uncaught exception (known noise goes in `CONSOLE_ALLOW_LIST`, empty), any 5xx, and 401 / 403 from `rest/v1` (RLS / auth break).
- **Run locally:** `npm run dev`, then `E2E_BASE_URL=http://localhost:3000` (gym addresses become `qagym.localhost:3000`, `lib/tenant.ts`) and `npm run test:smoke`; `npm run test:smoke:report` opens the report. Against production: `E2E_BASE_URL=https://www.getcoachboard.com`. First time: `npx playwright install chromium`.
- **Rule for new work:** every new page puts a `data-testid="page-…"` on an element that renders only after its data has loaded (not the skeleton), and a new feature that is visible on load adds a smoke check. Only S3 and S15 are failed logins; keep it that way (Supabase login rate limit). Tests use `data-testid`s, and text only for seeded QA names.

## Regression tests

Playwright regression suite (`e2e-regression/`, config `playwright.regression.config.ts`, `npm run test:regression`, report `npm run test:regression:report` → `playwright-report-regression/`). Unlike the smoke tests it **writes**, so it runs **only against dev**: the dev link, a Vercel Preview build of a branch off `dev`, or localhost, with the dev Supabase project `nnxrmaiinbmxfwzefbwx`.

- **Guards (`e2e-regression/target.ts`, `fixtures.ts`):** the config refuses to start unless `E2E_BASE_URL` is one of those and `E2E_SUPABASE_URL` contains the dev ref; global setup logs in and stops if the app talked to any other Supabase project; in every test a request to another Supabase project, any `DELETE`, and `/api/delete-user` / `/api/delete-company` are aborted and fail the test (Rule #1). `/api/generate-plan` is mocked (fixed 7-day plan); `generate-diet` / `ai-insights` are blocked: no real Anthropic calls.
- **Data:** QA companies only (QA Gym, QA Solo, QA Dojo). Seeded records (QA Active, QA Expired, QA PT, QA Lead, QA Solo Client, QA Student, QA Daily) are only read, never edited or archived; isolation checks write a record's own current value back, so nothing changes even if a rule were broken. Tests create their own `E2E <timestamp> …` members / leads / batches and archive them (leads: lost) at the end; global teardown archives any `E2E …` leftovers. Nothing is deleted.
- **Logins:** global setup logs each QA role in once (`/login?company=<slug>`, no gym subdomains on vercel.app) and saves the session in `e2e-regression/.auth/` (ignored by git). Same `QA_LOGINS` JSON as the smoke tests, with the dev passwords.
- **Run in GitHub:** `.github/workflows/regression.yml` runs after every successful Vercel **Preview** deploy (dev and branches off it) and by hand; secret `QA_LOGINS_DEV` (required; the dev passwords differ from prod, so no fallback to `QA_LOGINS`) and, only if preview protection is on, `VERCEL_AUTOMATION_BYPASS_SECRET`. One run at a time. **Locally:** `.env.regression` with `E2E_BASE_URL=http://localhost:3000` (with `.env.local` on dev), `E2E_SUPABASE_URL=https://nnxrmaiinbmxfwzefbwx.supabase.co`, `QA_LOGINS=…`.
- Tests run one at a time on a Pixel 7 profile in `Asia/Kolkata`. Tests that need a fake "today" are listed as `test.fixme` in `todo.spec.ts`.

## Conventions

**Routing by role:** `proxy.ts` sends `/dashboard` straight to the role's home (`HOME[role]`, after the archived / other-gym checks; 4 Dec, one page load less on every app open); `/dashboard/page.tsx` still reads the role and redirects as the fallback. `partner` → `/company`, `coach` → `/coach`. `proxy.ts` enforces which roles may open each section (`/admin` super_admin; `/coach` coach; `/company/client` company_admin + partner + coach, listed before `/company` because the first match wins; `/company/attendance` and `/company/grading` company_admin + partner + coach (also before `/company`; grading is read-only for coaches by RLS); `/company` incl. `/company/leads`, `/company/billing`, `/company/exercises`, `/company/batches`, `/company/activities`, `/company/holidays` and `/company/absentees` company_admin + partner; `/client` client) and sends anyone else to their own home. A turned-off coach is sent to `/login?off=coach`, a turned-off manager to `/login?off=partner`. A manager (partner) also needs the page's switch for `/company/leads` (leads), `/company/billing` (money), `/company/exercises` and `/company/activities` (training) (`PAGE_PERMISSIONS`), else home. Keep that table in `proxy.ts` up to date when adding sections.

**Gym subdomains:** `<slug>.getcoachboard.com` runs the whole app for that company (Vercel wildcard domain `*.getcoachboard.com`). `proxy.ts` runs on every page (not `/api` or static files): only `PROTECTED` pages need a login; on a subdomain it also sends an unknown gym to the main site, `/` to `/dashboard`, and a login from another gym (not super admin) to `/login?off=gym`. The login page reads the gym from the address (`lib/tenant.ts`), else `?company=<slug>`, else the gym of the last login on that device (`localStorage` key `coachboard-gym`, saved after a successful non-super-admin login, kept after logout, so apps installed from getcoachboard.com stay branded), and refuses another gym's login on a gym's address. On phones the gym's banner, logo (or first letter), name and tagline sit across the top. Logins are per address (cookies aren't shared between the subdomain and getcoachboard.com). Keep redirects relative (same address); a redirect to another host needs an explicit `Location` header. Local dev: `syedfitness.localhost:3000`. Next.js 16 uses `proxy.ts` (the old `middleware.ts` name is deprecated).

**Dev / prod setup (10–11 Nov 2026):** two Supabase projects, both in Mumbai:

| Project | Ref | Use | SQL Editor |
|---|---|---|---|
| coachboard-mumbai | `nptxjfvkqjuekgkspemu` | **Prod**, the live app (`main`, getcoachboard.com) | `https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new` |
| coachboard-dev | `nnxrmaiinbmxfwzefbwx` | **Dev** (`dev` branch, Vercel Preview + Development, local `.env.local`) | `https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new` |

The old Tokyo project `rzndxzhmgxkxihnwqnoy` was deleted on 10 Nov; never refer to it in new files. Vercel: Production env vars = Mumbai, Preview + Development = dev. Dev link (always the latest `dev` build): **https://getcoachboard-git-dev-craraos-projects.vercel.app** (gym logins `/login/qagym`, `/login/qasolo`, `/login/qadojo`). Dev has the same QA companies (QA Gym, QA Solo, QA Dojo, same phones as prod QA), created through the UI; no real gym data is ever copied to dev.
- **Git workflow:** branch off `dev` → merge into `dev` → test on the dev link (phone) → merge `dev` into `main` = prod. **Claude works off `dev`**: new branches start from `origin/dev` and PRs target `dev`. **Never push to, merge into or open a PR against `main` unless Anand says so in the conversation.** Never suggest "Promote to Production" on a `dev` / branch build in Vercel.
- **Database changes:** dev's schema is a copy of prod's public schema (rebuild steps in Anand's notes, backups kept outside the repo). Keep them in step: every SQL change is run on **dev first**, tested on the dev link, **then on Mumbai** when it ships to `main`. Storage buckets, the starter exercise list (`supabase/seed_exercises.sql`) and Auth settings live outside the public schema and are set up by hand in each project.
- `psql` is blocked for Claude Code: Anand runs SQL by hand in the SQL Editor (or psql on his machine).

**SQL files (`db/*.md`, migrations) — which Supabase project:** every new SQL file starts with two lines, in this order: "1. Run in: **Dev** — project `nnxrmaiinbmxfwzefbwx`" with the dev SQL Editor link, then "2. After testing on the dev link, run in: **Mumbai (prod)** — project `nptxjfvkqjuekgkspemu`" with the Mumbai link, and asks to check the project ref in the address bar before running. Say at the end of the file which project(s) it has been run in (and when). On 31 Oct SQL was run in the wrong project by mistake and uploads kept failing: when a rule "looks right" but the app disagrees, first check which project it was run in. Older files that only name Mumbai were run on Mumbai only; dev already has their result (it was copied from Mumbai on 10 Nov).

**Styling:** Tailwind CSS 4 utility classes inline. No separate CSS files. No CSS modules.

**AI calls:** Claude Haiku via `@anthropic-ai/sdk`. Plans use `max_tokens: 300` (heading-only format). Insights use `max_tokens: 200`. Business type always passed as context.

**Component structure:** Pages are monolithic `'use client'` files. No shared component library. Build inline per page. Exceptions, shared because several pages need the same control: `app/country-code-picker.tsx` (first shared component, #75), `app/username-field.tsx`, `app/belt-chip.tsx`, `app/page-nav.tsx`, plus the plan builder pieces (`app/plan-editor.tsx`, `app/exercise-picker.tsx`, `app/plan-copy-sheet.tsx`, `app/plan-days.tsx`, `app/session-form.tsx`).

**WhatsApp greeting (12 Nov):** every message opens with `greet(name, rest, country)` (`lib/locale.ts`): India = "Namaste Priya 🙏" on its own line, then the message (capitalised); other countries keep "Hi Priya, …". Used by progress shares, the session message, attendance, membership reminders and leads; the dojo fee reminder already opened with Namaste.

**Country & dates:** Never hard-code `'en-IN'`, `'en'`, `toLocaleDateString()` or `new Date('YYYY-MM-DD')` for display. Use `lib/locale.ts` (`formatDate(value, country, style)`, `loginMethod`, `dialCode`, `phonePlaceholder`) with the company's `country`. Date-only DB values must go through `parseDate`/`formatDate` so they don't shift a day in US timezones. Money uses `lib/currency.ts`.

**Multi-country & currencies (#75, `db/2026-11-01-multi-country.md`):** every amount is shown in its own row's currency (`memberships.currency`, falling back to the gym's `currency` for rows read before the SQL). Totals are added up per currency with `groupByCurrency` and shown as "₹48,000 · AED 3,200" only when more than one currency has amounts; a single-currency gym sees exactly the old figures (incl. % vs last month and trend bars). Never add amounts of different currencies together. Multi-country off ⇒ no new fields anywhere. Pickers offer only `allowed_currencies`; a currency removed later stays on saved rows and still displays. Renew carries the latest membership's currency forward (changeable in multi-country gyms); Correct never sends a currency. New columns are only sent once they exist (`'allowed_currencies' in company`), and memberships are read with `select('*')` so the app works before and after the SQL. Phones: read stored phones with `splitE164` / `displayPhone` / `waDigits` (both `+91…` and old 10-digit values work); WhatsApp links are India / US numbers only.

**Company type (#60, `db/2026-10-30-company-type.md`):** `companies.company_type` is `gym` (default) or `coach` (an individual coach: one person). Always gate with `isGym(company)` / `isCoachCompany(company)` from `lib/company-type.ts`, never string comparisons; missing values count as `gym`. A `coach` company hides the Coaches section, Coach assignments / Coach activity cards, the primary-coach picker (Add member + client Profile tab), coach names on client cards, "by Coach X" / "covering" labels and the super admin's partner limit / Add partner. Leads, members, memberships, payments, plans, sessions and progress PDF stay. The server enforces it too: `create-user` refuses `coach` / `partner` logins, `set-coach-active` refuses turning a coach back on, and `update-client` refuses setting a primary coach. Switching a gym to `coach` deletes nothing: existing coach / partner logins stay (coaches can be turned off; partners removed by super admin). Separate from `business_type` and from #42 (in-gym vs online mode). Pages read the company with `companies(*)` so the column is picked up without breaking before its SQL ran.

**Business type & dojo wording (#53, Dojo Build 1):** `companies.business_type` is set by super admin (Create / Edit company). A dojo is Company type `gym` + Business type `martial_arts`; every other business type keeps today's wording exactly. Visible words for clients go through `memberWord(businessType)` in `lib/labels.ts` (Student / Students for martial arts, else Member / Members): **never hard-code "Member" in new UI**, and never rename columns, routes, types or variables for it. Gate dojo behaviour with `isDojo()`, not string comparisons. **Dojo Build 1.1:** coach logins are called Sensei / Senseis (`staffWord()`; the role, `/coach` route and variables keep their names), and every dojo student is a PT client (`create-user` saves `client_type = 'pt'` for martial arts; no PT checkbox, badge or "PT" counts for dojos; `ptWord()` = "students"), so senseis see every student and progress can be shared with parents. Dojos also hide the Exercise list link, the diet plan (Add form, Profile tab, AI diet chart) and the fitness fields: the dojo Profile tab is Age, Gender, Medical Conditions / Injuries, Parent / guardian and the primary sensei (hidden fields keep their saved values). Super admin: leave a dojo's PT limit empty (or = client limit). **Dojo Build 1.2 (no Plans):** dojos have no Plans tab (Profile · Sessions · Progress; saved plans are kept, attendance with batches replaces plans later). Staff log a session without a plan from the Sessions tab or the "Log today's session" bar (`handleCoachLogDay(null, …)`, `weekly_plan_id` empty); plan links (`?tab=plans`) open Sessions, `?tab=sessions&log=today` opens the form. The sensei home is a "Came today / Not yet" list (rows open Log session, no plan text or "no plans" note); the owner Training card hides plan progress, missed days and "No plan this week". `lib/coach-today.ts` labels take the staff word and the coach logins' ids (`todayRows` / `beforeYouStart` / `loggedByLabel`). **Who logged a session (all gyms):** only coach / sensei logins read "by Coach Ravi" / "by Sensei Ravi"; a session logged by the owner or a partner shows their first name ("by Anand"). The Add Student form takes Age, Gender and Medical conditions for dojos (one screen; `create-user` accepts `age`, `gender`, `medical_conditions` for clients).

**Branches & batches (#77, Dojo Build 2, `db/2026-11-03-branches-batches.md`):** martial arts only for now (the tables work for any gym; gym multi-branch #20 can switch them on). **Branches are added / renamed / archived by super admin only** (pricing is per branch; Super Admin → Companies → Edit → Branches, `app/branches-editor.tsx`; rule `db/2026-11-03-branches-super-admin.md`). Owner / partners see the branches and add / edit / archive the **batches** inside them on `/company/batches`. Archive, never delete. A student has a branch and a home batch (`profiles.branch_id` / `batch_id`), picked on Add Student or the Profile tab; picking a batch sets its branch; they can attend any batch (attendance: #78). `create-user` / `update-client` check both with `lib/placement-server.ts` (same gym, batch at the branch, not newly picking an archived one). Dashboard: branch chips (the list and its tab counts follow), home batch under each name; sensei home shows it too. Everything stays hidden until the tables exist (the pages ask for `branches` / `batches` once; an error = not yet). Labels come from `lib/batches.ts` (`batchWhen`, `homeBatchLine`, `daysLabel`, `timeRange`).

**Attendance (#78, Dojo Build 3, `db/2026-11-03-attendance.md`):** for dojos, attendance replaces Log session once the table exists (pages ask for `attendance` once; an error = not yet, then Build 1.2 behaviour). Roll call `/company/attendance/<batch id>[?date=]` (proxy: owner, partner, coach): tap who came, tap again to undo (`present false`), not tapped = absent, "+ Drop-in" for students of other batches (`is_drop_in`), past days correctable, no future days; saves with `upsert(onConflict: 'batch_id,profile_id,class_date')`. Monthly view `/company/attendance`. Counts come from `lib/attendance.ts`: `monthStats` = days attended (any batch, one per day) vs the home batch's scheduled classes so far, counted **from the day the student joined** (`profiles.created_at`); `buildAttendanceMessage` is the parent's WhatsApp (same `pickRecipient` rule). Student page: Sessions tab is "Attendance", Progress shows classes this / last month, Share = attendance month (no PDF). Sensei home: Today's batches across branches + came today from attendance. Owner dashboard: Attendance card replaces the session-based Training and Sensei activity cards. Old logged sessions stay and still show. **Same student in two batches on one day is allowed** (exams, extra classes; no unique rule on `(profile_id, class_date)`): the roll call reads the whole day's rows and warns "Already came today · <batch> · by <who>" and asks before a second mark (`cameElsewhere`, `elsewhereText`). `/company/attendance/today` (static route, before `[batchId]`) is the day as a table grouped by batch (`dayBoard`; `came` counts each student once).

**Class activities + 7-day lock (19 Nov, `db/2026-11-19-dojo-activities-absences.md`, run on dev 19 Nov and on Mumbai 21 Nov, DSSKA's 13 activities seeded):** dojos only. Owner / partners keep the activity list on `/company/activities` (add, edit, Pre-tick on / off, order ▲▼, archive / restore; never deleted). The roll call shows it as a checklist above the students: a new class starts with the `is_default` ones ticked (not saved yet); the first student marked or the first activity tapped saves the class (`batch_classes`, `logged_at` / `logged_by` = me) with its ticks (`batch_class_activities`, upsert on `(class_id, activity_id)`, untick = `removed_at`); after that each tap saves. `batch_classes` is saved with read → update / insert, **never upsert**: its BEFORE INSERT lock trigger fires before the conflict check, so an upsert on an unlocked old day is refused. A day more than 7 days back (`olderThanLock`) is read-only unless `batch_classes.unlocked_at` is set; the owner (`company_admin`) alone gets Unlock / Lock again (Unlock with no class row inserts one with `unlocked_at`, `logged_at` empty). The triggers enforce it; their message is shown as is (`saveErrorText`). Pages probe `dojo_activities` / `batch_classes` once; an error = hidden, the roll call as before. Regression: `e2e-regression/activities.spec.ts` (R31–R34). **All of today (21 Nov):** marking a student there also saves the class with its pre-ticked activities (`saveClassLogged` in `lib/class-save.ts`, same read → update / insert rule), so the warm-ups are recorded even when nobody opens the roll call; each batch shows a read-only line ("Pre-ticked (saved with the first mark): …" / "Activities: …", `today-activities`) with **Edit activities →** to that batch's roll call for the day. The full checklist stays on the roll call only. Regression R43 (`e2e-regression/activities-today.spec.ts`).

**Leave + availability (19 Nov, same SQL file):** roll call → a home student not marked present has **On leave** (owner, partner, sensei; open days only) → sheet "Until when?" (default the roll call's day, from = that day) + note → `student_leaves` insert; while on leave the row is greyed "On leave until 24 Nov" (`leaveText`), can't be marked present, and has **Cancel leave** (`cancelled_at` / `cancelled_by`, never deleted). Availability = `profiles.available_days` (same "Mon,Wed,Fri" text as gyms): Profile tab → Edit (dojos) shows "Days they attend" with only the home batch's days (`availability-picker`); all ticked / none = saved empty = every batch day (`availabilityValue`); "Attends: Mon, Fri" (`attendsLabel`) on the profile and roll call when it narrows the batch. `expectedDays` (batch days ∩ availability; no overlap = batch days) is what the absentee list will use. The roll call probes `student_leaves` once; an error = no leave buttons. Regression: `e2e-regression/leave.spec.ts` (R35–R36).

**Holidays (19 Nov, same SQL file):** `/company/holidays` (owner / partner; dojo home ⋯ → Holidays): month calendar, branch chips with 2+ branches (All branches = `branch_id` null), tap a date → sheet listing that day's holidays for the scope (Remove = `removed_at` / `removed_by`) and, when the scope has none yet (`canAdd`, one per branch-or-all per day), a name box → insert. `holidayFor(list, branchId, date)` = the branch's own holiday, else an all-branches one. A holiday closes the day: roll call shows "🏖 No classes — <name>" (`holiday-banner`) and nothing saves (`blocked` = locked or holiday: no ticks, leave, activities or drop-ins); All of today marks the batch "🏖 Holiday" with ticks off; the sensei home shows "No classes — <name>" instead of Take attendance; the dojo home Today card shows a "Holiday" pill (`batchState(…, holidayName)` → kind `holiday`, left out of `todaySummary`'s total), never "Not taken". Each page reads the day's holidays once; an error = none. Regression: `e2e-regression/holidays.spec.ts` (R37, uses yesterday so other tests are untouched).

**Today's absentees + absence WhatsApp (19 Nov, same SQL file):** dojo home Today card → **Today's absentees** (`absentees-link`) → `/company/absentees` (owner / partner; proxy entry). Built on open, today only. `absenteesFor`: a student is absent when today is in `expectedDays` (home batch ∩ availability), no holiday for their branch or all branches, not on leave, no `present` attendance in any batch today, **and** their home batch is logged today (a present row there or `batch_classes.logged_at` today); unlogged batches are listed separately ("Roll call not taken yet", with a link to the roll call). Grouped by home batch (start time), branch chips with 2+ branches. **Send** = `wa.me` to `pickRecipient` (parent if valid, else student) with `absenceMessage` = `greet(first name, filled template)`; the row is ticked for this visit only (nothing saved). No number → "Add phone" (student page). **Send to all (N)** opens the first chat and shows a bottom bar "Next: <name>" with "3 of 12", Send and Skip, ending "Done: 11 opened, 1 skipped" (`startRun` / `advance` / `runSummary`). **Template:** one per gym (`message_templates`, kind `absence`, owner / partner only), edited at the bottom of the page with placeholder buttons ({child_name}, {date} = "19 Nov", {batch_time} = home batch start "5 pm", {dojo_name}), a live preview and a warning for unknown `{…}`; saved with upsert on `(company_id, kind)`, `updated_by` = me; no row = `DEFAULT_ABSENCE_BODY`; "Use the standard message" (no delete). The greeting is never part of the template. Any of the new tables missing = "not set up yet". Regression: `e2e-regression/absentees.spec.ts` (R38–R40).

**Class reports (19 Nov, same SQL file):** `/company/attendance/reports` (static route before `[batchId]`; proxy `/company/attendance` = owner, partner, sensei; read-only; dojo home Today card "Reports →" and ⋯ → Class reports, sensei home "Reports →"). Tabs: **By day** (day ‹ ›: each batch meeting that day plus extra classes: "N came" / "Not logged" / holiday, the ticked activities; tap = that day's roll call), **By student** (pick a student, month ‹ ›: calendar coloured came / absent / on leave / holiday / not logged, came / absent / leave counts, times each activity was done, the days came with their activities), **By activity** (month: classes per activity, per batch, last done), **Grading** (belt grading on: the existing `eligibility` rule as of today, next belt, classes and activity counts since the belt date, else the join date, max a year back; information only). Rules: a student did an activity when present in a class (any batch) whose class row ticked it (not removed), once per day; present marks without a class row = classes with no activities; absent = the same rules as the absentee list (`check-class-reports` asserts they agree). Data per month: present attendance paged, `batch_classes` + `batch_class_activities` (`.in(class_id)` in chunks of 100), holidays, leave; the Grading range is read once when the tab opens. Any table missing = "not set up yet". Regression: `e2e-regression/class-reports.spec.ts` (R41). **Month by month (21 Nov, no SQL):** one student's last `HISTORY_MONTHS` (6) months, back to the month they joined, newest first (`historyMonths` / `monthSummaries` in `lib/class-reports.ts`, same day rules as the calendar): "9 of 11 classes" (of = came + absent; holidays, leave, off days and not-logged days left out), absences, leave days, activities done (top 3, "+N more"). Shared card `app/student-months.tsx` reads its own data (`loadStudentHistory` in `lib/class-history.ts`: the student's present marks in any batch + their home batch's present marks (roll call taken?) + those batches' class rows and activities + holidays + their leave), so pass it stable `student` / `homeBatch` objects (the student page memoizes `historyStudent`). Shown on the student page's Progress tab (dojos in attendanceMode; a month opens `/company/attendance/reports?student=<id>&month=YYYY-MM-01`, read once on load) and in Class reports → By student (**Calendar | Months**). Regression R44 (`e2e-regression/student-months.spec.ts`).

**Parent / guardian (#53, `db/2026-11-03-guardian.md`):** any client can have a parent (`guardian_name / guardian_phone / guardian_relation`); the Add Member "Child — add parent details" box starts ticked only for martial arts. Fields show and are sent only once the columns exist (dashboard: one `select('guardian_phone').limit(1)` probe; client page: `'guardian_phone' in client`). Who a WhatsApp message goes to is one rule, `pickRecipient` in `lib/guardian.ts` (parent when their phone is valid, else the client), used by progress shares and membership reminders (`reminderRecipient` + `reminderText`; no parent = the old wording and number). `create-user` and `update-client` validate the parent phone on the server. The parent's phone is contact only, never a login. **Fee reminder (dojos):** on the owner / partner dashboard a dojo student's row shows a green "Send reminder" instead of Remind when the fee (latest membership end date) is due today or within 7 days, an amount is saved and the parent phone is a WhatsApp number: a wa.me link to the parent with the Namaste message (`feeReminder` in `lib/guardian.ts`). Overdue, 8+ days or no parent phone → the row's usual button. With `companies.upi_id` set (super admin, Companies → Edit → UPI ID; `db/2026-11-07-upi-id.md`, checked by `upiProblem`) the message adds the two UPI lines; empty = no UPI lines.

**Weight / reps per exercise (#80, `db/2026-11-05-exercise-logs.md`):** v1 is the coach path only (client page → Plans → this week's day). A ticked exercise shows sets × reps @ kg, pre-filled by `prefill(e, lastLogFor(...))`; changed numbers are kept on the device under `coach-weights:<planId>:<Day>` like the ticks. `handleCoachLogDay` saves the session first, then the rows from `rowsToSave` (timed / distance and empty exercises left out; `exercise_id` via `resolveExerciseId`, so it is always the starter list or the gym's); if that insert fails the session stays and `weightsRetry` retries the weights only. The page asks for `exercise_logs` once with the sessions; an error = table missing, weight rows hidden. Progress tab chart: Weeks (Monday weeks, `weekOf`) / Months toggle via `progressBy`. Progress PDF: `strengthReport(logs, library, upTo)` (logs up to the report week's Sunday) drawn after the weekly charts; the day-by-day plan only when "Include the week's plan" is on (localStorage `pdf-include-plan`, default on); **no calories in the PDF** (`showCalories` off, `withoutCalories` on the printed message; WhatsApp keeps them). kg only in the UI; never add kg and lb. Delete cascade order for a client is unchanged (logs go with the session).

**Weight and reps per set + one name per exercise (17 Nov, FitLoft; findings `docs/sets-exercises-findings.md`):** still one `exercise_logs` row per ticked exercise; **`set_details` holds the sets as `[{kg, reps}]`** and `sets` / `reps` / `weight` keep a summary (count, heaviest set). Old rows are never rewritten: **every reader goes through `setsOf()`** (`lib/exercise-logs.ts`; also reads `{weight, reps}`), with `heaviestSet`, `setsVolume`, `setsText` ("5 kg × 3 · 7 kg × 4"; equal sets keep "3×10 @ 12 kg"). Plan day: "Last: …" + one row per set (`Set n [−][kg][+] × [reps] ✕`, `+ Set` copies the row above, min 1, max 20; `NumBox`; − / + = `stepWeight`, 2.5 kg from 10 kg, 1 kg below; a change to set 1 flows down to the sets below that still had set 1's old value, `flowDown`; tapping a box selects its number; 4 Dec). Rows still equal to last time's and not opened show as one line "3×10 @ 40 kg · same as last" with **✎ Change** (`sameAsLast`, `edit-sets-<name>`); first-time exercises and changed ones show the rows, rows start from the plan's sets (3 if none), pre-filled set by set from the last log (its last set repeated) else the plan; a row without reps isn't saved, kg optional. Phone drafts are `LogDraft = { sets: SetEntry[] }` (old `{sets, reps, weight}` drafts converted by `asLogDraft` / `asDayDrafts`). Reports (`progressBy` → chart, PDF, monthly WhatsApp): point = heaviest set of the week / month with its reps ("40 kg × 6"), volume = Σ kg × reps; grouped by `exercise_id`, else `findExercise(…, { close: false })`, else `nameKey`; the library's clean name. **Names:** `exercises.name_key` (`db/2026-11-17-exercises-name-key.md`, run on dev and Mumbai 17 Nov) = `nameKey()` in `lib/exercises.ts`, unique per gym (`nulls not distinct`); `findExercise` = same key → alias → same words reordered → close spelling (2 typos from 6 letters, 1 from 4); a `close` match is only ever offered ("Did you mean …?" in `app/exercise-picker.tsx`, top 8 while searching, "+ Add '<typed>'" last), never used silently. Plan builder names are tap-to-pick (`single` picker); AI plans get `exercise_id` on Assign (`linkPlanExercises`, not for close spellings); AI names / `textToPlan` stay as typed. Old typed names are joined by aliases, not by editing sessions: `db/2026-11-17-exercise-cleanup.md` + `scripts/exercise-cleanup.ts`. Unplanned exercises while logging = ROADMAP #106. Regression: `e2e-regression/exercise-sets.spec.ts` (R30). **Per-set targets in the plan (17 Nov, no SQL):** a plan exercise may carry `set_targets: [{kg, reps}]` (plan builder → "Different weight per set" / "Same for every set"; `withSetTargets` rewrites `sets` / `reps` / `weight` as text, e.g. "3", "10/8/6", "20/25/30 kg", for older readers; `withoutSetTargets` keeps the first set; kept by `normalizePlan`, shown by `exerciseDetail` as "20 kg × 10 · 25 kg × 8"). When present, the logging rows start from them (`prefill`) only until the client has a log of that exercise; after that the last log wins and the targets show as a hint over the rows ("Target 20 kg × 10 · 25 kg × 8", `targetHint`; 4 Dec). **All done as planned (4 Dec):** on the coach's plan day a green "✓ All done as planned" (`all-done`, `tickAllCoach`) ticks every exercise not yet ticked or saved, with its pre-filled sets; the coach unticks what was skipped and taps Save. `app/num-box.tsx` is the shared kg / reps box. Plan builder day chips read "3 ex" ("—" for an empty workout day).

**Save session bar (17 Nov, FitLoft feedback, no SQL):** on the client page (owner / partner / coach) the open logging form (plan day `planId:Day`, text plan `planId:`, dojo `dojo-log`; `markKey`) pins a bottom bar with a live summary ("4 exercises · 11 sets entered" / "Nothing entered yet") and **Save session**; it replaces the "Log today's session" bar. Ticking an exercise opens the day's form. The bar and the form's own button both call `handleCoachLogDay` (one save at a time via `savingMarkRef`, returns true when saved); toast "✓ Session saved · N exercises", errors in a toast with the form kept filled. Dirty (`markDirty` = a tick, weight / reps or note) → Back arrow, PageNav (`onNavigate`), phone Back (an extra same-address history entry), Cancel, another day or tab ask "You have unsaved sets. Save now?" (Save / Discard / Keep editing), plus `beforeunload`. Draft: `cb-draft-<clientId>-<YYYY-MM-DD>` in localStorage (debounced 500 ms), restored with a banner when that form opens again, cleared on save / discard. **Half-way saves (17 Nov):** a plan day whose session was saved earlier **today** (`todaysDaySession`) stays open: saved exercises stay ticked and locked ("Saved · 3×10 @ 40 kg"), the rest can be ticked, and Save (`markAddTo` / `addToCoachSession`) updates that same `logged_sessions` row (`duration_minutes`, `notes`, `exercises_done`) and inserts `exercise_logs` for the new exercises only; "Log another session" still makes a second one. Any save counts the day as done (green circle, badge, reports; skipping exercises is normal); a partial day reads "In progress · 3 of 8 exercises saved" (`savedProgress`) and the card "✓ Wed: 3 of 8 exercises saved for <name>". **Unsaved ticks / weights** are kept by position with a snapshot of the day's names (`coach-tick-names:<planId>:<Day>`, also `names` in the draft); when the plan changes (edited here or on another phone) they follow their exercise by name (`remapPositions` in `lib/plan-structure.ts`, check: `scripts/check-exercise-logs.ts`), and ones no longer in the day are dropped with a toast.

**Coach logging speed-ups (4 Dec, audit `docs/coach-logging-audit.md`, no SQL):** staff session forms (client page plan day, dojo Log session) show minute chips 30 · 45 · 60 · 75 · 90 (`minuteChips`; the box, labelled "Minutes (other)", stays; default still 60) and Notes behind "+ Note" (`notesCollapsed`; opens when tapped or when the draft has a note). "How did it feel" is never shown to staff (owner / partner too): it's the client's own rating. Opening a PT client with no `?tab` (owner / partner member list) lands on Plans at today's day when this week's plan has a workout today; Today's schedule rows open `?tab=plans&day=today` (other days `?tab=plans`). Plan builder: Reps get − / + when plain numbers (ranges / times still typed), Weight is a number box saved as "<n> kg" when empty or plain kg (other text stays free text), a new plan (manual or AI) starts with the latest plan's workout time, and the exercise picker doesn't focus its search on touch screens (`(pointer: coarse)`), so the keyboard doesn't cover Recently used.

**Plan not assigned yet (17 Nov, FitLoft: an AI plan was generated, reps typed into it, never assigned; no SQL):** on the client page an open AI draft or new manual plan (`planDraftKind`) shows a sticky **Assign plan to <name>** bar on the Plans tab ("Not assigned yet · 5 workout days · 24 exercises · week of 17 Nov"; same action as the panel's button via `assignPlanDraft`; the Save session bar wins if both are open). `planDirty` (any AI draft; a manual plan with an exercise or text) joins the leave warning: Back / Home / Log out / phone Back / refresh and the panel's Dismiss / Cancel ask "This plan isn't assigned yet. Assign now?" (Assign / Discard / Keep editing; `leaveAsk.kind` 'plan'); switching tabs doesn't (the draft stays open). The draft is kept under `cb-plan-draft-<clientId>` (debounced 500 ms) and comes back on the next visit with a "Restored" banner and the Plans tab, so no second AI plan is needed; cleared on assign / discard. `PlanEditor` shows a note that the plan holds targets and workouts are recorded by ticking the day after assigning. **Editing a saved plan:** `editDirty` (week, time, text or days differ from the saved copy) joins the same warning (`leaveAsk.kind` 'edit': "Your changes to this plan aren't saved. Save now?" → Save changes / Discard / Keep editing; `handleUpdatePlan` returns true when saved); Cancel and Edit on another plan ask too. No kept draft or bar for edits.

**Monthly progress report (#104, 14 Nov, no SQL):** Share progress has **Week | Month** (gyms and solo coaches; dojos in attendanceMode keep This / Last month). A month is the 1st to its last day; the current month is counted to today ("so far"), including planned days, so early in the month it doesn't read "2 of 18". Picker = `monthOptions` (newest first, back to the earlier of `profiles.created_at` and the first session, max `MONTHS_BACK` 12, labels always with the year); `defaultMonth` = last month on the 1st–5th. Counting (`countRange`): each plan's workout days are put on their dates (newer plan owns a date covered twice); done = a session with that `plan_day`, plus one per date for sessions linked without a day or with no plan link; undatable "Day 1…" plans count in the week they start; the month = the sum of its Monday weeks cut at the month's edges. PDF: `ProgressPdfInput.month` (range text, tiles, `monthlyTotals` for 6 months) replaces the week tiles and charts; strength = `strengthReport(…, upTo)`; no plan section, no calories. Everything comes from data the page already loads. Regression: `e2e-regression/report.spec.ts` (R24: an E2E PT member with a session today and one last month; picker values, "(so far)", both months' messages, the PDF file name, back to Week).

**Sessions dated before their plan (14 Nov, no SQL):** a session linked to a plan that started AFTER the session's date (history logged later while the newest plan was picked; seen on dev and prod) counts in the week it happened, like a session with no plan link: `withoutEarlyLinks(sessions, plans)` in `lib/adherence.ts`, applied before counting on the client page (done ticks, Plan this week, Last 4 weeks, share message, PDF, monthly report), the client app's plan card, the owner dashboard's Training card and the coach home. Sessions logged late against an older plan (dated after it ended) keep their plan. Saved rows are never changed. Check: `scripts/check-report-counts.ts` case 7. **Saving** goes the same way (`linkForDate`): a session dated before the picked plan's start is saved against the plan covering its date (no plan if none), keeping the day label only when its weekday matches the date; used by the coach's Done ✓ / Log (`handleCoachLogDay`, toast "Saved on …, in the plan for the week of …") and the client app's Log and Done ✓. Check: case 8.

**Generated child logins (`lib/phone.ts`):** a child added with no phone of their own gets `generatedStudentLogin()` = `student-<8 a–z / 0–9>@getcoachboard.in` and a random 16-character password (made in `create-user`), `profiles.phone` null, so siblings can share a parent's phone. `isGeneratedLogin()` spots them; they are not phone logins (`isPhoneLogin` false, so `update-client` never moves them) and count as "no login" (`isNoLogin`, `shownEmail`). Never shown anywhere; Super Admin shows "No login (child)". The phone-login rule for everyone else is unchanged.

**Today's schedule (`/company/today[?date=]`, rules in `lib/today-schedule.ts`):** read-only day view for owner / partners (proxy: `/company`), linked from the dashboard above the Training card when the Train module is on and the gym has PT clients. Gyms and individual coaches (`isCoachCompany`: titled "My day", no coach names, coach filter or "covered by"); never dojos (they use Attendance → All of today). Data: PT clients (not archived, latest membership not ended before the day; no membership = kept), plans that started in the 6 days up to the day, that day's `logged_sessions`, staff via `loadGymStaff` — 5 reads in parallel, nothing added to the dashboard's own load. **Workout time is per plan** (`weekly_plans.workout_time`, text: `18:30` from the time picker or older free text, read with `timeMinutes`), so one time for the plan's whole week. Expected = the plan covering the day (`planCovering`) has a workout day on it (or is an undatable "Day 1, Day 2…" plan); rest day / no plan = not expected. Status: a session that day = **Trained** (newest session names the logger, `loggedByLabel`; amber "covered by X" when staff other than the client's primary coach logged it); else past day = **Not logged**, future = **Expected**, today = Not logged once `GRACE_MINUTES` (60) passed after the workout time, else Expected (no readable time = Expected). Bottom sections: "Also trained" (trained on a rest day / with no plan) and "No time set" (expected with no readable time, then no plan this week). Coach filter = clients whose primary coach is that person plus anyone they logged that day; "No coach" chip for clients without one. Today / now = device time (IST for Indian gyms), like the rest of the app.

**Belt grading (Phase 1, `supabase/migrations/20261110120000_belt_grading.sql`, run on Mumbai 10 Nov; dev has the tables too, copied from Mumbai, confirmed 11 Nov. Dev has no `dsska`; on dev the **QA Dojo** (`qadojo`) has the same 8-belt list and Grading on (added 11 Nov, dev only; prod QA Dojo has neither). Test belts on new students only, never on the seeded QA Student):** gated by `companies.grading_enabled` (`gradingOn()` in `lib/belts.ts`; on for DSSKA). **Current belt + history rule:** `profiles.current_rank_id` / `rank_achieved_on` hold the CURRENT belt (fast for lists); `student_grades` is the history log, and every change of `current_rank_id` appends a row, written only by the server (`create-user` / `update-client`, `lib/belts-server.ts`): Add Student = `joined` (default White, belt since = the membership start date), first belt set later = `backfill`, a change = `manual`; the same belt with a corrected date fixes `achieved_on` on its latest row. A set belt can be changed, not cleared; existing students without one show "Belt not set" (never auto-assigned). Phase 1 UI is only the Belt + "Belt since" fields on Add Student and the student's Profile tab (Edit, owner / partner; read-only line for everyone else). Labels: `beltLabel` ("White", "Yellow – 8th kyu"). **Phase 2 PR A (chips + history, no SQL):** `BeltChip` (`app/belt-chip.tsx`) next to the student's name on the owner / partner student list (faint "No belt" when none), sensei home, roll call, All of today and the student page header; light belts get a grey ring. Each page reads the gym's `belt_ranks` once and maps by id (`beltsById`), with `current_rank_id` read in the page's existing student query: never one query per student. **Belt history** on the Profile tab under the Belt line (owner, partners, senseis): `student_grades` newest change first (`sortGradeHistory`, by `created_at`, so the top row is always the current belt even after a correction back to an earlier date), belt, "since <date>" / "date unknown", source (`gradeSourceLabel`: Joined / Entered later / Changed / Exam), by whom (gym staff names via `gym_staff`). Regression: `e2e-regression/belts.spec.ts` (R21). **Phase 2 SQL** (`supabase/migrations/20261111120000_belt_grading_phase2.sql`, run on dev 11 Nov and on Mumbai 14 Nov): `grading_exam_candidates.removed_at` / `cancel_sent_at`, `student_grades.voided_at` / `voided_by` (Undo hides the exam's row; history reads use `select('*')` + `visibleGradeHistory`, `update-client`'s date fix skips undone rows), `belt_ranks.dan` (Black belt, never with a kyu), trigger `grading_candidate_checks`, and `rpc('save_grading_results' | 'undo_grading_results', { p_exam_id })` (security definer, owner / partner of the gym or super admin, all-or-nothing; return jsonb `{ok, …}` / `{ok:false, error, names?}`). **PR B (exams + picking):** `/company/grading` (linked from the dashboard and sensei home when grading is on): upcoming exams by date, then past / cancelled; "Results due" = scheduled with the date passed. Schedule: date (required, past allowed), time, venue (the gym's branches, oldest first = default, or Other…), fee (optional), notes. `/company/grading/<exam id>`: Edit (a new date / time / venue clears `notice_sent_at`: "Send the notices again") and Cancel exam (status `cancelled`, kept). Pick: every active student with a belt; to = `nextBelt` (next ACTIVE belt by `rank_order`, never skips); **eligible** = days on the current belt up to the **exam date** ≥ next belt's `min_months_from_previous` × 30 (`eligibility`, no override); belt date missing = eligible + "Belt date missing"; else greyed "N mo to go" / "Set the belt on their profile first" / "Highest belt" / "On the <date> exam". Attendance % shown for information only (`attendanceShare`: home batch classes from the latest of belt date, join date and the gym's first attendance day, to the exam date or today); no 70% rule yet. Tick inserts / restores the candidate row, untick sets `removed_at`. Branch / batch chips + search. Senseis: same pages, no checkboxes or buttons. **Fees per belt + Brown 1st kyu** (`supabase/migrations/20261112120000_belt_grading_fee_brown1.sql`, run on dev 12 Nov and on Mumbai 14 Nov): `grading_exams.belt_fees` (jsonb, rank id → amount), set on Schedule / Edit ("Different fee for some belts?": one box per belt graded TO, empty = the exam fee; `examFields(draft, withBeltFees)` stores only belts that differ). A student's fee = `beltFee(exam, to_rank_id)`; picked rows show it, the header shows the total and "Edit fees"; the exam card shows `feeSummary` ("₹500 · Brown – 2nd kyu ₹800"). Exams are read with `*` (`GRADING_EXAM_COLUMNS`) and the list page probes the column, so everything works before the SQL (no per-belt boxes). The same file adds Brown – 1st kyu (rank_order 8, 6 months) after Brown 2nd kyu for every gym that has it. **PR C (notices, exam day, results):** a scheduled exam with students has three steps (tabs; the page opens on Exam day once the date has come and someone is picked): **Pick**; **Notices** = one WhatsApp per student (`gradingNoticeText`: Namaste, date / time / venue, from → to belt, the belt's fee, UPI line when the gym has `upi_id` and a fee, notes; to the parent via `gradingRecipient` = `pickRecipient`), tapping Send opens wa.me and sets `notice_sent_at` ("Sent ✓" + Again); **Exam day** = Fee paid tick (`fee_paid`) + Pass / Fail (tap again to clear), saved as tapped, no student changes; **Save results** (only when every student is marked, `resultsReady`) calls `rpc('save_grading_results')` and reloads. Completed: each student "Passed · now <belt>" or "Stays <belt>" (amber "fee not marked paid"), **Tell parent** (`gradingResultText`; pass / fail wording agreed 12 Nov: the name is repeated, never he / she / they) sets `result_sent_at`, **Undo results** = `rpc('undo_grading_results')` (exam open again, marks kept). Cancelled: Tell parent (`gradingCancelText`) for those who had the notice, sets `cancel_sent_at`. RPC replies → `gradingRpcMessage`. Senseis see all of it without buttons. Regression R23 (notice, fee, Pass / Fail, Save, Save again, Undo). **PR D (super admin setup):** Super Admin → Companies → Edit → **Belt grading** (dojos; `app/belts-editor.tsx`, saves straight away): the Grading switch (`grading_enabled`), **Add standard belts** when the gym has none (`STANDARD_BELTS`: White, Yellow 8 … Purple 4, Brown 3 / 2 / 1 kyu; upsert on `(company_id, rank_order)`, ignore duplicates), Edit a belt (name, colour, kyu / dan / none, months after the belt before; `beltFields`), **+ Add belt** at the top of the ladder (e.g. Black 1st dan; dan only once the Phase 2 SQL ran), Turn off / on (never delete). No reordering yet: new belts go last. `BELT_RANK_COLUMNS` is `*` so `dan` is read once it exists; `beltLabel` / `beltChipText` show "Black – 1st dan" / "1 dan". DB rule (`supabase/migrations/20261112130000_belt_ranks_super_admin.sql`, ALTER POLICY, run on dev 12 Nov and on Mumbai 14 Nov): belt writes super admin only. Check: `scripts/check-belts.ts`. RLS: `belt_ranks` / `grading_exams` readable by the whole gym; `student_grades` / `grading_exam_candidates` by staff (incl. coaches) and the student themselves; writes owner / partner (+ super admin), except `belt_ranks`: super admin only once 20261112130000 has run (dev: yes).

**Dojo owner home (#103, 14 Nov, no SQL):** `/company` renders `app/company/dojo-home.tsx` only in `attendanceMode` (`dojo && batchesOn && attToday !== null`); gyms, solo coaches and a dojo before branches / attendance keep the old dashboard section for section (a dojo shows a skeleton until branches and attendance have loaded, never a flash of the gym layout). The dashboard's existing sections (Settings panel, subscription banners, This month card, revenue drill-in, Coaches, CoachBoard plan, Plan breakdown, member table) are named pieces in `page.tsx`, rendered in place for gyms and passed to the dojo home as slots: change them once, both follow. Add Student and the other modals stay in `page.tsx`. Remind's WhatsApp link is one function, `reminderUrl`, used by the table and the Fees card. Dojo home cards: Today (`batchState`: done = present rows today, missed = end time passed (start + 60 min without one) and none, on, upcoming; refreshed each minute, no new query), Fees to collect (due within `FEE_REMINDER_DAYS` by the dashboard's own `daysLeft`, lapsed in the last 60 days (`LAPSED_DAYS`), totals per currency, parents counted by parent phone; overdue = Call, never WhatsApp), Needs attention (not seen 14+ days, counted from the later of the join date and the gym's first attendance day, from one paged read of 60 days of present attendance; next scheduled grading exam with candidates read with `*` and removed rows dropped in code; enquiries due), the student list, a month line and the ⋯ Manage sheet. The header branch switcher (`lib/branch-memory.ts`) filters every card; the table's branch chips are hidden on the dojo home. "Not taken" can't tell a class nobody came to from a missed roll call; holidays (19 Nov) show as "Holiday" instead. **Mark paid (15 Nov, no SQL):** each Fees card row has a **Paid** button: a sheet with one line per student in the row (siblings ticked together), plan + amount carried from the latest membership (`renewalDraft`, `planEndDate`, `PLAN_TYPES` in `lib/dojo-home.ts`; same dates as Renew: starts when the current one ends if it hasn't, else today); Save inserts one new `memberships` row each (`markFeesPaid` in `page.tsx`, the same insert as the student page's Renew; currency carried once the column exists) and reloads the students. Only rows shown on the card (3 per section); the rest still go through the student page.

**Client app switches (19 Nov, client view Part B; findings `docs/client-view-findings.md`, SQL `db/2026-11-19-client-view.md` Step 1):** `companies.client_settings` (jsonb) is set by **super admin only**, in Companies → Edit → **Client app setup**, during the gym's setup consultation (owners can't change it: `protect_company_columns`). `getClientSettings(company)` merges it over the defaults: gyms = client login **off**, own session logging off, activities / plan / strength progress / profile edits on; individual coaches the same but session logging on; self-training off (Part C). Before the SQL (no column on the company row) = `LEGACY`, the app as it was. Pages read the company with `companies(*)` so the column is picked up. Login off → the login page signs the client out with "Your gym hasn't turned on the client app yet." and `/client` shows the same. The client app: no My Plan tab without `client_sees_plan`; plan days read-only (no ticks, no Done ✓) without `client_can_log_sessions`; no Log tab without `client_can_log_activities`; Profile read-only without `client_can_edit_profile`; `ExerciseProgress mode="client"` on Progress with `client_sees_detailed_progress`. **Sessions tab (27 Nov):** the session list (Activity History: who logged it, coach feedback, Add a note) is its own tab, My Plan · Log · Progress · **Sessions** · Profile, always shown; Progress keeps the tiles and charts; saving on Log opens Sessions. **Client login line (27 Nov):** on the staff client page the "Login: username …" line sits in the header under the name (all staff, `client-login`), not under Profile → Contact, and the Reset password panel names the login it resets (`reset-login`). **Enforced in the database too** (there are no client API routes): restrictive `iso <table> client switches` rules call `client_setting(key)`; a blocked update returns 0 rows, so every client update uses `.select()` and shows an error on 0 rows. **Who logged it:** client saves now send `logged_by` = their own id (readers treat that like null = the client); cards read "Logged by you" / "Logged by Coach Ravi" (names from `rpc('my_loggers')`, else "your coach"). A plan day the coach logged is read-only for the client (DB trigger `no_client_duplicate_day` blocks a duplicate); the client can **Add a note** (`logged_sessions.client_note`, the only column a client may change on a coach-logged session, trigger `protect_session_columns`), shown on the coach's session card. Clients may only correct exercise rows they logged themselves.

**Self-training members (19 Nov, client view Part C; SQL `db/2026-11-19-client-view.md` Step 2):** with `self_training_enabled` on (Super Admin → Companies → Edit is grouped by who a setting affects, as cards (`SettingsCard` / `SwitchRow` in `app/admin/page.tsx`, 25 Nov): **Account** (Test account), **Staff tools** (Training module = `client_module_enabled`, AI plans, AI diet chart, Session feedback = `feedback_enabled`), then Client app setup; the Client app card also holds Notes when logging (`session_notes_enabled`) and the PT card AI insights (`ai_insights_enabled`); same columns and ON / OFF meaning as before. Client app setup: one section per kind of client, `CLIENT_SETTING_GROUPS` — Client app (master switch), PT clients (See their plan, **Mark plan days done** = key `client_can_log_sessions`, Log other activities, See strength progress, Edit their profile), Self-training members (the switch + a fixed list of what they get), Membership only (fixed list, shown only with self-training on); keys unchanged; warning from `selfTrainingProblem` when Client app or the Training Module is off), a non-PT member **ticked as Self-training** (`profiles.self_training`, `supabase/migrations/20261124120000_self_training_flag.sql`; before that column exists every non-PT member counts) gets all four client tabs whatever the PT switches say (`isSelfTraining(person, settings)`, same rule in `is_self_training_client()`). In those gyms Add member and Edit member ask **PT / Self-training / Membership only** (`TRAINING_TYPES`, `trainingFields`; required on Add) instead of the PT checkbox, and the list and client page show a teal "Self" badge; clients and coaches can't change the flag (trigger `protect_self_training_flag`). **Membership only** (`isMembershipOnly`: gym has self-training on, the column exists, not PT, not ticked) sees only the membership screen in the client app, like a gym with the Training Module off, with "Ask at the front desk about PT or self-training"; app screen only, the database still applies the PT switches to them. No AI for them: `/api/generate-plan` refuses any non-PT target (super admin excepted, before the AI call, so the monthly cap is untouched) and `/api/ai-insights` refuses self-training clients (button hidden). My Plan has **Start from an earlier plan** (their own older plans, one per week, fills the editor). **My Plan** (`components/self-training/MyPlan.tsx`): they build their week with `PlanEditor` (`libraryOnly`: the picker offers no "+ Add" new names; no copy, no AI); saved as a `weekly_plans` row with `week_start` = this Monday and `created_by` = them (trigger `fill_plan_created_by`). **The plan repeats every week until edited** (Anand, 19 Nov); an edit saves a NEW row from this Monday, so past weeks keep their plan. Counters expect one plan per week, so `expandOwnPlans(plans, sessions, clientId, upTo)` makes in-memory copies (`<id>@<monday>`) and points each session at its week's copy; never saved, `realPlanId` for writes. Day logging: tick exercises, `SetRows` per ticked exercise pre-filled from their last log (`prefill` / `lastLogFor`), minutes required; saves the session then `exercise_logs` (logged_by = them; a failed weights insert offers Try again). Draft per day on the phone (`self-day:<member>:<date>:<Day>`). Progress: `ExerciseProgress mode="self"`. Only self-training clients may insert exercise rows from the client side (restrictive `iso exercise_logs self training`); PT clients' weights are logged by coaches. They don't appear on coach / Today views (PT only). **Monthly reports** (`/company/reports`, proxy: owner, partner, super admin; linked from the dashboard and Super Admin → Companies → Edit): pick a month, PT + self-training members with that month's session count, **Generate** (coach note → PDF) or **Generate all** (one note, PDFs one after another). The PDF is the monthly report plus `review` (sessions and volume per week, new bests, stalled, not done, the note, and for self-training members a plain plateau line naming stalled exercises: no WhatsApp link, they train at the gym, Anand 19 Nov). After a PDF, "Send to <name> on WhatsApp" opens the monthly message (with the note) to attach it to. The note isn't stored. Members never see a generate button.

**Joined on, date of birth, past members (7 Dec, ROADMAP #120, `supabase/migrations/20261207120000_joined_dob_left.sql`):** Joined on (`joined_on`) is for display; tracking uses `created_at`. Read them with `joinedOn(p)` (falls back to `created_at`) and `trackingSince(p)` from `lib/member-dates.ts`; never switch `monthStats` `since`, `notSeen`, the progress-report month list or Month by month to `joined_on`. Age is read via `ageOf(p, today)` (from `date_of_birth`, else `age`; `age` is still saved from the DOB for older readers); dojos require DOB on Add and Edit (`dobProblem`, also enforced by `create-user`). **Past member** (Add form toggle, `past: true` to `create-user`): Joined on + Left on required, no membership, created archived, skips the client / PT limit checks. Archive (client page) asks an optional Left on; Restore keeps `left_on`. Clients / coaches can't change `joined_on` / `left_on` (trigger `protect_member_dates`); `date_of_birth` follows the `age` rule (the client app shows it read-only). Pages probe the columns (`select('date_of_birth')` / `'date_of_birth' in client`) and work as before until the SQL runs. Check: `scripts/check-member-dates.ts`; regression R45–R47.

**Billable students + plans (#122, phase 1, `supabase/migrations/20261207180000_billable_counts.sql`, `lib/billing-plans.ts`):** billable = active + on hold (every non-archived client); archived never counts. Count only through the `dojo_billable_counts` view or `take_student_count_snapshots()`, never by hand in a page. Money for CoachBoard plans is **integer paise** (`price_paise`, `discount_paise`), shown with `formatPaise`; never floats (the older `subscription_payments.amount` is numeric rupees, untouched). Meter states from `meterState(billable, limit, grace)` only. Snapshots are dated in IST and taken by Vercel Cron (`vercel.json`, 18:35 UTC = 00:05 IST; runs on Production deployments only, so dev uses Take snapshot now) calling `/api/cron/snapshots` with `Authorization: Bearer <CRON_SECRET>`; pg_cron is an optional step in the SQL file (use one or the other). **Owners and partners see only the count** ("Students counted": billable, active · on hold, sparkline), never the plan, limit, price or meter state (Anand, 7 Dec: plans and prices are agreed per dojo); `plans` and `dojo_subscriptions` are super admin only in RLS, so never read them from an owner page. Phase 1 only counts and shows: no invoices, payments, billing cron or plan changes (#123, #124). Pages probe the tables: an error = hidden / "not set up yet".

**Membership latest record:** Always sort by `start_date DESC`, take index `[0]`. This is the active plan.

**Archived clients:** Always filter `archived_at IS NULL` when fetching active clients. Both `fetchClients` in `company/page.tsx` and the `client_limit` count check do this. Do not forget this filter if adding new queries over `profiles`.

**Delete cascade order:** session_feedback → logged_sessions → weekly_plans → memberships → profiles → auth user. Always in this order to avoid FK violations.

**Hosting region & offline cache:** `vercel.json` pins server functions (API routes, `proxy.ts`) to Mumbai `bom1`, next to the Supabase project (moved from Tokyo `hnd1`, ROADMAP #48). `public/sw.js` caches only content-hashed static files and icons; pages and data always come from the network. Bump the `CACHE` name in `sw.js` when its caching rules change.

**Environment variables:**
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — browser client
- `SUPABASE_SECRET_KEY` — server/admin client (API routes only, never expose to browser)
- `ANTHROPIC_API_KEY` — AI features (API routes only)
- `CRON_SECRET` — Vercel Cron calls `/api/cron/snapshots` with `Authorization: Bearer <CRON_SECRET>` (#122); unset = the route refuses every call
