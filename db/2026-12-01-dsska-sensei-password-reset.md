# DSSKA: reset every sensei's password to their phone number (1 Dec 2026)

> **1. Run in: Dev — project `nnxrmaiinbmxfwzefbwx`**
> SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
> **Not needed on dev:** dev has no `dsska` company (the queries below return 0 rows there). To try it out on dev,
> run Step 1 with `'qadojo'` in place of `'dsska'`.
>
> **2. Run in: Mumbai (prod) — project `nptxjfvkqjuekgkspemu`**
> SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
>
> Check the project ref in the address bar before running.

**Status: see Run log at the end.** Anand runs this; Claude does not.

## What it does

Sets the password of each **active sensei** (`profiles.role = 'coach'`, `archived_at is null`) of the gym with slug
`dsska` back to the phone number they log in with: the 10 digits of their login `9876543210@getcoachboard.in`
(that is what `staffLogin` in `lib/phone.ts` gives a new Indian sensei as the first password).

- Only senseis with an Indian phone login (`<10 digits>@getcoachboard.in`) are touched. Senseis with an email login,
  turned-off senseis, the owner, partners and students are left alone.
- The password comes from the **login** (auth email), not from `profiles.phone`, so it is always exactly what they type
  on the login page, even if the phone was edited later.
- It is an `UPDATE` of `auth.users.encrypted_password` only (bcrypt, the same format Supabase Auth uses). Nothing is deleted.
- Sessions already open on their phones stay signed in; the new password applies at the next login.

## Step 1 — look first (read only)

```sql
select p.full_name, u.email as login, split_part(u.email, '@', 1) as new_password,
       p.phone, u.last_sign_in_at, u.banned_until
from public.profiles p
join public.companies c on c.id = p.company_id
join auth.users u on u.id = p.id
where c.slug = 'dsska'
  and p.role = 'coach'
  and p.archived_at is null
  and u.email ~ '^[0-9]{10}@getcoachboard\.in$'
order by p.full_name;
```

Check the list is the senseis you expect. Also run this to see any DSSKA sensei the reset will **skip**
(email login or turned off), so nobody is missed by surprise:

```sql
select p.full_name, u.email as login, p.archived_at
from public.profiles p
join public.companies c on c.id = p.company_id
join auth.users u on u.id = p.id
where c.slug = 'dsska'
  and p.role = 'coach'
  and (p.archived_at is not null or u.email !~ '^[0-9]{10}@getcoachboard\.in$');
```

## Step 2 — reset

```sql
update auth.users u
set encrypted_password = extensions.crypt(split_part(u.email, '@', 1), extensions.gen_salt('bf')),
    updated_at = now()
from public.profiles p
join public.companies c on c.id = p.company_id
where u.id = p.id
  and c.slug = 'dsska'
  and p.role = 'coach'
  and p.archived_at is null
  and u.email ~ '^[0-9]{10}@getcoachboard\.in$'
returning p.full_name, u.email;
```

The rows returned should match Step 1. If `extensions.crypt` is not found, use `crypt(...)` / `gen_salt('bf')`
without the `extensions.` prefix.

## Step 3 — check

Log in as one sensei on https://dsska.getcoachboard.com/login with their phone number as both login and password.
Ask them to change it afterwards from **Password** on their home screen.

## Run log

- Dev: not needed (no `dsska`).
- Mumbai: not run yet.
