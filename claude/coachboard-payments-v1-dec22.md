# CoachBoard: Payments v1 (dojos and gyms), 22 Dec 2026

Task file for Claude Code. Work on `dev` first (coachboard-dev and the dev link), then `main`. Follow CLAUDE.md Rule #1: nothing is deleted, and every DB change is additive.

This is the small first version of `coachboard-fees-money-dec12.md`. **Build only what is in this file.** Do not run the 12 Dec SQL.

> **Decisions of 22 Dec are in this file.** Reasons and findings: `coachboard-payments-v1-step0.md`.

## Goal

A parent or member pays by UPI and sends a screenshot on WhatsApp. The owner checks the money arrived, opens the person in CoachBoard, taps **Paid** and saves. The payer gets a numbered receipt, and the owner gets a money report. Target: DSSKA using it, and paying, in January 2027.

## Decisions

| # | Decision |
|---|---|
| 1 | **One module for every company type.** Same tables, save function, Paid sheet, receipt and report for dojos, gyms and individual coaches. Only wording differs. No dojo-only payment code. |
| 2 | **Reference number is optional.** Never block or nag. Show one quiet hint: "Helps you match your bank statement". |
| 3 | If a reference is entered and was already used in this company, **warn, don't block**. |
| 4 | Modes: UPI, Cash, Card, Bank, Other. Default is UPI for India; elsewhere, the last mode this user picked. |
| 5 | Part payment is allowed. "Paying now" is pre-filled with the full amount, so anyone who doesn't take part payments can ignore it. |
| 6 | Amounts are never edited after saving. The owner voids with a reason, then enters it again. |
| 7 | No screenshot upload in v1. |
| 8 | The app records payments. It does not verify them. The Paid sheet says: "Check your UPI app or bank before saving." |

**Wording by company type** (use `memberWord()` and the existing guardian helpers):

| | Dojo | Gym / coach |
|---|---|---|
| Person | Student | Member (or the word used today) |
| Received from | Parent, if there is one | The member |
| Receipt goes to | Parent's phone, if there is one | The member's phone |
| Several people on one receipt | Siblings with the same parent phone | Same rule; normally one person |

**Not in v1:** cash held by staff, collection by staff, discounts, late fees, price list, one-off charges, calendar due dates, split modes, screenshot upload, payment gateway.

## Step 0: read-only checks (report, then stop)

1. Every column of `memberships`, and every place that writes a fee today (Paid sheet, Add Student/Member, client page, renew). Say whether siblings are saved in one call or several.
2. **Is there a paid/unpaid flag or paid date today?** Or does a membership with an amount simply count as paid? The backfill depends on this.
3. Every reader of `memberships.amount`. Mark each one "money received" or "amount due".
4. How the manager money switch is enforced in the database. New tables must use the same mechanism.
5. Where membership status is computed, and every caller.
6. How the self-training add-on stores its price. It stays as it is in v1; just report it.
7. Which PDF library the monthly report uses, and how public routes are allowed in `proxy.ts`.
8. Any difference between the dojo and gym Paid sheets. If there are two, propose how to merge them into one component.

## Step 1: SQL (run on dev; Anand runs it on Mumbai)

`supabase/migrations/20261222120000_payments_v1.sql`

```sql
begin;

alter table public.companies add column if not exists receipt_prefix  text;
alter table public.companies add column if not exists receipt_address text;

alter table public.memberships add column if not exists cancelled_at  timestamptz;
alter table public.memberships add column if not exists cancelled_by  uuid references public.profiles(id);
alter table public.memberships add column if not exists cancel_reason text;

-- One row per payment received
create table if not exists public.fee_receipts (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  receipt_no    text,                  -- null only for legacy rows
  period        text,
  seq           int,
  issued_on     date not null,
  payer_name    text,
  payer_phone   text,
  mode          text not null check (mode in ('cash','upi','card','bank','cheque','other','not_recorded')),
  mode_ref      text,                  -- optional
  total         numeric(10,2) not null check (total >= 0),
  currency      text,
  collected_by  uuid references public.profiles(id),
  share_token   text unique,
  legacy        boolean not null default false,
  voided_at     timestamptz,
  voided_by     uuid references public.profiles(id),
  void_reason   text,
  request_id    uuid,                  -- set when the Paid sheet opens; a retry returns the first receipt
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);
create unique index if not exists fee_receipts_no
  on public.fee_receipts(company_id, receipt_no) where receipt_no is not null;
create unique index if not exists fee_receipts_request
  on public.fee_receipts(company_id, request_id) where request_id is not null;
create index if not exists fee_receipts_company_day on public.fee_receipts(company_id, issued_on);
create index if not exists fee_receipts_ref
  on public.fee_receipts(company_id, mode_ref) where mode_ref is not null;

create table if not exists public.receipt_counters (
  company_id uuid not null references public.companies(id),
  period     text not null,
  last_seq   int  not null,
  primary key (company_id, period)
);

-- What each receipt paid for: one line per person per fee period
create table if not exists public.fee_payments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  receipt_id    uuid not null references public.fee_receipts(id),
  profile_id    uuid not null references public.profiles(id),
  membership_id uuid not null references public.memberships(id),
  amount        numeric(10,2) not null check (amount > 0),
  created_at    timestamptz not null default now()
);
create index if not exists fee_payments_receipt    on public.fee_payments(receipt_id);
create index if not exists fee_payments_profile    on public.fee_payments(profile_id);
create index if not exists fee_payments_membership on public.fee_payments(membership_id);

alter table public.fee_receipts     enable row level security;
alter table public.receipt_counters enable row level security;
alter table public.fee_payments     enable row level security;

commit;
```

