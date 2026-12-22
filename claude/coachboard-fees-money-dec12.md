# CoachBoard: Money control (receipts, voids, cash collection, fee structures), 12 Dec 2026

Task file for Claude Code. Work on `dev` first (coachboard-dev and the dev link), then `main`. Follow CLAUDE.md Rule #1 (nothing is deleted): every DB change is **additive**. Built for **all company types** (gyms use the same fee screens). Test on QA Dojo first.

> **22 Dec 2026: do not build from this file yet.** Build `coachboard-payments-v1-dec22.md` first. This file is the backlog for later phases. Its Step 1 SQL must be rewritten before use, because v1 already creates `fee_receipts`, `receipt_counters` and `fee_payments` (without `charge_id`, and with `membership_id` required).

**All SQL for all six phases is in one migration (Step 1).** Anand runs it once at the computer. After that, Phases 2 to 6 are code-only and can be run from the phone.

> **Before building, read `claude/coachboard-fees-money-step0.md`** (Step 0 findings of 13 Dec and the decisions that change this file).

## Why

Feature-gap review of the dojo build (12 Dec). Four money gaps would stop a bigger dojo from trusting the app:
1. **Cash reconciliation.** Managers collect money, and some can't see amounts. The owner has no view of who collected what (cash or UPI), or how much cash is still with staff.
2. **Fee void and audit.** A wrong fee entry is silently edited. There's no record of who changed what, or why.
3. **Receipts.** Indian parents expect a numbered receipt on WhatsApp. (Also raised 11 Dec as an idea.)
4. **Fee structures.**
   - Today a fee is a period counted from its start date, and the amount is copied from last time.
   - Dojos also need fees due on a fixed day each month, one-off charges (admission, uniform, grading, tournament), discounts, partial payments and late fees.

## Decisions (defaults below; Anand changes any he disagrees with before building)

