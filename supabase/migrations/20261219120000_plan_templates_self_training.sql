-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 19 Dec 2026 — Self-training members start their own plan from a template (client app → My plan →
-- Start from a template). Run AFTER 20261217150000_plan_templates.sql.
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   * can_read_plan_template(): a self-training member (is_self_training_client(): client, not PT, ticked
--     Self-training, gym has self-training on) may READ the global templates and their own gym's, like staff.
--     The days follow through the existing plan_template_days rule. Nothing else changes:
--   * writes stay staff only (can_write_plan_template is not touched); PT clients, membership-only members,
--     archived logins and logged-out visitors still read nothing.
--   * Applying writes only the member's own weekly_plans rows, which they could already add
--     (db/2026-11-19-client-view.md Step 2).

begin;

create or replace function public.can_read_plan_template(p_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.get_my_role() = 'super_admin' then true
    when public.get_my_role() in ('company_admin', 'partner', 'coach')
      then p_company_id is null or p_company_id = public.get_my_company_id()
    when public.get_my_role() = 'client' and public.is_self_training_client()
      then p_company_id is null or p_company_id = public.get_my_company_id()
    else false
  end;
$$;
revoke all on function public.can_read_plan_template(uuid) from public, anon;
grant execute on function public.can_read_plan_template(uuid) to authenticated;

commit;

-- Check (read-only), logged in as each role or with `set local request.jwt.claims` in a transaction:
--   select count(*) from plan_templates;  -- self-training member: global + their gym's; PT client: 0
--
-- Run in: Dev (19 Dec 2026). Mumbai: not yet.
