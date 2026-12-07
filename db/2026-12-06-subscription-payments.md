# 6 Dec 2026 — CoachBoard subscription payments

1. Run in: **Dev** — project `nnxrmaiinbmxfwzefbwx`
   SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
2. After testing on the dev link, run in: **Mumbai (prod)** — project `nptxjfvkqjuekgkspemu`
   SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new

Check the project ref in the address bar before running.

## What it is

What a gym / dojo / individual coach has paid CoachBoard, and for which period (Anand, 6 Dec: "I will enter
details of what they paid and they see that view too as read only. And the duration for which payment has been made").

| Who | Can |
|---|---|
| Super admin | read, add, edit, void (Super Admin → Companies → Edit → **CoachBoard payments**) |
| Owner (`company_admin`), partner | read their own gym's payments (`/company/billing`, from the CoachBoard Plan card) |
| Coach / sensei, client, logged out | nothing |

A wrong entry is **voided** (`voided_at` / `voided_by`), never deleted (CLAUDE.md Rule #1): voided rows are hidden
from the gym and shown struck through to super admin. One new table; nothing existing is changed, dropped or deleted.

## Step 1

```sql
begin;

create table if not exists public.subscription_payments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  amount        numeric(12, 2) not null check (amount > 0),
  currency      text not null default 'INR' check (currency in ('INR', 'AED', 'USD', 'CAD')),
  paid_on       date not null,
  period_start  date not null,
  period_end    date not null,
  method        text check (method is null or method in ('upi', 'bank', 'cash', 'card', 'cheque', 'other')),
  reference     text check (reference is null or length(reference) <= 80),
  note          text check (note is null or length(note) <= 300),   -- the gym sees it too
  created_by    uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  voided_at     timestamptz,                                        -- entered by mistake: hidden, kept
  voided_by     uuid references public.profiles(id) on delete set null,
  check (period_end >= period_start)
);
create index if not exists subscription_payments_company_idx
  on public.subscription_payments (company_id, period_start desc);

alter table public.subscription_payments enable row level security;

-- Read: super admin all; the gym's owner / partners their own
create policy "iso subscription_payments select" on public.subscription_payments for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())));
-- Write: super admin only
create policy "iso subscription_payments insert" on public.subscription_payments for insert to authenticated
  with check ((select public.get_my_role()) = 'super_admin');
create policy "iso subscription_payments update" on public.subscription_payments for update to authenticated
  using ((select public.get_my_role()) = 'super_admin')
  with check ((select public.get_my_role()) = 'super_admin');
create policy "iso subscription_payments delete" on public.subscription_payments for delete to authenticated
  using (false);
-- Archived logins get nothing (same as every other table)
create policy "iso subscription_payments active" on public.subscription_payments as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));

revoke all on public.subscription_payments from anon, authenticated;
grant select, insert, update on public.subscription_payments to authenticated;

commit;
```

The app works before and after this runs: until the table exists the Payments box in Super Admin says
"not set up yet" and the gym's Payments page says the same.

## Step 2 — checks

```sql
-- a) RLS on
select relname, relrowsecurity from pg_class where oid = 'public.subscription_payments'::regclass;   -- true

-- b) Five rules (four + active)
select policyname, cmd, roles from pg_policies
where schemaname = 'public' and tablename = 'subscription_payments' order by policyname;           -- 5 rows, {authenticated}

-- c) Grants: authenticated INSERT, SELECT, UPDATE only; anon nothing
select grantee, string_agg(privilege_type, ', ' order by privilege_type) from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'subscription_payments' and grantee in ('anon', 'authenticated')
group by grantee;                                                                                   -- authenticated: INSERT, SELECT, UPDATE
```

## Test (dev link)

1. Super admin → Companies → QA Gym → Edit → **CoachBoard payments** → + Add payment: ₹4,000, UPI, 3 months →
   Save. Leave "Update the subscription" ticked: the company's Trial End becomes the period's last day,
   Subscription (not trial), active.
2. Log in as the QA Gym owner: the CoachBoard Plan card shows "Paid until …" → tap it → `/company/billing` lists
   the payment with "3 months", the method and the note. No edit buttons.
3. Partner: same page. Coach: `/company/billing` sends them to `/coach` (proxy).
4. Back as super admin: **Void** the payment → it disappears from the owner's page (super admin still sees it struck
   through, with **Restore**).

## Undo

No undo SQL is written here (CLAUDE.md Rule #1). Removing the table needs Anand's explicit approval.

## Run log

- Dev: ✅ Step 1 run by Anand 6 Dec
- Mumbai: ✅ Step 1 run by Anand 7 Dec; check b) 5 rules confirmed