| # | Decision | Default |
|---|---|---|
| D1 | One receipt per **family payment** | Siblings paid together on one sheet get **one receipt number**, with a line per child. |
| D2 | Receipt numbering | Per school, sequential, never reused. India resets each financial year (Apr to Mar), e.g. `DSSKA/26-27/0001`. Other countries reset each calendar year, e.g. `ZEN/2026/0001`. A voided number stays, marked VOID. |
| D3 | Who can void | **Owner**: any receipt, any date, reason required. **Manager**: only receipts they issued, same day, reason required. Senseis: never. |
| D4 | A manager without the money switch | Can see **only receipts they issued themselves, today**, and their own "My collection today" total. They never see school totals or other people's receipts. (It's cash they're holding; they need to know what to hand over.) |
| D5 | Editing money | Receipt and payment amounts are **never edited**: void and re-issue. Fee periods (dates or plan) can be edited by the owner, and every edit is logged. |
| D6 | Partial payment | Allowed. The fee period starts anyway, and the balance shows as due. |
| D7 | Fee cycle | Set per school by **Super Admin** during setup: "From start date" (today's behaviour, the default) or "Calendar month, due on day N". |
| D8 | Late fee | Never charged automatically. It's suggested on the Paid sheet (ticked, can be unticked) when paying after the due day plus grace days. |
| D9 | Receipt is not a tax invoice | No GST fields. The footer reads "Payment receipt". |

## Step 0: read-only checks (stop and report if anything differs)

1. The `memberships` table: every column. Report how a fee record is saved today: the Paid sheet on the home screen, Add Student, the client page and renew. Report each place's call (route or direct insert), and whether siblings are saved in one call or several.
2. How the **money switch** for managers is enforced in the database today (RLS, a view, a column-level grant or a helper function). Report it. The new tables must use the **same mechanism**.
3. Every reader of `memberships.amount`: revenue page, monthly report, Super Admin, home "Fees to collect" totals, CSV or PDF. For each, mark whether it is **money in** (switch to receipts) or **amount due** (keep it on memberships).
4. Where membership status (Active / Expiring / Expired / On hold) is computed, and every caller. Report it as for the on-hold build; `memberStatus` in `lib/holds.ts` may now be the single entry point.
5. The grading exam tables: the exam table name, where the per-student "Fee paid" tick is stored, and the fee or fee-per-belt fields.
6. Which PDF library the monthly report uses and where (`lib/…`). Receipts reuse it.
7. Middleware: how public routes are allowed (login pages, branded slug). A new public route `/r/[token]` will be added.
8. Where the WhatsApp fee reminder text is built, and where the UPI ID line is added.

## Step 1: SQL (one migration; run on dev, then Anand runs it on Mumbai)

`supabase/migrations/20261212120000_money_control.sql`

```sql
begin;

-- School settings
alter table public.companies add column if not exists receipt_prefix        text;      -- e.g. 'DSSKA'; empty = first 5 letters of slug, upper case
alter table public.companies add column if not exists receipt_address       text;      -- printed under the school name
alter table public.companies add column if not exists fee_cycle             text not null default 'from_start'
  check (fee_cycle in ('from_start','calendar'));
alter table public.companies add column if not exists fee_due_day           int  check (fee_due_day between 1 and 28);
alter table public.companies add column if not exists first_month_rule      text not null default 'full'
  check (first_month_rule in ('full','prorata','next_month'));
alter table public.companies add column if not exists late_fee_amount       numeric(10,2);
alter table public.companies add column if not exists late_fee_grace_days   int;

-- School price list: plans and one-off charges
create table if not exists public.fee_items (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  kind            text not null check (kind in ('plan','charge')),
  plan_months     int  check (plan_months in (1,3,6,12)),
  charge_type     text check (charge_type in ('admission','uniform','grading','tournament','other')),
  label           text not null,
  default_amount  numeric(10,2) not null check (default_amount >= 0),
  currency        text,
  sort_order      int not null default 0,
  archived_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists fee_items_company on public.fee_items(company_id);

-- Standing discount per student (sibling, staff child, scholarship)
alter table public.profiles add column if not exists discount_type   text check (discount_type in ('percent','amount'));
alter table public.profiles add column if not exists discount_value  numeric(10,2);
alter table public.profiles add column if not exists discount_reason text;

-- Fee periods: list price, discount, cancel (never delete)
alter table public.memberships add column if not exists list_amount      numeric(10,2);
alter table public.memberships add column if not exists discount_amount  numeric(10,2) not null default 0;
alter table public.memberships add column if not exists discount_reason  text;
alter table public.memberships add column if not exists cancelled_at     timestamptz;
alter table public.memberships add column if not exists cancelled_by     uuid references public.profiles(id);
alter table public.memberships add column if not exists cancel_reason    text;

-- One-off charges owed by a student
create table if not exists public.fee_charges (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id),
  profile_id       uuid not null references public.profiles(id),
  fee_item_id      uuid references public.fee_items(id),
  charge_type      text not null check (charge_type in ('admission','uniform','grading','tournament','late_fee','other')),
  label            text not null,
  amount           numeric(10,2) not null check (amount >= 0),   -- after discount
  discount_amount  numeric(10,2) not null default 0,
  currency         text,
  due_on           date,
  grading_exam_id  uuid,          -- exam id (table name per Step 0.5; FK added there if safe)
  cancelled_at     timestamptz,
  cancelled_by     uuid references public.profiles(id),
  cancel_reason    text,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now()
);
create index if not exists fee_charges_company on public.fee_charges(company_id);
create index if not exists fee_charges_profile on public.fee_charges(profile_id);

-- Receipts (money in). One per payment event; can hold several children.
create table if not exists public.fee_receipts (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  receipt_no    text,                     -- null only for legacy rows
  period        text,                     -- '26-27' or '2026'
  seq           int,
  issued_on     date not null,
  payer_name    text,
  payer_phone   text,
  mode          text not null check (mode in ('cash','upi','card','bank','cheque','other','not_recorded')),
  mode_ref      text,                     -- UPI ref / cheque no
  total         numeric(10,2) not null check (total >= 0),
  currency      text,
  collected_by  uuid references public.profiles(id),
  share_token   text unique,
  legacy        boolean not null default false,
  voided_at     timestamptz,
  voided_by     uuid references public.profiles(id),
  void_reason   text,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);
create unique index if not exists fee_receipts_no on public.fee_receipts(company_id, receipt_no) where receipt_no is not null;
create index if not exists fee_receipts_company_day on public.fee_receipts(company_id, issued_on);

create table if not exists public.receipt_counters (
  company_id  uuid not null references public.companies(id),
  period      text not null,
  last_seq    int  not null,
  primary key (company_id, period)
);

-- Receipt lines: what each rupee paid for
create table if not exists public.fee_payments (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  receipt_id     uuid not null references public.fee_receipts(id),
  profile_id     uuid not null references public.profiles(id),
  membership_id  uuid references public.memberships(id),
  charge_id      uuid references public.fee_charges(id),
  amount         numeric(10,2) not null check (amount > 0),
  created_at     timestamptz not null default now(),
  check (membership_id is not null or charge_id is not null)
);
create index if not exists fee_payments_receipt on public.fee_payments(receipt_id);
create index if not exists fee_payments_profile on public.fee_payments(profile_id);
create index if not exists fee_payments_membership on public.fee_payments(membership_id);

-- Cash handed by staff to the owner
create table if not exists public.cash_handovers (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  from_user    uuid not null references public.profiles(id),
  amount       numeric(10,2) not null check (amount > 0),
  currency     text,
  handed_on    date not null,
  note         text,
  voided_at    timestamptz,
  voided_by    uuid references public.profiles(id),
  void_reason  text,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index if not exists cash_handovers_company on public.cash_handovers(company_id);

-- Who changed what
create table if not exists public.fee_audit (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  table_name  text not null,
  row_id      uuid not null,
  action      text not null check (action in ('edit','void','cancel','restore')),
  changes     jsonb,          -- {"end_date": ["2027-01-31","2027-02-28"], ...}
  reason      text,
  done_by     uuid references public.profiles(id),
  done_at     timestamptz not null default now()
);
create index if not exists fee_audit_company on public.fee_audit(company_id, done_at desc);

alter table public.fee_items       enable row level security;
alter table public.fee_charges     enable row level security;
alter table public.fee_receipts    enable row level security;
alter table public.receipt_counters enable row level security;
alter table public.fee_payments    enable row level security;
alter table public.cash_handovers  enable row level security;
alter table public.fee_audit       enable row level security;

commit;
```

**RLS** (the usual silent-save trap: write all of select, insert and update explicitly, using `get_my_role()` / `get_my_company_id()` and the money-switch mechanism from Step 0.2). **No delete policy on any of them** (Rule #1).

| Table | Owner | Manager with money | Manager without money | Sensei | Student |
|---|---|---|---|---|---|
| fee_items | all | read; write if "Add and edit members" is on | read labels (amounts hidden per 0.2) | none | none |
| fee_charges, fee_payments | all | read and insert if "Add and edit members" is on | insert; read own receipts' lines, today only | none | none |
| fee_receipts | all | read and insert; update (void) own, same day | insert; read own, today only; void own, same day | none | none |
| receipt_counters | via `record_payment` only | same | same | none | none |
| cash_handovers | all | read | read own | none | none |
| fee_audit | read and insert | insert | insert | none | none |

The void rules (D3) must be enforced in the update policy, not just hidden on screen.

### Step 1b: `record_payment` function (same migration or the next one)

A Postgres function `public.record_payment(payload jsonb)` with **security invoker** (so RLS applies). It does all of this in **one transaction**, so a half-saved fee can't happen:
1. Gets the next number: `insert into receipt_counters … on conflict (company_id, period) do update set last_seq = receipt_counters.last_seq + 1 returning last_seq`. The row lock makes it safe if two people save at once.
2. Builds `receipt_no` = `prefix/period/0001` (4 digits, more after 9999).
3. Inserts the `fee_receipts` row with `share_token` = 24 random URL-safe characters.
4. For each child in the payload: creates the new `memberships` period (if a plan is being paid), and any `fee_charges` (late fee, or a charge added on the sheet), then inserts the `fee_payments` lines.
5. Returns `{receipt_id, receipt_no, share_token}`.

Every Paid / Add Student / Renew save found in Step 0.1 is switched to this function. There must be no other place that writes a fee.

### Step 1c: legacy backfill (separate migration, after Step 0.1 shows the column names)

For every existing `memberships` row with amount > 0 and no `fee_payments` line, insert one `fee_receipts` row with `legacy = true`, `receipt_no = null`, `mode = 'not_recorded'`, `issued_on` = the membership's created date, total = amount and the same currency. Then insert one `fee_payments` line linked to that membership. Run it as a dry run first and paste the counts (memberships, receipts to insert, total ₹ per currency). Revenue before and after must match **to the rupee** per currency and month.

## Step 2: helpers in `lib/fees.ts`

- `balanceFor(membershipOrCharge, payments)`: due minus paid. Lines on voided receipts and cancelled items are ignored.
- `studentBalance(profileId)`: all open balances (periods and charges).
- `applyDiscount(listAmount, profile)`: uses the standing discount and returns `{list, discount, final, reason}`.
- `periodFor(company, startDate, planMonths)`:
  - In `from_start` mode, it works as today.
  - In `calendar` mode, the period is the 1st of the month to the last day of month N.
  - A mid-month first period follows `first_month_rule`:
    - `full`: the whole month at the full price.
    - `prorata`: the remaining days ÷ days in the month × the monthly price, rounded to ₹10.
    - `next_month`: free until month end, and the paid period starts on the 1st of next month.
- `nextDueOn(membership, company)`:
  - In `from_start` mode, it's the end date plus 1 (today's behaviour).
  - In `calendar` mode, it's day `fee_due_day` of the month after the period ends.
- `memberStatus(...)`: in calendar mode, Expiring = within 7 days of `nextDueOn` and Expired = past `nextDueOn`. On hold still wins. Cancelled periods are ignored.
- `lateFeeFor(company, membership, paidOn)`: returns the amount if `paidOn > nextDueOn + grace`, else 0.
- `receiptPeriod(company, date)`: '26-27' (India, Apr to Mar) or '2026'.
- `scripts/check-fees.ts`. Cases:
  - partial then full payment
  - 10% sibling discount with ₹10 rounding
  - calendar period started on 17 Feb under each first-month rule, in a leap year and not
  - due day 5 → status on 31 Jan, 3 Feb, 6 Feb
  - late fee inside and outside grace
  - the FY boundary: 31 Mar → `25-26`, 1 Apr → `26-27`
  - a voided receipt drops out of the balance

  Paste the output in the PR.

## Phase 2: Paid sheet (mode, partial, discount)

The existing Paid sheet (home "Fees to collect", student list, client page) gains:
- **Mode**: Cash / UPI / Card / Bank / Cheque / Other, as chips. The default is the last mode this staff member used. There's an optional ref field (UPI ref, cheque no).
- **Per child**:
  - The plan, from `fee_items` (falling back to last time's plan, as today).
  - **List price → discount → amount due**, with the standing discount pre-filled and editable.
  - Then **Paying now**, which defaults to the amount due and can be lowered (partial). If lowered, a line shows "Balance ₹500 stays due".
- **Late fee** line (calendar mode, when it applies): ticked, can be unticked.
- **Open charges** for that child (uniform, admission…) are listed with tick boxes, so they're paid on the same receipt.
- The total at the bottom. Save calls `record_payment` and goes straight to the **receipt screen** (Phase 3).
- Managers without money: the amounts are pre-filled as today. Per D4, they see only this receipt's total after saving.

**Fees to collect** now also lists **balances** ("₹500 balance · Dec fee") and open charges, grouped by parent as today.

## Phase 3: Receipts

**Receipt screen** (after save, and from the student's fee history):
- School logo and name, `receipt_address`, **Receipt No. DSSKA/26-27/0042**, date.
- Received from (parent name, phone). One line per child per item: "Aarav · Karate fee · Jan–Mar 2027 · ₹4,500", including discount and late fee lines.
- Total, mode and ref, **Received by** (staff name), and "Balance due ₹500" if any.
- A large red **VOID** stamp, with the reason, if voided.

**Buttons:**
- **Send on WhatsApp**: opens wa.me to the parent with a short text (Namaste in India): "Receipt DSSKA/26-27/0042 · ₹4,500 received for Aarav (Jan–Mar). View: https://dsska.getcoachboard.com/r/<token>".
- **Share PDF**: uses `navigator.share({files})` where supported (Android Chrome), otherwise downloads. Use the PDF library from Step 0.6.
- **Download PDF**.

**Public receipt page** `app/r/[token]/page.tsx`:
- No login. It reads by `share_token` on the server only (service key, never sent to the browser) and allow-lists the route in middleware.
- It shows the receipt as above and nothing else (no student ID, no other fees).
- A voided receipt shows VOID. An unknown token shows a plain "Receipt not found".

**Settings → Receipts** (owner): prefix, address and a preview. The prefix can't be changed after the first receipt of the period (it's grey, with a note).

## Phase 4: Void, cancel, audit

- **Void receipt** (receipt screen ⋯):
  - A reason is required. D3 rules apply (also enforced by RLS).
  - Sets `voided_*`, which removes it from totals and balances, and writes `fee_audit`.
  - If that receipt created a fee period that has no other payment: "Also cancel the period Jan–Mar 2027?" (ticked). It sets `memberships.cancelled_*` and student status falls back to the previous period.
- **Cancel charge** (open charge, no payment): owner and managers with "Add and edit members". Needs a reason and writes an audit row.
- **Edit fee period** (owner only): dates or plan. Writes an audit row with old → new. Amount changes on a paid period are blocked, with the message "Void the receipt and re-issue".
- **Student page → Fee history**: receipts with number, mode and staff. Voided ones are struck through, with "Voided by Anand · wrong amount". Balances and open charges are shown at the top.
- **Settings → Fee changes log** (owner): the last 90 days of `fee_audit`, readable ("Ravi voided DSSKA/26-27/0040 · ₹1,500 · 'entered twice' · 12 Dec 6:40 pm"), with a filter by staff.

## Phase 5: Collections and cash with staff

New page **Collections** (⋯ Manage menu). Owner and managers with money see it in full; others see D4's view only.
- Pick a date (default today) or a range (this week, this month).
- **By staff**: name, number of receipts, Cash, UPI, Other and Total, with voids shown as a count. Tap a row to see that person's receipts.
- **Cash with staff** (all time, per person): cash collected − cash handed over, e.g. "Ravi holds ₹6,500 (last handover 9 Dec)".
- **Received cash** button (owner only): pick a person, the amount (prefilled with what they hold, editable) and a note, then save to `cash_handovers`. Voidable by the owner, with a reason.

Also:
- **Owner home**: one line under Fees to collect: "Today ₹8,200 collected · ₹6,500 cash with staff →".
- **Manager without money** (home): "My collection today: 4 receipts · ₹6,000 cash · ₹2,000 UPI".
- **Monthly report** (fee section, existing switch rules): collected by mode, by staff, discounts given, late fees, voids (count and ₹), and balances outstanding at month end.
- **Revenue page**: money in comes from non-void receipts by `issued_on` (legacy included), per Step 0.3. Amount due stays on memberships.

## Phase 6: Fee setup (price list, charges, discounts, calendar cycle)

- **Settings → Fees** (owner; managers with "Add and edit members" can view):
  - **Plans**: 1 / 3 / 6 / 12 months, each with a price. Optional per currency if the school has more than one.
  - **Charges**: Admission, Uniform/Gi, Grading, Tournament, Other, each with a default amount.
  - Archive, never delete. The Paid sheet and Add Student use these prices; the amount stays editable per student, as today.
- **Add Student**: tick **Admission fee** (pre-ticked if an Admission item exists) and optionally **Uniform**. These create `fee_charges`, and can be paid on the same receipt.
- **Student profile → Discount**: percent or amount, plus a reason (Sibling / Staff child / Scholarship / Other). Owner and managers with "Add and edit members". Shown as a chip on the fee section.
- **Add charge** on the student page ⋯: pick an item, the amount and due date. It shows in Fees to collect.
- **Grading link**:
  - When students are listed for an exam with a fee, a `grading` charge is created per student (fee per belt, if set). Removing a student from the exam cancels the unpaid charge.
  - On exam day, **Fee paid** opens a mini Paid sheet (mode, prefilled amount), which issues a receipt.
  - The old tick still shows ✓ for exams before this build.
  - Cancelled exam → unpaid charges are cancelled. Paid ones get a note: "Exam cancelled · refund outside the app".
- **Super Admin → company → Fees**:
  - `fee_cycle`, `fee_due_day` (default 5 when calendar is chosen), `first_month_rule`, late fee amount and grace days.
  - Switching an existing school to calendar mode: existing periods keep their dates, and the **next** payment snaps to calendar months. A confirm sheet says so.
  - Add these to **Copy setup from** (they are settings). Price list items are copied only into a school that has none, same rule as belts.
- **Reminders**: the WhatsApp fee reminder uses `nextDueOn` and adds the balance if partial: "₹500 balance pending for Dec".

## Do not change

- The money switch meaning: no school totals for managers without it (D4 is the only addition).
- The hold logic and the belt clock. The `memberStatus` precedence is On hold > calendar or from-start status.
- Past exam results.
- Plan options 1 / 3 / 6 / 12 months.
- Any amount on existing memberships: the backfill only adds receipt rows.

## Build order and PRs

1. Step 0 report, then the Step 1 SQL on dev, then Step 1b function, then Step 1c dry run → Anand runs on Mumbai.
2. Phase 2 (Paid sheet on `record_payment`) together with the revenue switch. These must ship together.
3. Phase 3 receipts.
4. Phase 4 void, cancel and audit.
5. Phase 5 collections and cash.
6. Phase 6 fee setup and calendar cycle. Calendar cycle comes last, since it touches status and reminders.

## Roadmap / CLAUDE.md

- `ROADMAP.md`: next free numbers. "Receipts + payment mode + partial payments", "Void and fee audit log", "Collections and cash with staff", "Fee price list, charges, discounts, calendar fee cycle". Tick each with its PR.
- `CLAUDE.md` conventions:
  - "Money in = non-void `fee_receipts` / `fee_payments`. Amount due = non-cancelled `memberships` + `fee_charges`."
  - "Every fee write goes through `record_payment`. Never edit an amount: void and re-issue."
  - "Status and reminders always use `nextDueOn` / `memberStatus`."
  - "Receipt numbers are per school per period and never reused."

## Test checklist (dev link, QA Dojo + QA Gym)

**Receipts and Paid sheet**
- Pay one student by cash → receipt `QADOJ/26-27/0001`, PDF opens, WhatsApp text has the link, and the link opens without login.
- Two siblings on one sheet → one receipt, two lines, one number.
- Two people saving at the same moment (two phones) → numbers 0002 and 0003, no duplicate.
- Partial ₹3,000 of ₹4,500 → balance ₹1,500 on Fees to collect and the student page; pay the rest → a second receipt, balance 0.
- Standing 10% sibling discount → pre-filled, editable, shown on the receipt.
- Date set to 1 Apr 2027 (`issued_on`) → number restarts at `/27-28/0001`.

**Void and audit**
- Manager voids own receipt the same day → allowed. Tries yesterday's → blocked on screen **and** a direct API update fails (RLS).
- Owner voids → VOID on the receipt, public page and PDF. Totals drop. The period is cancelled if chosen, and status falls back.
- Edit an end date (owner) → audit row with old → new. Editing the amount of a paid period is blocked.
- Fee changes log shows all of the above with names and reasons.

**Collections**
- Ravi collects 2 cash and 1 UPI → Collections shows the split. Cash with Ravi = cash total.
- Owner records "Received ₹X from Ravi" → cash with Ravi drops. Voiding the handover → it goes back up.
- Manager without money: sees only own receipts today and "My collection today". Yesterday's receipt or school totals → not visible, including via direct API.
- Sensei: no fee screens; a direct select on `fee_receipts` returns nothing.

**Fee setup**
- Price list → Add Student uses it; admission ticked → charge created and paid on the same receipt.
- Calendar mode, due day 5:
  - Joined 17 Feb under each first-month rule → correct period and amount.
  - Status Active on 28 Feb, Expiring on 3 Mar, Expired on 6 Mar.
  - The reminder goes out in the right window.
- Paying on 10 Mar → late fee suggested and can be unticked. Paying on 4 Mar → no late fee.
- Grading exam with fee:
  - Listing a student creates a charge. Fee paid on exam day issues a receipt.
  - Removing an unpaid student cancels the charge. Cancelling the exam cancels unpaid charges.

**Legacy and regression**
- After the backfill, revenue per month and currency equals pre-build figures to the rupee. Legacy rows show "Before receipts" and no number.
- QA Gym: the same Paid sheet, receipts and revenue work for gym members.
- `npm run test:smoke` and `npm run test:regression` pass on the dev link.