**RLS.** Browser logins only read `fee_receipts` and `fee_payments`; every write goes through the functions in Step 1b. No insert, update or delete policy, and no rights at all on `receipt_counters`. Read rules use `get_my_role()`, `get_my_company_id()` and the money switch, plus the restrictive `iso <table> active` (`is_active_login()`) and `iso <table> fees` (`my_fees_on()`) rules.

"Partner" and "manager" are the same login (role `partner`). Super admin can do what the owner can.

| | Owner | Manager with money | Manager without money | Sensei / coach, student / client |
|---|---|---|---|---|
| Receipts and payments: read | all | all | only ones they entered today | none |
| Record a new fee | yes | with the members switch | with the members switch | none |
| Collect a balance | yes | with the members switch | no (sees no balances) | none |
| Void | yes | no | no | none |

An individual coach is the owner of their own company, so they get the owner column.

### Step 1b: functions

**`record_payment(payload jsonb)`** does everything in one transaction, so a half-saved payment can't happen.

- Security definer with a fixed `search_path`. It checks active login, role, company, `staff_can('members')` and `my_fees_on()` itself; paying a balance also needs `staff_can('money')`.
- Revoke every new function from `public` and `anon`; grant to `authenticated` only.
- `request_id` is unique per company. A retry with the same id returns the first receipt, only ever from the caller's own company.
- One currency per receipt: lines in different currencies are refused.
- The number period (`26-27`) is worked out by its own small function, so it can be tested with any date.
- Each line is one of:
  - **new period**: creates the membership, then the payment line
  - **existing period**: pays a balance on a membership that already exists
- Checks on the server: every person and membership belongs to the caller's company, amount is above 0, and no line pays more than is due.
- Locks the membership row when paying a balance, so two people can't both pay the same balance.
- The total is worked out from the lines, not taken from the screen.
- Receipt number: `DSSKA/26-27/0001`. India restarts each April; other countries each January. The counter row lock prevents duplicates.
- Returns `receipt_id`, `receipt_no` and `share_token` (24 random URL-safe characters).
- **Not paid yet**: if a period is added with nothing paid, create the membership only, with no receipt. The full amount shows as due.

**`check_payment_ref(ref text)`** returns only the receipt number and date of an earlier, non-void match in the caller's company. Security definer with a fixed `search_path`, because a manager without money can't see other receipts. No amounts or names. Compare in upper case with spaces removed, and save the reference the same way.

**`void_receipt(receipt_id, reason, cancel_period)`** marks the receipt void, and optionally cancels a period that has no other valid payment. Owner and super admin only; security definer, with its own checks.

All fee writes go through these functions. No other code writes a fee.

### Step 1c: existing payments

For each existing membership that counts as **paid** (per Step 0.2), add one legacy receipt (`legacy = true`, no number, mode `not_recorded`) and one payment line.

- Date: the period's `start_date` (there is no paid date today, and revenue uses `start_date`). Only rows with `amount_paid` above 0.
- Legacy rows show "Before receipts" and the period, never "Paid on".
- Take a **cutoff time** as a parameter, and only touch memberships created before it. Otherwise a new "Not paid yet" fee would be marked paid.
- Dry run first. Monthly revenue per company and currency must match before and after, to the rupee.
- The second run also lists legacy receipts whose amount no longer matches the membership (corrected in the old app between the runs) and brings them in line.
- Safe to run twice. On Mumbai, run it once before the app deploy and again straight after, with the deploy time as the cutoff.

## Step 2: Paid sheet

One shared component, opened from the home "Fees to collect" list, the member list and the person's page.

1. Person, plan and amount, pre-filled from last time as today.
2. **Paying now**: pre-filled with the full amount. If lowered: "₹1,500 stays due".
3. **Paid on**: today by default, past dates allowed, no future dates. Use the company's local date, not UTC.
4. **Mode** chips.
5. **Reference no. (optional)**, shown for every mode except Cash.
6. The line from decision 8, in small text.
7. **Save payment**: always visible without scrolling. Disable it after the first tap so a double tap can't save twice.

If the reference was used before, show: "This reference is already on receipt DSSKA/26-27/0031 (4 Jan). Save anyway?"

Add Student/Member uses the same payment fields, plus **Not paid yet**.

"Fees to collect" also lists balances: "₹1,500 balance · Jan–Mar". Tapping one opens the sheet with only that balance. A part-paid person's status still follows the period dates, with a small "Balance" tag.

