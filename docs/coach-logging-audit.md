# Coach logging audit: how long it takes to log a session

Audit only, 4 Dec 2026. **No code, schema or data was changed.** I read the code on `dev` (`3a152cc`). I didn't time anything on a phone (no QA logins in this session), so the counts below come from the code and the timings are estimates.

**Goal:** a coach logs a PT client's session in **under 15 seconds**.

**How I counted**
- **Scenario A:** 5 exercises × 3 sets, nothing changed since last time.
- **Scenario B:** the same session, but one exercise went up in weight (40 → 42.5 kg on all 3 sets, the usual way a lift goes up). The single-set version is given too.
- **Tap:** any tap on a button, row, box or chip, including tapping away to close the keyboard.
- **Keystroke:** one character typed or one backspace.
- **Time:** about 1 s per tap (including finding the target), 0.35 s per keystroke, 1 s per scroll, plus my guess at load waits on Indian 4G. These are estimates, not measurements.

---

## 0. Summary

| Flow | A: taps / keys | B: taps / keys | Est. time A / B |
|---|---|---|---|
| Coach: home → client → log 5 exercises → save | **7 / 0** (+1–2 scrolls) | **11 / 18** (1 set changed: 9 / 6) | ~15–17 s / ~26–29 s |
| Owner / partner: member list → client → log | 8 / 0 | 12 / 18 | ~16–18 s / ~27–30 s |
| Owner from Today's schedule | 9 / 0 | 13 / 18 | ~17–19 s |
| "Mark done" with no ticks (no exercise detail saved) | 3 / 0 | n/a | ~8 s |
| After the top 5 quick wins (coach) | **3 / 0**, no scroll | **5 / 0** | **~8–10 s / ~10–12 s** |

