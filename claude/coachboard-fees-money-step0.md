# Money control: Step 0 findings (13 Dec 2026)

Read-only checks for `claude/coachboard-fees-money-dec12.md`, done on `dev` after the plans build (PRs #238–#243, on `main` 13 Dec). Nothing was built for the money build yet.

**Status: the eight points below are SUGGESTIONS waiting for Anand's yes / changes.** Ask him to confirm them (or record his answers here) before writing the SQL.

## Things that differ from the task file (suggested answers)

1. **Migration name is taken.** `supabase/migrations/20261212120000_owner_word.sql` already exists. Use a new timestamp, e.g. `20261214120000_money_control.sql`. The SQL file needs the dev / Mumbai header lines (CLAUDE.md → SQL files).
2. **Money stays in rupees (numeric(10,2)).** The fee column is `memberships.amount_paid` (not `amount`), numeric rupees. The paise rule in CLAUDE.md covers CoachBoard's own plan prices only (`plan_catalogue`, `plans`). Suggested: every new fee table in rupees, like `memberships`.
3. **Revenue month = the fee's `start_date`, not the day it was entered.** The dashboard "This month" card / drill-in / trend (`app/company/page.tsx` ~1112–1130) and the gym monthly report's `membershipSection` "collected" (`lib/gym-report.ts` ~310) count a membership in the month its `start_date` falls in. Suggested: Step 1c backfill sets legacy `fee_receipts.issued_on = memberships.start_date` (not `created_at`), so revenue per month and currency matches to the rupee. New receipts use the real payment date.
4. **"Correct current" edits the amount today** (student page, `app/company/client/[id]/page.tsx` ~2005: plan, dates and `amount_paid`). D5 says amounts are never edited. Suggested: Correct keeps plan + dates; the amount can change only while nothing is paid on the period; once paid → "Void the receipt and re-issue".
5. **Receipt counter.** The task says `record_payment` is security invoker (RLS applies) and also that `receipt_counters` is touched only by `record_payment`. Suggested: one small `security definer` helper (e.g. `next_receipt_no(p_company, p_date)`) that only hands out the next number for the caller's own gym (checks `get_my_company_id()` / role); `receipt_counters` gets no grants to `authenticated`. Everything else in `record_payment` stays security invoker.
6. **Plans build switches (13 Dec).** `companies.fees_enabled` (on for everyone; no plan turns it off; helper `my_fees_on()`) and `companies.collections_enabled` (Dojo plan; helper `my_collections_on()`), screens via `lib/features.ts` (`feesOn`, `collectionsOn`). Suggested: every new fee table gets a restrictive rule on `my_fees_on()` (like `iso memberships fees`); Collections, `cash_handovers` and reading OTHER staff's receipts also need `my_collections_on()`. D4 "My collection today" (a manager's own receipts) needs fees only, any plan.
7. **Public receipt page `/r/<token>`.** `proxy.ts` only guards `PROTECTED = ['/admin', '/coach', '/company', '/client', '/dashboard']`, so `/r/...` is already public (check the gym-subdomain branch of the proxy doesn't redirect it). Every page in the app is `'use client'` today; the receipt needs the server key, so it'd be the first server component (or a client page calling a read-only API route). Suggested: a small server page reading by `share_token` with the server key, returning only the receipt.
8. **"Today" = India time** (`istToday` in `lib/billing-plans.ts`) for D4 (own receipts today) and same-day voids, like the monthly reports.

## Step 0 answers

**0.1 `memberships` and where fees are saved.** Columns: `id, profile_id, company_id, plan_type, amount_paid, currency` (not null, filled by trigger `fill_membership_currency`, never changes: `protect_membership_currency`), `start_date, end_date, created_at`. Every write is a direct browser call; no API route writes memberships (`create-user` doesn't):
- Add Student / Add member: `app/company/page.tsx` ~958, one insert after `/api/create-user` (skipped for past members and with fees off).
- Dojo home Fees card → Paid sheet: `markFeesPaid`, `app/company/page.tsx` ~1046: **siblings in one insert call** (array of rows).
- Student page Renew: `app/company/client/[id]/page.tsx` ~1964 (insert). Correct: ~2005 (update incl. amount).
- Back from hold: ~2112 updates `end_date` (owner / manager with money) or `rpc('extend_membership_end')` (manager without money).
- Super Admin only reads (`app/admin/page.tsx` ~427, no amounts). Deletes only in `delete-user` / `delete-company` (unchanged).

**0.2 Money switch in the database** (`supabase/migrations/20261208120000_manager_permissions.sql`): `staff_can(key)` + restrictive policies `iso <table> manager <action>`. memberships read / update / delete need `money`, insert needs `members` (a manager without money can add a fee but never read amounts back; plan + dates via `rpc('gym_membership_status')`, end-date move via `rpc('extend_membership_end')`). Plus restrictive `iso <table> active` (`is_active_login()`) on every table and, since 13 Dec, `iso memberships fees` (`my_fees_on()`). Coaches never read memberships (`pt_membership_status()`). New tables: same pattern.

**0.3 Readers of `memberships.amount_paid`.**
- Money in (→ receipts): dashboard This month card, revenue drill-in, 6-month trend (`app/company/page.tsx` ~1103–1140); gym monthly report `membershipSection().collected` (`lib/gym-report.ts`).
- Amount due / prefill (stay on fee periods): Expiring "₹ at risk" (`expiringSoonByCurrency`), fee reminders (`feeReminder` amount), Fees to collect totals (`lib/dojo-home.ts` ~211, ~250), Paid sheet prefill `renewalDraft` (`lib/dojo-home.ts` ~278), report overdue / renewals amounts.
- Per-period display (stays): student page membership card + history, member table amount column (`app/company/page.tsx` ~1998), client app membership card (`app/client/page.tsx` ~605).
- Super Admin: no amounts read.

**0.4 Status.** `memberStatus` (`lib/holds.ts`) has one caller: `statusOf` in `app/company/page.tsx` ~1022 (fees-aware since 13 Dec). Elsewhere status / days left are worked out separately: `latestMembership` / `daysLeft` / `membershipStatus` in `lib/dojo-home.ts` (dashboard, dojo home Fees card), the student page's own membership card, the client app. Calendar fee cycle (Phase 6) needs all of these moved onto one function.

**0.5 Grading.** Tables `grading_exams` (`fee_amount` numeric, null = no fee; `belt_fees` jsonb rank id → amount; fee for a student = `beltFee(exam, to_rank_id)` in `lib/belts.ts`) and `grading_exam_candidates` (`fee_paid` bool, set by `setFeePaid` in `app/company/grading/[examId]/page.tsx` ~338; `removed_at` for unticked). Exam statuses scheduled / completed / cancelled.

**0.6 PDF.** No PDF library. Reports are drawn on a canvas and saved as one JPEG per A4 page by `imagesToPdf` (`lib/pdf.ts`, used by `lib/gym-report-pdf.ts`, `lib/progress-pdf.ts`). Receipts can reuse it (text not selectable).

**0.7 Public routes.** `proxy.ts`: only `PROTECTED` paths need a login; everything else (login pages, `/login/<slug>`) is public. See point 7 above.

**0.8 Fee reminder.** `feeReminder` in `lib/guardian.ts` (~80): Namaste text, due date, amount; UPI lines from `companies.upi_id` (~97–103). Used by the dashboard row and the dojo home Fees card (`reminderUrl` in `app/company/page.tsx`).

## Suggested PR split

1. SQL for all six phases (one file, dev first) + `next_receipt_no` + `record_payment`; Step 1c backfill as a separate file with a dry run first.
2. Phase 2 Paid sheet on `record_payment` together with revenue from receipts.
3. Phases 3, 4, 5, 6 one PR each (calendar cycle last).

## Anand's decisions

_(not given yet — fill in before building)_