## Step 3: Receipt

- Shows: logo, name and address of the dojo or gym, receipt number, date, received from, one line per person with the period, total, mode, reference if entered, and balance due if any. Footer: "Payment receipt".
- **Send on WhatsApp**: opens wa.me with "Receipt DSSKA/26-27/0042 · ₹4,500 received for Aarav (Jan–Mar). View: <link>".
- **Download PDF**, using the existing library.
- Public page `/r/[token]`: no login, read on the server by token only, `noindex`. Do not show phone numbers. A void receipt shows VOID.
- Settings (owner): receipt prefix and address; `protect_company_columns` must allow these two and check the prefix lock. The prefix locks after the first receipt of the year.

## Step 4: Void and payment history

- **Payment history** on the person's page: date, amount, mode, reference, receipt number. Void ones are struck through with the reason.
- **Void** (owner): reason required. If the receipt created the period, ask "Also cancel Jan–Mar?" (ticked). Voided money leaves all totals.
- Cancelled periods are ignored everywhere status is worked out, so status falls back to the previous period.
- Block amount edits on a period that has a payment: "Void the receipt and enter it again".

## Step 5: Money report

A **Money** page for owner, partner and managers with money. Pick a month (default this month) or a date range.

1. **Received**: total, number of payments, split by mode.
2. **Still due**: balances, plus people whose period has ended and who haven't renewed, at their last amount. Keep the two as separate lines. Leave out archived and on-hold people.
3. **Payment list**: date, name, period, amount, mode, reference, receipt number. Search by name or reference. Filter: "No reference".
4. **Download CSV** of the list, to match against a bank statement. Prefix any text cell starting with `=`, `+`, `-` or `@` with an apostrophe.

- Show currencies separately, never added together.
- Received includes payments from people archived later, on the home page and in the monthly report too.
- For dojos the page says "Grading exam fees are not included". Exam fees keep their "Fee paid" tick and stay out of receipts in v1.
- New page: add it to `PAGE_PERMISSIONS` in `proxy.ts` with the `money` switch.
- The existing monthly report uses the same helper for Received and Still due. The two must never show different numbers.
- The revenue page reads non-void receipts by `issued_on`.

**Usage check (Super Admin):** on each company row, "Payments (30 days): 24 · with reference: 9". Counts only, no amounts. This shows whether people use the reference before anything more is built on it.

## Build order

0. Dev regression logins (#114): fixed 22 Dec 2026. Run `npm run test:regression` once before any change and keep the result as the baseline.
1. Step 0 report, then stop for Anand's OK.
2. PR 1a: safe delete (code only). **Live on `main` before the SQL or backfill runs on Mumbai.**
   PR 1b: SQL, functions and backfill dry run. Smoke tests must block `record_payment` and `void_receipt`.
3. PR 2: Paid sheet **and** the revenue switch. These ship together.
4. PR 3: receipt.
5. PR 4: void and history.
6. PR 5: money report and usage counts.

On Mumbai: PR 1a live, then SQL and backfill run 1, then the app, then backfill run 2 with the deploy time as the cutoff.

Release to DSSKA after PR 4 at the earliest, so a mistake can be corrected.

## Tests (dev link; run every line on both QA Dojo and QA Gym)

- Full UPI payment with no reference saves with no warning.
- Same reference used twice (once in lower case with spaces) → warning, and "Save anyway" works.
- The same reference in another company → no warning.
- Pay ₹3,000 of ₹4,500 → ₹1,500 due. Pay the rest → second receipt, nothing due. Paying more than is due is refused.
- "Not paid yet" → full amount due, no receipt, and re-running the backfill doesn't mark it paid.
- Two phones save at once → two different receipt numbers. Double tap on Save → one payment.
- The number period function gives `26-27` for 31 Mar 2027 and `27-28` for 1 Apr 2027 (tested directly: the sheet takes no future dates).
- A retry with the same `request_id` → the same receipt; the same id in another company → that company's receipt is never returned.
- Payment saved at 12:30 am IST carries the right date.
- Void → totals drop, balance returns, public page shows VOID.
- Manager without money: a direct API read of others' receipts returns nothing, and a direct void fails.
- Coach/sensei: a direct read of receipts returns nothing.
- Dojo: two siblings on one sheet → one receipt, two lines, sent to the parent.
- Gym: receipt says "Member", goes to the member's own phone, and has no parent wording.
- Money page, monthly report and revenue page show the same Received total.
- Revenue before and after the backfill matches to the rupee.
- `npm run test:smoke` and `npm run test:regression` pass.

## Docs to update

- `ROADMAP.md`: add "Payments v1" with the next free number and tick each PR.
- `CLAUDE.md`: "Every fee write goes through `record_payment`. Money received = non-void receipts. Never edit an amount: void and re-enter. The payment module is shared by all company types."

## Later (from the 12 Dec file, only when a customer asks)

Screenshot upload, discounts, admission and uniform charges, collection by staff, cash handover, late fees, calendar due dates.
