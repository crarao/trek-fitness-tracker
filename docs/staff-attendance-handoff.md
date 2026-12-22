# Staff attendance: handoff for the next chat (21 Dec 2026)

ROADMAP **#137** (done) and **#138** (salary, not started). Live on production since 21 Dec 2026.
User-facing description: `docs/coachboard-dojo-features.md` section 6.8. Conventions: CLAUDE.md → "Staff attendance".

## Status
- Code: on `main` (release PR #270); follow-ups PR #263–#269, notes PR #271.
- SQL `supabase/migrations/20261220100000_staff_attendance.sql`: run on **dev 20 Dec** and **Mumbai 21 Dec**.
- Off by default. Super Admin → Companies → Edit → Staff tools: **Staff attendance** (`staff_attendance_enabled`) + **Late after N min** (`staff_late_grace_min`, default 10). Both are in `SETUP_FIELDS` (Copy setup).
- Built for all company types, tested on QA Dojo on the dev link. Not yet tried on a real gym.

## How it works (decisions agreed with Anand)
- **Places** (`work_places`): kind `branch` / `school` / `other`, optional lat / lng, radius (default 150 m), `is_active`.
  - Every branch gets a linked place (`branch_id`). A branch has no location itself; it's set on its place, from Places or **Set location** in the branch editors (made on first use).
  - A branch's place **follows its branch on read** (`withBranches`): current name; off while the branch is archived. Nothing written.
  - Schools are places only: no students, batches or fees.
- **Shifts** (`staff_shifts`): per staff login, weekdays, start / end, default place; ended with `valid_to`, never deleted. Optional; Late, Absent and the school "expected vs missed" need them. Set on the person's page (`/company/staff/<id>` → Shifts).
- **Check-in** (`staff_attendance`): through `/api/staff-attendance` only (server key). Location read **once** at check-in; the **server** decides `location_status` (verified / far / no_location / owner_marked), distance and Late. Always saved, never blocked. One per shift per day, else one per place per day.
- **Absent is never stored**: a scheduled shift with no row after it ends. A day with two shifts counts as one day. Half day only when the owner sets it. Late is counted, never deducted.
- **Away from place** = Present / Late / Half day with `location_status` 'far'; counted once per day.
- Owner / partners with "Manage coaches" mark, correct (reason required; the first correction keeps the original on the row), set shifts and places. Staff see only their own month counts.
- **Google Maps links**: `/api/resolve-map-link` follows `maps.app.goo.gl` redirects (Google hosts only, addresses only, HEAD). A dropped pin's or a business's link usually carries `!3d…!4d…` / `/search/lat,lng`; a bare named-place link has no numbers and gets a how-to. The Maps page itself is never read: its numbers are the viewer's area, not the place.

## Files
| What | File |
|---|---|
| Rules (`localNow`, `shiftsOn`, `isLate`, `pickShift`, `locationStatus`, `parseLocation`, `mapLinkUrl`, `dayStatus`, `dayKind`, `monthSummary`, `schoolVisits`, `isAway`, `awayDay`, `withBranches`, `branchPlaceFor`, `toCsv`) | `lib/staff-attendance.ts` |
| Checks (run with `npx tsc … && node …`, see CLAUDE.md) | `scripts/check-staff-attendance.ts` |
| Browser reads (`loadStaffData`, `loadBranches`, `postAttendance`) | `lib/staff-attendance-load.ts` |
| API: check in / out, mark, correct | `app/api/staff-attendance/route.ts` |
| API: follow a Maps share link | `app/api/resolve-map-link/route.ts` |
| I'm here card (coach / sensei home, partner home) | `app/staff-checkin-card.tsx` |
| Staff today line (owner home) | `app/staff-today-card.tsx` |
| Mark / correct sheet | `app/staff-day-sheet.tsx` |
| Board: Today, Month, Schools, Places | `app/company/staff/page.tsx` |
| One person: calendar + Shifts | `app/company/staff/[id]/page.tsx` |
| Location form (Places + branch editors) | `app/place-location-form.tsx` |
| Branch editor with Set location | `app/branches-editor.tsx` |
| Super Admin switch | `app/admin/page.tsx` (Staff tools card) |
| Proxy: `/company/staff` needs the coaches switch for partners | `proxy.ts` (`PAGE_PERMISSIONS`) |

## Known limits / open items
- Location is read only at check-in (someone can leave afterwards); a fake-GPS app can fool it; indoor GPS can be 50–100 m off (hence 150 m radius).
- An owner correction to a different place keeps the original distance chip (⚠️ stays; the note explains).
- Smoke checks S17 (owner: Staff today card → board) and S18 (sensei: I'm here card), 22 Dec: they need QA Dojo's Staff attendance switch ON on prod and dev. No regression tests for staff attendance yet (no check-in is ever tapped by a test).
- Not tested in a browser by Claude: everything was checked with type-check, lint and `check-staff-attendance` only. Anand tested parts on the dev link (Places, Maps links, Save correction).
- Flaky regression R23 (belt grading results) and occasional lost QA sessions in CI predate this work.

## Next: Part B, salary + incentive (#138)
- Anand (20 Dec): keep it **simple**; per-gym rules set by CoachBoard at onboarding, not many owner settings.
- Starting point: the 20 Dec task file's `staff_pay` / `staff_incentives` / `staff_salary_payments` design and formula (day rate = monthly salary ÷ scheduled days; deduct absent + unpaid leave + ½ half days beyond paid leaves; late not deducted; + incentives). Simplify before building.
- Salary only **reads** `staff_attendance` / `staff_shifts` (`monthSummary`). Owner and partner only; void, never delete; new tables need RLS + all four policies + the `active` rule (CLAUDE.md → RLS rules); SQL on dev first, then Mumbai.
