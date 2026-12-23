# Payments v1: Step 0 report (22 Dec 2026)

Read-only checks for `claude/coachboard-payments-v1-dec22.md`, on `dev` at `7cc0202`. No app code, SQL or data was changed. Database facts come from the SQL files in the repo; no query was run on dev or Mumbai (Anand runs the ones at the end).

**Status: D1 to D6 approved by Anand on 22 Dec 2026 (see the end). PR 1a (safe delete) is next.**

## Baseline (build order 0)

Regression on dev `7cc0202`, run by hand 22 Dec 04:39 UTC (Actions run 50973882575): **51 passed, 8 skipped, 0 failed**. Same code as `main` today, so this is the baseline.

## Decisions needed

**D1. Who may void?** The task file has separate columns for "Owner / partner" and "Manager with money". In the app they are the same login: role `partner`, shown as "Manager". The database can't tell them apart.
Suggested: **only the owner** (`company_admin`) and super admin void. The same person who enters a payment can't then hide it.

**D2. Deleting a person who has payments.** `/api/delete-user` ignores errors. Once a payment row points at a membership, Delete would remove the sessions and plans, fail on the membership, and still answer "success". After the backfill that is everyone who ever paid. Delete company would stop with an error at memberships, after sessions and plans are already gone.
Suggested, needs an explicit yes (Rule #1):
- Person with a numbered receipt: Delete is refused before anything is touched, "Archive instead".
- Person with only legacy (pre-receipt) rows: Delete also removes those legacy rows.
- Delete company (super admin): also removes its receipts, payment lines and counters.
- Super admin's "Remove partner" is refused if that login has taken payments: turn it off instead.

**The delete fix must be live on production before the Mumbai SQL and backfill are run.**

**D3. Save function runs as definer, not invoker.** A manager without money has no read or update right on `memberships`, so an invoker function can't check what is due, lock the row or read back the new row for them. It would also need open rules on the receipt counter.
Suggested: `record_payment` and `void_receipt` are `security definer` with a fixed `search_path` and check role, company, `staff_can('members')`, `my_fees_on()` and active login themselves (the pattern `extend_membership_end` already uses). Browser logins get read only on receipts and payment lines, and nothing on the counter. Stricter than the file asks.

**D4. Manager without money and balances.** They can record a new fee today. They can't see amounts, so a balance would have to be hidden from them.
Suggested: in v1 they can record new periods and see their own receipts from today. They see no balances, and can't collect one; the owner or a manager with money does.

**D5. Archived people in revenue.** The home "This month" figure leaves out archived people; the monthly report includes them. The two can already differ today, and the task needs them equal.
Suggested: received money counts even if the person was archived later. Home totals may go up slightly for companies with archived payers.

**D6. Renewals paid early.** Today a fee counts in the month its period starts. New receipts count on the paid date; legacy rows keep `start_date`. A fee paid in December for a period from January, entered before the switch, stays in January.
Suggested: accept this. It is what makes before and after match to the rupee.

## Answers

### 1. `memberships` and who writes it

Columns: `id, profile_id, company_id, plan_type, amount_paid, currency, start_date, end_date, created_at`. The amount column is **`amount_paid`**, not `amount`. `currency` is never null (filled by a trigger) and can't be changed after saving.

| Where | Code | Write |
|---|---|---|
| Add Student / Member | `app/company/page.tsx:964` | one insert, after `/api/create-user` |
| Dojo home Paid sheet | `app/company/page.tsx:1062` `markFeesPaid` | **siblings in one insert call** (array) |
| Person's page: Renew | `app/company/client/[id]/page.tsx:1970` | one insert; also restores an archived person |
| Person's page: Correct current | same file `:2011` | update of plan, dates **and amount** |
| Back from hold | same file `:2118` | moves `end_date` only (or `rpc('extend_membership_end')`) |
| Delete person / company | `/api/delete-user`, `/api/delete-company` | delete (see D2) |

All fee writes come straight from the browser; no API route adds one.

### 2. Paid / unpaid flag

**None. No paid date either.** Every membership counts as paid, at `amount_paid`. An empty amount is saved as 0.
- Backfill: every membership with `amount_paid > 0`. Rows with 0 get no receipt and show nothing due.
- Date: `start_date`, the only date today's revenue uses.
- From v1 on, `amount_paid` means **the price of the period**; money received is the payment lines. The column keeps its name.

### 3. Readers of the amount

| Reader | Kind |
|---|---|
| Home: This month, last month, 6-month trend, by plan (`app/company/page.tsx` ~1109–1163) | money received → receipts |
| Monthly report "Fees collected" (`lib/gym-report.ts` `membershipSection`) | money received → receipts |
| Home: Expiring "₹ at risk" (~1114) | amount due |
| Fees to collect rows and total (`lib/dojo-home.ts` `feesToCollect`) | amount due |
| Fee reminder on WhatsApp (`page.tsx` ~1077, ~1912) | amount due |
| Paid sheet pre-fill (`lib/dojo-home.ts` `renewalDraft`) | amount due (price last time) |
| Monthly report overdue and renewals | amount due |
| Person's page card and history, member table column, Renew / Correct pre-fill | price of the period |
| Client app membership card (`app/client/page.tsx:605`) | price of the period; must not read as "paid" when a balance is due |
| Super Admin | reads no amounts |

There is no separate revenue page: revenue is the card and drill-in on the home page. The monthly report's fee part shows only with the company's `membership_reports_enabled` switch.

### 4. Money switch in the database

`staff_can(key)` plus restrictive rules named `iso <table> manager <action>` (`supabase/migrations/20261208120000_manager_permissions.sql`). On `memberships`: read, update and delete need `money`; insert needs `members`. "Allowed to take fees today" therefore means the **`members`** switch. Two more restrictive rules apply and the new tables need both: `iso <table> active` (`is_active_login()`) and `iso <table> fees` (`my_fees_on()`).

### 5. Membership status

No single function. All of these must skip cancelled periods:
- `latestMembership`, `daysLeft`, `membershipStatus` (`lib/dojo-home.ts`), `memberStatus` (`lib/holds.ts`): dashboard (`statusOf`), dojo home fees and "not seen".
- Person's page: own calculation from `memberships[0]`.
- Client app: newest row, `limit(1)`.
- Today's schedule: `lib/today-schedule.ts`, `app/company/today/page.tsx`.
- Monthly report: `membershipSection`.
- Super Admin: `app/admin/page.tsx:430`.
- Database: `gym_membership_status()`, `extend_membership_end()`, `pt_membership_status()` (coach home and person's page). These need re-creating with `cancelled_at is null`, same columns returned.

### 6. Self-training add-on price

**Not stored in the app.** The app has only the switch and the "Self-training" tick. The price (₹249 a member, ₹50 to CoachBoard) is in the sales kit's `pricing.json`. A gym charging it types it into the ordinary membership amount. Nothing to change.

### 7. PDF and public pages

- No PDF library. Reports are drawn on a canvas and saved as one image per A4 page (`imagesToPdf`, `lib/pdf.ts`). Receipts can use it; the text isn't selectable.
- `proxy.ts` guards only `/admin`, `/coach`, `/company`, `/client`, `/dashboard`, so `/r/<token>` is already public, on gym addresses too. The public coach page `app/coaches/[handle]/page.tsx` is a ready pattern: server-rendered, server key, `noindex`.
- A new `/company/money` page needs a line in `PAGE_PERMISSIONS` with the `money` switch.

### 8. Dojo and gym Paid sheets

There are two different things, not two sheets:
- **Dojo home:** a real Paid sheet (`app/company/dojo-home.tsx` ~657–730): siblings, plan, amount, "Paid from", "Pay from then". No currency choice.
- **Gyms and coaches:** no Paid sheet and no Fees to collect card. A payment is ⋯ → Edit → Renew on the person's page.

Suggested merge: move the dojo sheet into one shared component `app/paid-sheet.tsx`, opened from Fees to collect, the member list and the person's page for every company type; Renew opens it too. Keep "Paid from", add the currency picker for multi-currency companies. For gyms, put Paid on each due row of the existing list, and list balances under the stat cards.

## Other changes to the task file

1. **Receipt settings.** `protect_company_columns` lets the owner change only the logo and banner. It needs `receipt_prefix` and `receipt_address` added, with the prefix lock checked there. A manager can't edit company settings at all.
2. **"Correct" between the two backfill runs.** If an old-app user corrects an amount after run 1, the legacy receipt keeps the old amount. Run 2 must also list legacy receipts whose amount no longer matches, and bring them in line.
3. **Old app still open after the deploy.** A phone that hasn't reloaded saves a fee the old way, with no receipt, so it shows as due. Entering the payment on that balance fixes it.
4. **Double saves.** Disabling the button doesn't cover a dropped connection and a retry. Add one column, `fee_receipts.request_id uuid`, unique per company, set when the sheet opens; the same id returns the first receipt, only from the caller's own company.
5. **One currency per receipt.** Siblings in different currencies can't share one; the server refuses it.
6. **The 1 April 2027 test** clashes with "no future dates". The number period goes in its own small database function, tested directly with that date.
7. **Smoke tests** allow every `rpc` call as read-only. `record_payment` and `void_receipt` must be blocked there, as smoke tests run on production.
8. **Exam fees** keep their "Fee paid" tick and stay out of receipts and the Money page in v1.

## Changed order for production

1. PR 1a: the delete fix (D2), live on `main` first. It must also work before the new tables exist.
2. SQL and backfill run 1 on Mumbai.
3. App deploy (PR 2 onwards), then backfill run 2 with the deploy time as the cutoff.

## Read-only queries for Anand (dev, then Mumbai; nothing is changed)

```sql
-- A. Columns, to confirm answer 1
select column_name, data_type, is_nullable from information_schema.columns
 where table_schema = 'public' and table_name = 'memberships' order by ordinal_position;

-- B. What the backfill would add, per company and currency
select c.name, m.currency, count(*) as fees,
       count(*) filter (where coalesce(m.amount_paid, 0) > 0) as receipts_to_add,
       count(*) filter (where coalesce(m.amount_paid, 0) = 0) as zero_amount,
       count(*) filter (where m.amount_paid < 0) as negative,
       sum(m.amount_paid) as total,
       sum(m.amount_paid) filter (where p.archived_at is not null) as from_archived_people,
       count(*) filter (where m.start_date > current_date) as starts_later
  from public.memberships m
  join public.companies c on c.id = m.company_id
  left join public.profiles p on p.id = m.profile_id
 group by 1, 2 order by 1, 2;
```

## Anand's decisions

**22 Dec 2026: D1 to D6 approved as suggested, including the deletions in D2.** The 8 "Other changes" and the changed production order are accepted.

D2 in detail (PR 1a):
- Delete person: clients only, never a staff login. Refused if they have any numbered receipt, a void one included. All checks run before anything is deleted, and it stops at the first error.
- Delete person also removes their `member_holds` rows (approved). Any other blocking table is reported to Anand first, not added.
- Delete company also removes payment lines, receipts and counters, in that order, before memberships.
- Remove partner is refused if that login entered, collected or voided a receipt.
- Until the receipt tables exist, only a "table not found" error counts as "no receipts".

Added for the later PRs:
- Legacy rows show "Before receipts" and the period, never "Paid on".
- `request_id` is unique per company. A retry returns a receipt only from the caller's own company.
- The new functions are revoked from `public` and `anon`.
- For dojos, the Money page says "Grading exam fees are not included".

## Foreign keys (Anand's catalogue query, dev and Mumbai, 22 Dec)

Both databases have the same links, and no trigger runs on delete.
- **Deleting a person:** only `member_holds.profile_id` blocks a client who has just their own records. `logged_sessions.logged_by` and `weekly_plans.created_by` also block, but on a client's own rows, which go first. Everything else cascades or is set to null.
- **Deleting a company:** `staff_attendance`, `staff_shifts` and `work_places` block it today, on the company and on the staff profiles. It stops at "members", after sessions, plans and memberships are gone. Anand, 23 Dec: delete everything related to the company, so PR 1a now removes these three and the company's uploaded pictures. `ai_usage` has no link to companies on purpose and is kept: decided by Anand, 23 Dec (CoachBoard's own AI cost record stays when a company is deleted).
- **Removing a partner:** blocked by the database if they made or ended a hold, generated a monthly report, logged a session, created a plan, template or place, or have staff attendance or shifts. Fails safely with the database's message.

## Results of the read-only queries (Anand, dev and Mumbai, 23 Dec)

Query B on both databases. **Nothing changes the plan.** The SQL Editor shows only the last result, so query A (column types) wasn't seen; it isn't needed, because the app already reads and writes those columns on both and the totals show two decimals.

| | Fees | Get a receipt | Amount 0 | Negative | Total | From archived people | Start later |
|---|---|---|---|---|---|---|---|
| Dev (7 companies) | 517 | 507 | 10 | 0 | ₹9,53,500 | ₹6,28,500 | 87 |
| Mumbai (7 companies) | 38 | 21 | 17 | 0 | ₹2,04,000 | ₹26,000 | 0 |

- In every company, fees = receipts to add + zero amounts. Only INR.
- **Archived people (D5):** on Mumbai DSSKA has ₹21,000 of its ₹66,000 from archived people, Reach Top Fitness ₹5,000 of ₹50,000. The home page leaves these out today, so home totals for those months go up in PR 2. The backfill itself changes no figure.
- **Zero amounts:** 17 of 38 fees on Mumbai have no amount. They get no receipt and show nothing due.
- **Start later:** 87 fees on dev (test data) start after today, so their legacy receipts carry a future date. Allowed for legacy rows only; `record_payment` refuses future dates.

## PR 1b: what differs from the task file (23 Dec)

SQL: `supabase/migrations/20261222120000_payments_v1.sql`. Small additions, each to close a gap:
1. **`memberships.request_id`.** "Not paid yet" makes no receipt, so a retry had nothing to find and would add the period twice. It also tells the backfill to leave these periods alone, and tells `void_receipt` which periods a receipt created.
2. **`receipt_counters.prefix`.** The year's first receipt fixes the prefix, so a renamed company or changed setting can't split a year's numbers.
3. **Trigger `protect_membership_payment_columns`.** Without it, a manager with money could cancel a period by editing the row directly.
4. **`cancel_reason` holds "Receipt … voided", not the owner's words.** Members can read their own periods. The typed reason stays on the receipt.
5. **Void with "also cancel"** only cancels periods that receipt created, not an older period it paid a balance on.
6. **The backfill's second run also fixes dates**, not only amounts, because "Correct current" can change the start date and with it the month.
7. The number year follows the **paid date**: a payment dated 30 March, entered on 2 April, gets a number of the old year.