**Already done well:**
- Sets are pre-filled from the client's last log.
- Minutes default to 60 and the date to today.
- "How did it feel" is hidden for coach logins.
- The Save session bar stays pinned at the bottom (#105).
- Drafts are kept on the phone, and half-way saves work.
- "Copy last week's plan", Duplicate day and "Recently used" exercises are in place.

Scenario A is already close to the target. What's left is mostly **waiting for pages to load and scrolling**, not input.

Scenario B is where the time goes. Changing one weight means **18 keystrokes on the number keypad** (3 sets × backspace, backspace, 4, 2, ., 5). A stepper is already written and tested in `lib/exercise-logs.ts:227` (`stepWeight`), but no screen uses it.

---

## 1. Flows end to end

### 1.1 Opening the app (installed PWA)
- `manifest.json` has `start_url: /dashboard`.
- `proxy.ts:133` calls `getUser()`, which is a trip to Supabase Auth. At `proxy.ts:142` it lets `/dashboard` through without checking the role.
- `app/dashboard/page.tsx:12` then calls `getUser()` again and reads the profile, both from the phone, and finally does `router.push('/coach')`.
- `proxy.ts` runs again for `/coach` (`getUser` plus a profile read).
- The coach home then makes 6 requests in parallel. For dojos, 3 more follow one after another (`app/coach/page.tsx:63–135`).

**Cost:** one extra page load and about 4 extra network trips before the today list appears. 0 taps.

### 1.2 Coach home: today's list (`app/coach/page.tsx`)

| Input | Type | Req. | Pre-filled | A taps | B taps |
|---|---|---|---|---|---|
| Filter chips (All / My clients / Not trained yet) | tap | optional | All | 0 | 0 |
| Search (name / phone) | free text | optional | – | 0 | 0 |
| Client row | tap | yes | – | 1 | 1 |

- Tapping a row goes to `/company/client/<id>?tab=plans&day=today` (`app/coach/page.tsx:162`). There's no `router.prefetch`. The owner dashboard prefetches on touch (`app/company/page.tsx:1660`), but the coach home doesn't.

### 1.3 Client page → this week's plan → log (`app/company/client/[id]/page.tsx`)

**Loading.** `loadData` (line 598) runs these in parallel:
- the client with all company columns, then belts and branches / batches / attendance one after another for dojos;
- memberships (coaches use an RPC);
- **every** plan;
- **every** session, joined with feedback, then a second query for staff names;
- up to 1000 `exercise_logs`;
- the **whole exercise library** (up to 1000 rows), read again on every page open.

Alongside: `getViewer` (profile) → `loadGymStaff`, plus `/api/ai-plan-usage` (a Vercel function).

`setLoading(false)` (line 720) waits for **all** of it, including the staff-name lookup and the dojo chains, before anything shows. The page source is 268 KB. Charts and the PDF are already loaded only when needed (`dynamic`).

**Screen.** From the top:
- header;
- the "Before you start" card (open by default the first time on a phone);
- tabs;
- the "This week" card with a 7-day strip (today pre-selected);
- the day's exercises;
- the session form;
- the Save bar.

The page scrolls the plan card into view (`setScrollToPlanId`).

| Input | Type | Req. | Pre-filled from | A | B |
|---|---|---|---|---|---|
| Day in the 7-day strip | tap | – | today (`?day=today`) | 0 | 0 |
| Exercise tick (×5) | tap (checkbox row) | needed to save exercise detail | not ticked | 5 | 5 |
| Set n kg (×3 per ticked exercise) | number box, decimal keypad (`app/num-box.tsx`) | optional (bodyweight) | per-set targets in the plan → else **last log** (set by set) → else the plan's weight (`lib/exercise-logs.ts:185` `prefill`) | 0 | 3 taps + 18 keys |
| Set n reps | number box, numeric keypad | yes (a row without reps isn't saved) | same order as kg | 0 | 0 |
| ✕ remove set / + Set | tap | – | set count from the plan (else 3) | 0 | 0 |
| Minutes | `type=number` | **yes** | **60** (fixed, `coachDraft`, line 344) | 0 | 0 |
| Date | date picker | yes | today | 0 | 0 |
| How did it feel | 5 emoji chips | optional | hidden for coach logins; **shown to owner / partner** | 0 | 0 |
| Notes | free-text textarea | optional (hidden if `session_notes_enabled` is off) | empty | 0 | 0 |
| Save session (pinned bar) or "Done ✓ for X" in the form | tap | yes | – | 1 | 1 |
| Close the keyboard / scroll back to the bar | tap | – | – | 0 | 1 |
| **Total (with the home row)** | | | | **7 / 0 keys** | **11 / 18 keys** |

**Scrolling.** Each ticked exercise opens 3 set rows plus "Last: …" and "+ Set". That's about 230 px per exercise, so roughly 1,150 px for 5. The Save bar is always visible, but the coach scrolls to reach exercises 3–5 to tick them.

**Saving** (`saveCoachSession`, line 891), one step after another:
1. `supabase.auth.getUser()` (a trip to Auth);
2. insert the session;
3. (owner / partner with a rating) insert the feedback row;
4. insert the `exercise_logs`;
5. toast;
6. then `loadData(['sessions'])` reloads every session, the logs and the staff names.

That's 3–4 network trips one after another before the toast.

**Other entry points:**
- **Owner / partner, member list:** the client page opens on **Profile** (line 169). They tap "Log today's session · Push" on the bottom bar (1), which opens Plans on today with the form. So there's +1 tap compared with the coach.
- **Today's schedule** (`app/company/today/page.tsx:166`): opens with no `?tab=plans&day=today`, so the Profile tab. +1 tap compared with the dashboard's "Mark today" link (`app/company/page.tsx:2121`), which passes it.
- **"Mark done for X" with nothing ticked:** row (1), scroll down past the exercises, Mark done (1), Done ✓ (1) = 3 taps. It saves minutes only: **no `exercises_done` and no weights**, so strength progress has gaps for those days.
- **Text plan:** the same 3 taps.
- **Half-way save:** "Update today's session" (1), more ticks, Save (1).
- **Day already done:** "Log another session for Mon" (1) asks "Yes, log again" (1), then as above.

### 1.4 Creating a manual plan

**Path:**
- Plans tab (+1 tap from Profile).
- "+ New plan": 1 tap from the empty state, or ⋯ then "+ New plan" (2 taps) when there's a current plan.
- The sheet: Week starts is pre-filled (today if no plan covers today, else the day after the current plan ends).
- "Build manually" (1).
- The form: Week starting (filled), **Workout time** (time picker, **empty: not carried over from the last plan**, line 171).
- The `PlanEditor` (`app/plan-editor.tsx`): workout days come from the profile's `available_days`, each with one empty starter row.

**Per day:**

| Input | Type | Req. | Pre-filled | Typical cost |
|---|---|---|---|---|
| Day chip | tap | – | first workout day open | 1 |
| Workout / Rest | segmented tap | – | from available days | 0 |
| Day title | free text | optional | – | ~6 keys |
| + Add exercise → picker | sheet | – | – | 1 |
| Picker search | free text, **auto-focused: the keyboard covers "Recently used"** (`app/exercise-picker.tsx:203`) | – | – | 1 tap to close the keyboard; ~4 keys + clear (~4) per searched name |
| Pick an exercise | tap | yes | Recently used in your gym first | 1 each |
| Done | tap | – | – | 1 |
| Sets | − / + stepper | – | 3 (core 3, mobility 2, cardio blank) | 0 |
| Reps | **free text, full keyboard** (no `inputMode`, line 296) | – | 10 / 15 / "30 s" / "10 min" | tap + ~3 keys if changed |
| Weight | **free text, full keyboard, placeholder "20 kg"** (line 301) | optional | empty | tap + ~5 keys ("20 kg") |
| Rest / + Note | free text | optional | empty | 0 |
| Assign plan (pinned bar) | tap | yes | – | 1 |

**Typical new plan** (3 workout days × 5 exercises, 3 from Recently used and 2 searched per day, weight set on 4 of 5, reps left as they are, time set):

| Step | Taps | Keys |
|---|---|---|
| Open the builder | 2 | – |
| Workout time | 3 | – |
| Per day: chip 1, Add 1, keyboard 1, picks 5, Done 1, weights 4 | 13 | – |
| Per day: title 6, searches 16, weights 20 | – | 42 |
| 3 days | 39 | 126 |
| Assign | 1 | – |
| **Total** | **≈45** | **≈126** |

**Shortcuts that already exist:**
- "Copy last week's plan instead" in the sheet: **2 taps** (it carries the workout time over).
- ⋯ → "Copy to next week": 2 taps.
- "Duplicate day…" then a day: 2 taps.
- "Copy from a client".

**Editing a plan:** ⋯ (1) → Edit plan (1) → day chip (1) → weight box (1) + ~5 keys → **Save Changes** (1). That button sits at the bottom of the card, with no pinned bar, so the coach scrolls.

### 1.5 Adding an exercise
- **In a plan:** see above. A name that isn't in the list: type it, "+ Add '<name>'" (1), muscle-group chip (1). "Did you mean …?" may add 1 more.
- **While logging:** **not possible.** An exercise that isn't in the plan can't be added to a session (ROADMAP #106, not built).

### 1.6 Weight / reps per set
Covered in 1.3. Details:
- `NumBox` is `type=text` with a decimal / numeric keypad. Tapping it **doesn't select the existing value**, so changing it means backspacing first.
- "+ Set" copies the row above.
- Changing set 1 **doesn't update sets 2–3**.
- When the plan has per-set targets (`set_targets`), the rows **always start from the targets, never from last time** (`prefill`). A client who has already gone past the target is re-entered every session.
- First time logging a weighted exercise with no weight in the plan: kg is empty, so 3 × (1 tap + 2–4 keys).

### 1.7 Session notes
- Textarea in the form, optional, shown only when the company has `session_notes_enabled`.
- Costs 1 tap plus typing, and pops up the keyboard.
- It takes up space (2 rows) even when it isn't used.

### 1.8 Extra activities
- **Coach / owner: there's no way to log one.** The activity grid (`SessionForm mode="log"`) exists only in the client app (`app/client/page.tsx:973`).
- **Rest days:** the plan day has no Mark done (`!d.rest`, lines 3432 and 3524), so optional rest-day exercises can't be logged by staff.
- **No plan this week (gym):** staff can't log a session at all until they create a plan.
- **Dojos only:** sessions can be logged with no plan (`handleCoachLogDay(null, …)`).

### 1.9 Dojo: attendance and activities
- **Sensei home → Today's batches → roll call** (`app/company/attendance/[batchId]/page.tsx`):
  - Loading: profile, then 10 parallel reads, then branch, then saved activities. That's 3 trips one after another.
  - Each tap saves straight away with an `upsert` (no Save button). The first tap also saves the class and its pre-ticked activities.
  - Activities are pre-ticked from `is_default`; 1 tap to change each.
  - On leave: 2 taps (+ note).
  - Drop-in: + Drop-in (1), ~3 keys, pick (1), Done (1).
- **Typical batch** (20 students, 18 came, activities as pre-ticked): batch card (1) + **18 taps** = **19 taps, 0 keys**. One extra activity ticked: +1.
- **All of today** (`app/company/attendance/today/page.tsx`): 1 + one tap per student. Same rows as the roll call.
- **Dojo before the attendance table** (Build 1.2): sensei home row → Sessions tab with the form open (minutes 60) → Save = **2 taps**.

---

## 2. Suggestions

**Effort:** S < ½ day, M 1–2 days, L more than 2 days. **Taps saved** is per session, Scenario A / B, unless noted.

| # | Change | Flow | File(s) | Effort | Taps / keys saved | DB change |
|---|---|---|---|---|---|---|
| 1 | **"✓ All done as planned"** button on the plan day: ticks every exercise not yet saved, with its pre-filled sets (untick any that were skipped) | Log | `app/company/client/[id]/page.tsx` (`renderWeek` / `renderMarkPanel`, `setDayTicks`) | S | A: 5 ticks → 1 (−4); B: −4 | None |
| 2 | **− / + steppers on kg** in each set row, using the existing `stepWeight` (2.5 kg from 10 kg, 1 kg below) | Log | `app/set-rows.tsx`, `lib/exercise-logs.ts` (already written) | S | B: 3 taps + 18 keys → 1–3 taps, 0 keys | None |
| 3 | **Changing set 1 updates the sets below it** that still have the old value (until one is edited on its own) | Log | `app/set-rows.tsx` (`change`) | S | B: −2 taps / −12 keys (combined with #2: one tap does all 3 sets) | None |
| 4 | **Select the value when a number box is tapped** (`onFocus → select()`) | Log, plan per-set targets | `app/num-box.tsx` | S | −2 backspaces per changed box | None |
| 5 | **Collapse the set rows of an unchanged ticked exercise** to one line ("3 × 10 @ 40 kg · same as last ✎"); tap ✎ to open the rows | Log | `app/set-rows.tsx`, `renderWeightRow` (line 868) | S–M | Removes ~1,000 px of scrolling; the Save bar never needs a scroll | None |
| 6 | **Send `/dashboard` to the role's home from `proxy.ts`** (the profile is read there anyway) instead of the browser page redirecting | App open | `proxy.ts` (line 142), `app/dashboard/page.tsx` | S | 1 page load + ~3 network trips on every app open | None |
| 7 | **Prefetch the client page** from the coach home rows (`router.prefetch` on load or touch, like the owner dashboard) | Home → client | `app/coach/page.tsx` | S | Faster open (the route's code is already downloaded) | None |
| 8 | **Save without the Auth trip:** `getSession()` instead of `getUser()` in `saveCoachSession` (the proxy already checked the login; RLS still checks `auth.uid()`) | Save | `app/company/client/[id]/page.tsx` (line ~896) | S | −1 network trip per save (~0.2–0.5 s) | None |
| 9 | **Show the Plans tab as soon as the client, plans, sessions and logs are in:** don't wait for staff names, belts or dojo reads; keep the exercise library in a module or localStorage cache between page opens (like the picker's `cache`) | Client page load | `app/company/client/[id]/page.tsx` (`loadData`, line 598–720) | M | ~1–2 s less waiting per client | None |
| 10 | **Load recent sessions and logs first** (e.g. the last 120 days), and the full history only when Progress / Sessions / Share is opened | Client page load | same file; reports read `sessions` | M | Smaller download for long-time clients. Watch reports and the PDF, which use the full history | None |
| 11 | **Save the session and its sets in one call** (an RPC that inserts `logged_sessions` + `exercise_logs` together; no more "weights failed, retry") | Save | same file + new SQL function | M | −1 trip, and the save is all-or-nothing | **Additive only** (new function, dev first) |
| 12 | **After saving, add the new session to the page directly** instead of reloading every session, log and staff name | Save | same file (`loadData(['sessions'])`) | M | Faster next action | None |
| 13 | **Minutes as chips** (30 · 45 · **60** · 75 · 90 · other) instead of a typed box. Pre-fill: open question Q5 (fixed 60, the client's last session, or something else) | Log | `app/session-form.tsx` | S | Changing minutes: tap + 4 keys → 1 tap | None (unless a per-gym default is wanted: additive column) |
| 14 | **Notes behind "+ Note"** (expand on tap) | Log | `app/session-form.tsx` | S | 0 taps; shorter form, less scrolling | None |
| 15 | **Today's schedule rows open the Plans tab on today** (`?tab=plans&day=today`), like the dashboard's "Mark today" link | Owner log | `app/company/today/page.tsx:166` | S | −1 tap | None |
| 16 | **Owner / partner opening a PT client with a workout today** lands on Plans (today's day) instead of Profile | Owner log | `app/company/client/[id]/page.tsx` (line 169 default), `app/company/page.tsx` (`openClient`) | S | −1 tap | None |
| 17 | **Hide "How did it feel" for owner / partner** too, or collapse it (it's the client's rating, entered by staff) | Owner log | `renderMarkPanel` (`feelingEnabled={!isCoach …}`) | S | Shorter form | None |
| 18 | **One-tap "✓ Done as planned" on the coach home row** (saves the day with pre-filled sets, with an Undo toast) | Home | `app/coach/page.tsx` (needs last logs per client + the same save) | M–L | A: 7 → 1–2 taps, no client page load | None (or #11's RPC) |
| 19 | **"Next client" button** in the saved confirmation (goes to the next "Not trained yet" row) | Log | client page + coach home | S | −1 tap (Back) and a home reload | None |
| 20 | **Log a session with no plan / on a rest day / an extra activity** (the dojo `null` plan path already exists) | Extra activities | client page `renderMarkPanel`, `SessionForm` (`mode="log"` grid) | M | Makes the flow possible (today it can't be done) | None |
| 21 | **Add an exercise that isn't in the plan while logging** (ROADMAP #106) | Log | client page + `app/exercise-picker.tsx` | M | Makes the flow possible | None |
| 22 | **Pre-fill from the last log when it's heavier than the plan's per-set targets** (or show "Last: 45 kg · target 40 kg") | Log | `lib/exercise-logs.ts:185` `prefill` | S | B-like edits every session for progressing clients | None |
| 23 | **Plan editor: numeric keypads.** Reps `inputMode="numeric"` (unless it's a time); Weight as a `NumBox` with a fixed "kg" label | Plan | `app/plan-editor.tsx` lines 296, 301 | S | ~3 keys per weight ("20 kg" → "20"), number pad instead of the full keyboard | None (stored as text "20 kg" as today) |
| 24 | **Picker: don't auto-focus the search box on phones**, so "Recently used" is visible without the keyboard | Plan / add exercise | `app/exercise-picker.tsx:203` | S | −1 tap per picker open | None |
| 25 | **Pre-fill the workout time from the client's latest plan** on Build manually and in the AI panel | Plan | client page (`openManualBuilder`, `newPlan` line 171) | S | −3 taps per new plan | None |
| 26 | **"Repeat last week" on the "No plan for this week" card** and on the coach home's "No plan this week" rows | Plan | client page (empty state, line ~3587), `app/coach/page.tsx` | S | −1–2 taps (+ New plan → Copy last week) | None |
| 27 | **Pinned "Save changes" bar** while editing a saved plan (like Assign) | Edit plan | client page (`editDirty`) | S | −1 scroll | None |
| 28 | **Dojo: "Mark all present"** on the roll call / All of today, then untap the absent ones. **Needs your decision (Q3):** absentee WhatsApps rely on "not tapped = absent" | Attendance | `app/company/attendance/[batchId]/page.tsx`, `.../today/page.tsx` | S–M | 18 → ~4 taps for a 20-student batch with 2 absent | None (`upsert` many rows) |
| 29 | **Dojo roll call: read the branch together with the batch** (join) and the saved activities together with the class, to cut 2 of the 3 one-after-another trips | Attendance | `app/company/attendance/[batchId]/page.tsx:101–150` | S | ~0.5 s per roll call open | None |
| 30 | **"Before you start" collapsed by default when there's no medical note** (the medical line still shows when collapsed) | Client page | client page (line 2910) | S | Less scrolling | None |

---

## 3. Top 5 quick wins to ship first

All small, no database change, gyms + solo coaches + owners / partners (they share the same client page code). Dojos in attendance mode aren't affected.

1. **"✓ All done as planned" on the plan day (#1)**
   - Turns 5 ticks into 1. It also stops "Mark done" saving days with no exercise detail, so strength reports get fewer gaps.
   - Files: `app/company/client/[id]/page.tsx`.
2. **Weight steppers, changes that follow down the sets, and select-on-tap (#2 + #3 + #4)**
   - Scenario B goes from 3 taps + 18 keys to 1 tap.
   - `stepWeight` is already written and tested (`scripts/check-exercise-logs.ts:119`).
   - Files: `app/set-rows.tsx`, `app/num-box.tsx`.
3. **Collapse unchanged set rows to one line (#5)**
   - No scrolling in Scenario A. The day fits on one phone screen.
   - Files: `app/set-rows.tsx`.
4. **Faster app open and save (#6 + #7 + #8)**
   - Server-side role redirect, prefetching the client page from the coach home, and no Auth trip when saving.
   - Roughly 1–2 s off every open and ~0.3 s off every save.
   - Files: `proxy.ts`, `app/dashboard/page.tsx`, `app/coach/page.tsx`, client page.
5. **Owner / partner land on today's plan (#15 + #16), and the plan editor uses number pads (#23 + #24 + #25)**
   - −1 tap per owner log.
   - Plan building drops ~40 keystrokes and ~6 taps per weekly plan.
   - Files: `app/company/today/page.tsx`, client page, `app/plan-editor.tsx`, `app/exercise-picker.tsx`.

## 4. Estimated counts after the quick wins

| Flow | Now A | Now B | After A | After B |
|---|---|---|---|---|
| Coach logs a PT session | 7 taps, 0 keys, 1–2 scrolls, ~15–17 s | 11 taps, 18 keys, ~26–29 s | **3 taps** (row → All done as planned → Save), 0 scrolls, **~8–10 s** | **5 taps** (+ ✎ on the exercise, + on set 1), 0 keys, **~10–12 s** |
| Owner / partner logs (member list) | 8 / 0 | 12 / 18 | 3 / 0 | 5 / 0 |
| Owner from Today's schedule | 9 / 0 | 13 / 18 | 3 / 0 | 5 / 0 |
| New manual plan (3 days × 5 exercises) | ≈45 taps / ≈126 keys | – | ≈39 taps / ≈85 keys | – |
| Dojo roll call (20 students, 18 came) | 19 / 0 | 20 / 0 | 19 / 0 (unchanged until Q3) | – |

The next step after these is **#18 (one tap from the coach home)**. That gets Scenario A to 1–2 taps and skips the client page load entirely. It's medium effort and needs your answer to Q6.

---

## 5. Questions for you before anything is built

You asked me not to assume how gyms, dojos and solo coaches should differ. The code paths are shared today (gyms, solo coaches and owners / partners all log on the same client page; dojos use attendance), so these are open:

1. **What does "Done as planned" mean?** The plan's targets, or the client's last logged numbers? Today's pre-fill uses the last log first, except when the plan has per-set targets, where the targets win (#22).
2. **Logging without a plan / on rest days / extra activities (#20):** should gym coaches and solo coaches be able to do this? Should it go into the same session list and reports as plan sessions?
3. **Dojos, "Mark all present" (#28):** acceptable? Today "not tapped = absent" feeds the absentee WhatsApps. With "all present", a sensei who forgets to untap someone would tell nobody's parent.
4. **Solo coaches:** they log as the owner from `/company`, and their "My day" (`/company/today`) is read-only. Should solo coaches get the coach-home style actionable today list (with #18), or stay on the dashboard?
5. **Default minutes:**
   - Keep a fixed 60 for everyone?
   - Use the client's last session length?
   - A per-business-type default (yoga / pilates)?
   - Dojos: the batch's start–end time?
6. **One-tap save from the coach home (#18):** OK with a save happening from the list (with an Undo toast), or should it always go through the client page?
7. **Owners / partners and "How did it feel" (#17):** should staff still be able to enter the client's rating, or should it be client-only for everyone?
