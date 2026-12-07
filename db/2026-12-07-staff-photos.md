# Owner, partner and sensei photos (7 Dec 2026)

1. Run in: **Dev** — project `nnxrmaiinbmxfwzefbwx`
   SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
2. After testing on the dev link, run in: **Mumbai (prod)** — project `nptxjfvkqjuekgkspemu`
   SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new

Check the project ref in the address bar before running.

DSSKA asked for the owner's and the senseis' photos (no member photos). The phone shrinks the photo to a
320 px square JPEG (about 20–40 KB) before it is sent (`lib/staff-photo.ts`), so camera photos of several MB
are fine. `/api/staff-photo` saves it with the server key in the existing public `branding` bucket
(`<company id>/staff-<profile id>-<time>.jpg`) and sets `profiles.photo_url`. Because the server key saves
it, **no new Storage rule is needed**. Remove only clears `photo_url`; nothing is deleted or overwritten.

Who sets whose photo: everyone their own (owner / partner: Settings → Your photo; sensei: Settings on their
home); owner / partner: their senseis' (Senseis → Edit); super admin: any staff login. Never clients.

Photos show only for gyms where super admin turned on **Staff photos** (Companies → Edit → Staff tools). Until Step 1
runs the switch is greyed out and the app shows no photo controls.

## Step 0: check (read-only)

```sql
-- Expect one row: public = true. If there is NO row (possible on dev: buckets are set up by hand), run Step 0b.
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'branding';
```

### Step 0b (only if Step 0 returned no row)

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
```

## Step 1: the columns

```sql
alter table public.profiles add column if not exists photo_url text;
-- Per-gym switch, super admin only (Companies → Edit → Staff tools → Staff photos). Off for every gym to start.
alter table public.companies add column if not exists staff_photos_enabled boolean not null default false;
```

Owners can't turn the switch on themselves: trigger `protect_company_columns` already limits an owner's
company update to `logo_url` / `banner_url`.

No new RLS rule: the column follows the existing `profiles` rules (everyone may update their own row), and
the app writes it only through `/api/staff-photo`, which checks who may set whose photo.

## Test (dev link)

0. Super admin → Companies → QA Dojo → Edit → Staff tools → **Staff photos** on → Save.
1. Log in as the QA Dojo owner → ⋯ → Settings → **Your photo** → Add photo → pick a big phone photo.
   The header shows the round photo instead of the dojo logo.
2. ⋯ → Senseis → Edit on a sensei → Add photo. The sensei's row shows it.
3. Log in as that sensei: the home header shows the photo. Settings → Your photo → Change / Remove works.
4. Remove on the owner: the header goes back to the dojo logo.
5. Turn Staff photos off for QA Dojo: no photos or photo buttons anywhere for its owner and senseis; headers show the logo.

**Result:** run on **dev** 7 Dec (tested on the dev link) and on **Mumbai** 7 Dec (Step 1; the `branding` bucket was already there from the logo uploads, `db/2026-10-31-branding-upload.md`).
