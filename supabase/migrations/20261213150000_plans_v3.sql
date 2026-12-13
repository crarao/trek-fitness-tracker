-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
-- Needs 20261213090000_plans_tiers.sql first (run it before this one on Mumbai).
--
-- 13 Dec 2026 — Plans v3 (claude/coachboard-plans-tiers-dec13.md v3): one Solo plan and one Dojo plan, +25-student
-- packs, a sensei limit, a per-school pack price. Replaces the Basic / Pro and S / M / L plans of v2.
--
-- What it does (additive only — no DROP, no DELETE, no TRUNCATE; CLAUDE.md Rule #1):
--   * companies.sensei_limit (null = no limit). Solo plan = 1, Dojo = no limit. Turned-off senseis don't count.
--     Trigger enforce_sensei_limit refuses ADDING or TURNING ON a coach / sensei past it (for everyone, also the
--     server key). Senseis already over the limit are never turned off.
--   * company_plans.addon_price_agreed_paise (a school's own price per pack; null = the plan's).
--     From v3 company_plans.price_agreed_paise is the agreed BASE price (monthly total = base + packs × pack price).
--     bonus_students stays (always 0 from now on); fees_enabled stays (on for everyone; no plan turns it off).
--   * apply_company_plan(…, p_addon_price_paise): the same as before plus sensei_limit and the pack price.
--     The 9-argument version stays as it is (unused by the app from now on).
--   * The v2 plans (solo_basic, solo_pro, school_s / m / l) are ARCHIVED (archived_at set), never deleted.
--     Companies on them stay on them until Super Admin applies another plan.
--   * Seed: solo (₹1,199, founding ₹899, 50 students, +25 for ₹300) and dojo (₹3,499, founding ₹2,999, 100 students,
--     +25 for ₹300). Founding spots: empty (set later in Super Admin → Plans).

-- ---------------------------------------------------------------------------------------------
-- Step 0 — dry run (read-only). Paste the results back before running Step 1.
-- ---------------------------------------------------------------------------------------------
-- select column_name from information_schema.columns where table_schema = 'public'
--    and ((table_name = 'companies' and column_name = 'sensei_limit')
--      or (table_name = 'company_plans' and column_name = 'addon_price_agreed_paise'));      -- 0 rows
-- select code, archived_at from public.plan_catalogue order by sort_order;                   -- 6 rows, solo / dojo not there
-- select c.name, pc.code from public.company_plans cp join public.companies c on c.id = cp.company_id
--   join public.plan_catalogue pc on pc.id = cp.plan_id where cp.ends_on is null and pc.code <> 'legacy';  -- test companies on v2 plans
-- select name from public.companies where not fees_enabled;                                   -- 0 rows (else apply a plan / turn Fees on)
-- Active senseis / managers per company (Step 0.8):
-- select c.name, c.company_type, c.business_type,
--        count(*) filter (where p.role = 'coach'   and p.archived_at is null) as active_senseis,
--        count(*) filter (where p.role = 'partner' and p.archived_at is null) as active_managers
--   from public.companies c left join public.profiles p on p.company_id = c.id group by c.id order by c.name;

-- ---------------------------------------------------------------------------------------------
-- Step 1 — the change
-- ---------------------------------------------------------------------------------------------
begin;

-- ── 1. Columns ───────────────────────────────────────────────────────────────────────────────────
alter table public.companies add column if not exists sensei_limit int;
do $$ begin
  alter table public.companies add constraint companies_sensei_limit_check check (sensei_limit is null or sensei_limit >= 0);
exception when duplicate_object then null; end $$;
comment on column public.companies.sensei_limit is 'Active coach / sensei logins allowed (null = no limit). Set by a plan (Solo 1). Trigger enforce_sensei_limit. lib/features.ts';

alter table public.company_plans add column if not exists addon_price_agreed_paise int;
do $$ begin
  alter table public.company_plans add constraint company_plans_addon_price_agreed_check
    check (addon_price_agreed_paise is null or addon_price_agreed_paise >= 0);
exception when duplicate_object then null; end $$;
comment on column public.company_plans.addon_price_agreed_paise is 'This school''s price per pack (paise); null = the plan''s. Monthly total = base (price_agreed_paise, else plan / founding price) + packs × pack price.';
comment on column public.company_plans.price_agreed_paise is 'From v3 (13 Dec): this school''s agreed BASE monthly price (paise); null = the plan / founding price.';

-- ── 2. Sensei limit: adding or turning on a coach / sensei past companies.sensei_limit is refused ──
create or replace function public.enforce_sensei_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_limit int;
  v_active int;
begin
  if new.role <> 'coach' or new.archived_at is not null then return new; end if;
  -- only a NEW active coach: an insert, a coach turned back on, or another role made a coach
  if tg_op = 'UPDATE' and old.role = 'coach' and old.archived_at is null and old.company_id = new.company_id then
    return new;
  end if;
  select sensei_limit into v_limit from public.companies where id = new.company_id;
  if v_limit is null then return new; end if;
  select count(*) into v_active from public.profiles
   where company_id = new.company_id and role = 'coach' and archived_at is null and id <> new.id;
  if v_active >= v_limit then
    raise exception 'Your plan allows % sensei login%. Contact CoachBoard to add more.', v_limit, case when v_limit = 1 then '' else 's' end;
  end if;
  return new;
end $$;

create or replace trigger enforce_sensei_limit before insert or update of role, archived_at, company_id on public.profiles
  for each row execute function public.enforce_sensei_limit();

-- ── 3. apply_company_plan with the pack price and sensei_limit ───────────────────────────────────
create or replace function public.apply_company_plan(
  p_company uuid, p_plan uuid, p_addon_packs int, p_bonus int, p_price_paise int,
  p_is_founder boolean, p_starts_on date, p_note text, p_set jsonb, p_addon_price_paise int
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_plan  public.plan_catalogue%rowtype;
  v_used  int;
  v_open  public.company_plans%rowtype;
  v_new   uuid;
begin
  if coalesce(public.get_my_role(), '') <> 'super_admin' then
    return jsonb_build_object('ok', false, 'error', 'Only CoachBoard can change a plan.');
  end if;
  select * into v_plan from public.plan_catalogue where id = p_plan;
  if not found then return jsonb_build_object('ok', false, 'error', 'That plan doesn''t exist.'); end if;
  if v_plan.archived_at is not null then return jsonb_build_object('ok', false, 'error', 'That plan is archived.'); end if;
  if coalesce(p_addon_packs, 0) < 0 or coalesce(p_bonus, 0) < 0 or coalesce(p_price_paise, 0) < 0
     or coalesce(p_addon_price_paise, 0) < 0 then
    return jsonb_build_object('ok', false, 'error', 'Packs and prices can''t be below 0.');
  end if;
  if coalesce(p_addon_packs, 0) > 0 and v_plan.addon_size is null then
    return jsonb_build_object('ok', false, 'error', 'This plan has no add-on packs.');
  end if;
  if p_is_founder and v_plan.founder_slots is not null then
    select count(*) into v_used from public.company_plans
     where plan_id = p_plan and ends_on is null and is_founder and company_id <> p_company;
    if v_used >= v_plan.founder_slots then
      return jsonb_build_object('ok', false, 'error', 'No founding spots left on this plan.');
    end if;
  end if;

  select * into v_open from public.company_plans where company_id = p_company and ends_on is null for update;
  if found then
    update public.company_plans set ends_on = greatest(coalesce(p_starts_on, current_date), v_open.starts_on)
     where id = v_open.id;
  end if;

  insert into public.company_plans (company_id, plan_id, addon_packs, bonus_students, price_agreed_paise,
                                    addon_price_agreed_paise, is_founder, starts_on, note, created_by)
  values (p_company, p_plan, coalesce(p_addon_packs, 0), coalesce(p_bonus, 0), p_price_paise, p_addon_price_paise,
          coalesce(p_is_founder, false), coalesce(p_starts_on, (now() at time zone 'Asia/Kolkata')::date),
          nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_new;

  p_set := coalesce(p_set, '{}'::jsonb);
  update public.companies set
    client_limit               = case when p_set ? 'client_limit'  then (p_set->>'client_limit')::int  else client_limit end,
    pt_limit                   = case when p_set ? 'pt_limit'      then (p_set->>'pt_limit')::int      else pt_limit end,
    partner_limit              = case when p_set ? 'partner_limit' then coalesce((p_set->>'partner_limit')::int, 0) else partner_limit end,
    sensei_limit               = case when p_set ? 'sensei_limit'  then (p_set->>'sensei_limit')::int  else sensei_limit end,
    branch_limit               = case when p_set ? 'branch_limit'  then (p_set->>'branch_limit')::int  else branch_limit end,
    fees_enabled               = case when p_set ? 'fees_enabled'               then (p_set->>'fees_enabled')::boolean               else fees_enabled end,
    collections_enabled        = case when p_set ? 'collections_enabled'        then (p_set->>'collections_enabled')::boolean        else collections_enabled end,
    membership_reports_enabled = case when p_set ? 'membership_reports_enabled' then (p_set->>'membership_reports_enabled')::boolean else membership_reports_enabled end,
    grading_enabled            = case when p_set ? 'grading_enabled'            then (p_set->>'grading_enabled')::boolean            else grading_enabled end,
    sensei_logins_enabled      = case when p_set ? 'sensei_logins_enabled'      then (p_set->>'sensei_logins_enabled')::boolean      else sensei_logins_enabled end,
    owner_branches_enabled     = case when p_set ? 'owner_branches_enabled'     then (p_set->>'owner_branches_enabled')::boolean     else owner_branches_enabled end,
    staff_photos_enabled       = case when p_set ? 'staff_photos_enabled'       then (p_set->>'staff_photos_enabled')::boolean       else staff_photos_enabled end,
    client_module_enabled      = case when p_set ? 'client_module_enabled'      then (p_set->>'client_module_enabled')::boolean      else client_module_enabled end,
    ai_plans_enabled           = case when p_set ? 'ai_plans_enabled'           then (p_set->>'ai_plans_enabled')::boolean           else ai_plans_enabled end,
    ai_diet_enabled            = case when p_set ? 'ai_diet_enabled'            then (p_set->>'ai_diet_enabled')::boolean            else ai_diet_enabled end,
    ai_insights_enabled        = case when p_set ? 'ai_insights_enabled'        then (p_set->>'ai_insights_enabled')::boolean        else ai_insights_enabled end,
    feedback_enabled           = case when p_set ? 'feedback_enabled'           then (p_set->>'feedback_enabled')::boolean           else feedback_enabled end,
    session_notes_enabled      = case when p_set ? 'session_notes_enabled'      then (p_set->>'session_notes_enabled')::boolean      else session_notes_enabled end
  where id = p_company;

  return jsonb_build_object('ok', true, 'id', v_new);
end $$;
revoke all on function public.apply_company_plan(uuid, uuid, int, int, int, boolean, date, text, jsonb, int) from public, anon;
grant execute on function public.apply_company_plan(uuid, uuid, int, int, int, boolean, date, text, jsonb, int) to authenticated;

-- ── 4. Catalogue: archive the v2 plans, add Solo and Dojo ────────────────────────────────────────
update public.plan_catalogue set archived_at = now(), updated_at = now()
 where code in ('solo_basic', 'solo_pro', 'school_s', 'school_m', 'school_l') and archived_at is null;

insert into public.plan_catalogue (code, name, audience, business_types, base_students, base_price_paise,
                                   addon_size, addon_price_paise, founder_price_paise, founder_slots,
                                   features, limits, is_custom, sort_order) values
  ('solo', 'Solo', 'individual', null, 50, 119900, 25, 30000, 89900, null,
   '{"fees_enabled":true,"collections_enabled":false,"grading_enabled":true,"membership_reports_enabled":true,"sensei_logins_enabled":true,"owner_branches_enabled":true}',
   '{"partner_limit":0,"sensei_limit":1,"branch_limit":null}', false, 5),
  ('dojo', 'Dojo', 'school', null, 100, 349900, 25, 30000, 299900, null,
   '{"fees_enabled":true,"collections_enabled":true,"grading_enabled":true,"membership_reports_enabled":true,"sensei_logins_enabled":true,"owner_branches_enabled":true,"client_module_enabled":true}',
   '{"partner_limit":3,"sensei_limit":null,"branch_limit":null}', false, 6)
on conflict (code) do nothing;

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select code, name, base_students, base_price_paise, addon_price_paise, founder_price_paise, archived_at
--   from public.plan_catalogue order by sort_order;     -- solo, dojo open; solo_basic … school_l archived; legacy open
-- select count(*) from public.companies where sensei_limit is not null;   -- 0 (set only when a plan is applied)
-- select proname, pg_get_function_identity_arguments(oid) from pg_proc where proname = 'apply_company_plan';  -- 2 rows
--
-- DSSKA (by hand afterwards, Super Admin → Companies → DSSKA → Plan, not SQL): Dojo, founding ticked, agreed price
-- ₹2,750, agreed pack price ₹250, note "Founding dojo: ₹2,750 for 100, +25 for ₹250 (same prices as the original
-- sheet, more students per level)". Read the confirm sheet first: no feature DSSKA uses should turn off.
--
-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 13 Dec 2026 — checks passed (solo, dojo, legacy open; 5 v2 plans archived; sensei_limit null everywhere; 2 apply_company_plan versions). Mumbai (nptxjfvkqjuekgkspemu) 13 Dec 2026, after 20261213090000 — checks passed (solo, dojo, legacy open; 5 v2 plans archived; no sensei_limit set).
