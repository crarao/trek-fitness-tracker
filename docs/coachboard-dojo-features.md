# CoachBoard for Dojos and Individual Karate Masters — Full Feature Guide

*As of 12 December 2026 (everything below is live on getcoachboard.com; 6.8 added 20 December 2026, updated and live 21 December)*

---

## 1. The two setups at a glance

CoachBoard runs a martial arts school in one of two ways. Both are set up by CoachBoard (Super Admin) when the account is created.

| | **Dojo** (a school with staff) | **Individual karate master** (solo dojo) |
|---|---|---|
| Super Admin setting | Company type **Gym** + Business type **Martial arts** | Company type **Individual coach** + Business type **Martial arts** |
| Who runs it | An owner, with senseis and managers | One master, optionally with managers and senseis |
| Owner's title in the header | "Owner" (or a custom word) | "Master" (or a custom word, e.g. "Sensei", "Shihan") |
| Senseis (instructor logins) | Always available | **Switch:** off = works alone (default), on = can add senseis |
| Managers (front desk / fee collection logins) | Up to the manager limit | Up to the manager limit (0 = none, menu hidden) |
| "Marked by <name>" lines | Show who took attendance | Hidden for the master's own work (they're the only one); shown for managers / senseis |
| Header | "Grand Master / DSSKA · Owner" | "Shubhan / Master" (the company name is dropped when it's just the master's own name; a business name like "Zen Dojo" still shows) |
| Everything else in this guide | Yes | Yes |

Everywhere in the app, clients are called **Students**, coach logins are called **Senseis**, and every student is treated as a training student (no "PT" labels).

---

## 2. Who logs in and what they can do

### 2.1 Owner / Master
Full control of their school:
- Students, fees, attendance, class activities, holidays, leave, absentees, belt grading, certificates, reports.
- Adds and turns off senseis (when allowed) and managers; sets each manager's permissions; resets their passwords.
- Adds and edits **batches** (classes). Adds **branches** only if CoachBoard has turned on "Owner can add branches" (see 9.3).
- The only person who can **unlock a class day older than 7 days** to correct it.
- Uploads their own photo (if photos are on for the school).

### 2.2 Managers (called "Partner" by default; CoachBoard can rename, e.g. "Manager", "Front desk")
For receptionists, a spouse who collects fees, a branch manager. Same home screen as the owner, limited by five switches the owner sets per manager:

| Switch | When on, the manager can… |
|---|---|
| **See money** | See fee amounts, revenue, the CoachBoard billing page |
| **Add and edit members** | Add / edit / archive students, record a fee paid, put students on hold |
| **Enquiries** | Use the leads / enquiries page |
| **Manage coaches** | Add senseis and turn them off |
| **Plans, sessions and attendance** | Take the roll call, tick class activities, mark leave |

- A new manager starts with everything **except money**.
- Without money, a manager can still record a fee they collected but never sees any amount.
- Without attendance rights, the roll call and All of today open view-only.
- These limits are enforced in the database, not just hidden on screen.
- Managers never manage other managers. They're **turned off, never deleted**; turning one back on counts against the limit.
- Number allowed = the **manager limit** set by CoachBoard (default 2; 0 hides the Managers menu).

### 2.3 Senseis (instructor logins)
- Home screen: **today's batches across all branches**, who came today / not yet, **Take attendance** per batch ("No classes — <holiday>" on a holiday).
- Takes the roll call, ticks class activities, marks students on leave, logs a session without a plan.
- Opens any student: profile, attendance, progress, belt and belt history, certificates (read-only).
- Sees grading exams read-only, and Class reports.
- **Cannot** see fees or amounts, revenue, enquiries or settings; cannot add, edit, archive or delete students; cannot change a student's primary sensei.
- Login: India = phone number (first password = the phone number); other countries = email or phone + country code. The owner can reset their password; the sensei can change their own.
- Turned off (not deleted) by the owner; a turned-off sensei is locked out immediately.
- For an individual master, senseis exist only when CoachBoard turns on **Sensei logins**, and the Senseis section also needs the **Training module** on.

### 2.4 Students (and parents)
- Most dojos run without student logins: the school does everything and **sends updates to the parent on WhatsApp**.
- If CoachBoard turns the student app on, a student can see their membership, attendance-based progress and profile (each part is a separate switch).
- An archived student is locked out immediately.
- Children without their own phone can share a parent's phone (siblings); they get an internal login nobody needs to see.

---

## 3. The owner / master home screen

One screen, built for a phone:

**Header** — name big, "School · Owner / Master" below, photo or logo, **branch switcher** (with 2+ branches; remembered per phone; filters every card).

**Today card**
- Every batch running today with its state: **Done** (attendance taken), **On now**, **Upcoming**, **Not taken** (class time passed with no marks), **Holiday**.
- Who marked it ("by Ravi"; the master's own name is left off in a solo dojo).
- Links: **All of today**, **Today's absentees**, **Reports →**.
- Refreshes every minute.

**Fees to collect**
- Students whose fee is due within 7 days, and those lapsed in the last 60 days, with totals.
- Siblings grouped by parent phone.
- **Send reminder** (WhatsApp to the parent, with the school's UPI ID if set) for upcoming fees; **Call** for overdue.
- **Paid** button: one sheet, siblings ticked together, plan + amount carried from last time, saves a new fee record for each.

**Needs attention**
- Students **not seen for 14+ days**.
- The **next grading exam** and how many students are listed.
- **Enquiries** due for follow-up.
- Passed students **without a certificate number**.

**Places notice** — an amber line when the school is within 5 places of its student limit, red when full.

**Student list** — search by name, phone or **certificate number**; tabs All / Active / Expiring / Expired / Archived; belt chip, home batch and On hold badge on each row.

**⋯ Manage menu** — Managers, Senseis, Branches & batches, Attendance (month), All of today, Class reports, Class activities, Holidays, Absentees, Belt grading, Monthly reports, Revenue, CoachBoard plan, Settings, Log out.

---

## 4. Students

### 4.1 Adding a student
One screen:
- Name, phone (optional for children), date of birth (**required for dojos**), gender, medical conditions / injuries.
- **Parent / guardian** box (ticked by default): name, phone, relation (Mother / Father / Guardian). Reminders and reports go to the parent's phone.
- Branch and **home batch** (picking a batch sets the branch).
- **Belt** (default White) and "belt since" date (if grading is on).
- Fee: plan (1 / 3 / 6 months / 1 year), amount, start and end date.
- Joined on.
- Optional username + password if the student app is on.
- **Past student** option: enter someone who already left (Joined on + Left on), for complete history; doesn't use a place.

### 4.2 Student page
Tabs: **Profile · Attendance · Progress**.
- **Profile:** age, gender, medical conditions, parent details, branch, home batch, **days they attend** (e.g. only Mon & Fri of a Mon/Wed/Fri batch), primary sensei, belt + belt since + **belt history**, **certificates**, fee history.
- **Attendance:** every class attended, by which batch, who marked it.
- **Progress:** classes this month vs last month, **Month by month** (last 6 months: "9 of 11 classes", absences, leave days, top activities done).
- **Share progress** to the parent on WhatsApp (attendance for the month).
- ⋯ menu: Edit, **Put on hold**, Archive (with optional Left on date), Restore, Reset password / Create login.

### 4.3 On hold (student pauses and comes back)
- **Put on hold:** from date, expected back, reason (Exams / Travel / Health / Fees / Other), note. If they're listed for an upcoming grading exam, they're warned and removed from it.
- While on hold: not on the roll call, absentee list, reminders or "not seen"; still counted as a student place.
- **Back from hold:** shows the hold length; **extends the fee end date** by that length (editable, or don't extend); shows the new belt-eligible date.
- **The belt clock pauses** — hold days are added to the time needed for the next belt.
- Full hold history is kept.

### 4.4 Archive / restore
- Archive = the student has left: hidden from lists, doesn't count toward the limit, locked out of the app. Nothing is deleted.
- Renewing a fee or Restore brings them back with all history.

---

## 5. Branches and batches

- **Branches:** each location / school / venue the dojo teaches at.
- **Batches:** a class at a branch, with name, days (Mon–Sun) and start / end time.
- Owner and managers add, edit and archive batches.
- Branches are added by CoachBoard, **or by the owner/master** when "Owner can add branches" is on, up to the **branch limit** (see 9.3).
- Archive, never delete. Archived branches don't count toward the limit.
- A student has one home batch but can attend **any** batch (drop-in).

---

## 6. Attendance and classes

### 6.1 Roll call (one batch, one day)
- Tap who came; tap again to undo. Not tapped = absent.
- **+ Drop-in** for students from other batches.
- Warns if a student already came to another batch today ("Already came today · 5 pm batch · by Ravi") and asks before marking twice (allowed for extra classes and exams).
- Past days can be corrected; no future days.
- **7-day lock:** a class older than 7 days is read-only. Only the owner can **Unlock** it (and **Lock again**).

### 6.2 Class activities checklist
- The school keeps its own list of activities (e.g. warm-up, kata, kumite, kihon). Owner / managers add, edit, reorder, set "pre-tick" and archive.
- The roll call shows the checklist; pre-ticked ones are saved with the first student marked.
- Each class records what was done, so reports can show how often each student did each activity.

### 6.3 All of today
- Every batch today as one table, grouped by batch; mark students straight from there.
- Pre-ticked activities are saved automatically; **Edit activities →** opens that batch's roll call.

### 6.4 Leave
- On the roll call, a student not marked present can be put **On leave** until a date, with a note.
- Greyed "On leave until 24 Nov"; can't be marked present; **Cancel leave** available.
- Leave days aren't counted as absences.

### 6.5 Holidays
- Month calendar; holidays for all branches or one branch.
- On a holiday the roll call shows "🏖 No classes — <name>" and can't be marked; the home screen shows "Holiday", never "Not taken"; the sensei home shows "No classes".

### 6.6 Today's absentees + WhatsApp
- Lists students who were expected today (home batch day + their attend days), not on leave, not on a holiday, didn't come anywhere, **and** whose batch roll call was taken. Batches with no roll call yet are listed separately.
- **Send** opens WhatsApp to the parent with the absence message.
- **Send to all**: goes through each one ("3 of 12", Send / Skip) and ends with a summary.
- **Message template** per school, editable, with placeholders {child_name}, {date}, {batch_time}, {dojo_name}, live preview, and a "use the standard message" option. Opens with "Namaste <name> 🙏" in India.

### 6.7 Monthly attendance
- Month view per batch / branch: days attended vs scheduled classes, counted from each student's join date.
- Share a student's month to the parent on WhatsApp.

### 6.8 Staff attendance and school visits (20 Dec 2026; built, switched on per school by CoachBoard)

**Turning it on.** Off by default. CoachBoard turns on **Staff attendance** for the school at onboarding (Super Admin → Companies → Edit → Staff tools) and sets **Late after N minutes** (default 10).

**Setting it up for a school (checklist)**
1. CoachBoard: Super Admin → Companies → Edit → Staff tools → turn on **Staff attendance**, set **Late after N min**.
2. Set each branch's location: **Set location** next to the branch (Branches & batches, or Super Admin's branch list), or ⋯ → Staff attendance → **Places**. Add **schools** in Places and set theirs.
3. Add shifts: ⋯ → Staff attendance → tap the sensei → **Shifts → + Add shift**. Shifts give Late, Absent and missed school visits.
4. Senseis check in from **I'm here** on their home.

**Branches and their check-in location**
- Branches are added by CoachBoard up to the branch limit, or by the owner when "Owner can add branches" is on (see 9.3).
- A branch has no location of its own. Each branch automatically gets a **check-in place** with the branch's name, and the location is set on that place: either in **⋯ → Staff attendance → Places → Set location**, or right where the branch is edited (**Set location** next to Edit).
- Set it with **Use my current location** while standing in the branch, or paste a Google Maps link or the numbers (e.g. 17.4874, 78.3528). A link to a named place (a building name) has no exact spot: drop a pin (long-press) and share or copy that. Radius default 150 m.
- Renaming a branch renames its place; archiving a branch stops check-ins there until it's restored.

**Schools (and other places)**
- A school is **not** a branch: no students, batches or fees. It is only a place where staff check in.
- The owner (or a manager with "Manage coaches") adds it in **Places → + Add school** (or **+ Other place**) and sets its location the same way. Places are turned off, never deleted.

**Shifts (optional, but they make it useful)**
- Where: **⋯ → Staff attendance → Today** (or **Month**) → tap the sensei's name → their page → **Shifts → + Add shift**: a label ("Morning", "School"), the days, start and end, and a default place. Two a day is fine.
- **End** stops a shift from today on; its history stays.
- Without a shift, a check-in just counts as present. **Late, Absent and the school "expected vs missed"** need a shift (e.g. a Tue / Thu shift at the school makes a missed Thursday show).

**Checking in (sensei / manager)**
- **I'm here** card on their home: pick the place (starts on the shift's place), tap **Check in**. Optional Check out.
- The phone's location is read **once, at check-in**. It is not tracked after that.
- A check-in is **always saved, never blocked**. The owner sees a chip: ✅ **Verified** (within the radius), ⚠️ **N m away**, or **No location** (location refused, or none set for that place).
- **Late** = more than the grace minutes after the shift start (counted, not deducted). **Absent** is never stored: a shift that ended with no check-in shows Absent.

**What the owner sees**
- "Staff today" line on the home (checked in · late · absent so far · on leave · away from place).
- **⋯ → Staff attendance:** **Today** board (any past day; Mark present, Leave paid / unpaid, Correct: a reason is required and the original is kept), **Month** counts + CSV, **Schools** (visits per school, expected vs missed + CSV), **Places**. Managers need "Manage coaches".
- **Away from place:** a check-in outside the radius is counted: "⚠️ N away from place" on the home line and Today board, an Away column on Month (and in the CSV), and a ⚠️ on that day of the sensei's calendar.
- Senseis see only their own month counts. No salary yet.

---

## 7. Reports

### 7.1 Class reports (owner, managers, senseis — read-only)
- **By day:** each batch that day — "N came", "Not logged", or holiday — with the activities ticked. Tap to open that roll call.
- **By student:** month calendar coloured came / absent / on leave / holiday / not logged; counts; how many times each activity was done; or **Months** view (6 months).
- **By activity:** classes per activity, per batch, last done.
- **Grading:** for each student, belt-eligibility as of today, next belt, classes and activity counts since their current belt.

### 7.2 Monthly reports
- Past months saved once; the current month is live.
- Fee/membership section only for people with the money switch, and only when CoachBoard turns it on.
- PDFs generated on the spot.

---

## 8. Belt grading and certificates
*(Turned on per school by CoachBoard; the belt ladder is set up by CoachBoard.)*

### 8.1 Belts
- The school's belt ladder (e.g. White, Yellow 8th kyu … Brown 1st kyu, Black 1st dan), each with a colour and the minimum months before the next belt.
- Each student's current belt shows as a coloured chip on every list, roll call and profile.
- **Belt history:** every change with date, how it happened (Joined / Entered later / Changed / Exam) and who did it.

### 8.2 Grading exams
1. **Schedule:** date, time, venue (a branch or typed), fee, optional **different fee per belt**, notes. Edit or **Cancel** (kept, never deleted).
2. **Pick students:** only eligible students can be ticked — eligible = enough months on the current belt by the exam date (hold days added). Others show why ("2 mo to go", "Set the belt first", "Highest belt"). Attendance % shown for information. If a belt has a **minimum number of classes** (set per dojo by CoachBoard), students below it are listed under "Short on classes" ("18 of 24 classes"); the owner can still tick them. Filter by branch / batch, search.
3. **Notices:** one WhatsApp per student to the parent: date, time, venue, from → to belt, fee, UPI line. "Sent ✓" tracked; if the date / venue changes, "Send the notices again".
4. **Exam day:** tick **Fee paid**, mark **Pass / Fail**.
5. **Save results:** passed students move up a belt automatically (history updated). **Undo results** if something was wrong.
6. **Tell parent:** result message on WhatsApp (pass or fail wording); cancelled exams have a cancellation message.
- Senseis see everything read-only, **except exam fees** (amounts and who has paid).
- Managers **without See money** run exams as usual but don't see or set exam fees, and the notices they send don't mention the fee.

### 8.3 Certificates
- Certificate number per student, optionally linked to the grading result it came from.
- Unique within the school; stored in capitals.
- Search the student list by certificate number.
- "Passed students without a certificate" shows in Needs attention.
- Owner / managers add and edit; senseis read. Never deleted (edit to fix).

---

## 9. Super Admin (CoachBoard) controls for martial arts schools

### 9.1 Who the school is
| Setting | What it does |
|---|---|
| Company type | Gym = dojo with staff; Individual coach = solo master |
| Business type | Martial arts (Students / Senseis wording, parent details, dojo home) |
| Owner is called | The owner's title, e.g. "Master", "Sensei", "Shihan" (empty = Master for a solo dojo, Owner for a dojo) |
| Manager word | What managers are called (empty = Partner) |
| Home country / currency / other currencies | Dates, phone codes, money |
| Slug | Branded address `<slug>.getcoachboard.com` and login link |
| Logo, banner, banner has branding | The branded login page |
| UPI ID | Added to fee and grading reminders |

### 9.2 People and limits
| Setting | What it does |
|---|---|
| Client limit / PT limit | Maximum active students (on hold counts; archived doesn't). For dojos keep both the same |
| Manager limit | Number of manager logins (0 = none, menu hidden) |
| **Sensei logins** (solo masters only) | Off = master works alone; on = can add senseis |
| Training module | Needed for the Senseis section (Edit warns if off) |
| Staff photos | Owner / sensei / manager photos |

### 9.3 Branches
| Setting | What it does |
|---|---|
| Branches editor | CoachBoard adds / renames / archives branches |
| **Owner can add branches** | The owner/master manages their own branches (for schools charged by students) |
| **Branch limit** | Maximum active branches the owner may have (empty = no limit). Past it: "Your plan allows N active branches. Contact CoachBoard to add more." CoachBoard can always add more |

### 9.4 Grading
| Setting | What it does |
|---|---|
| Belt grading switch | On = belts, exams and certificates appear |
| Add standard belts | One tap: the standard ladder (White, Yellow 8th kyu … Purple 4th kyu, Brown 3rd / 2nd / 1st kyu) |
| Edit / add / turn off belts | Name, colour, kyu / dan, months needed, minimum classes (each dojo has its own) |

### 9.5 Student app
| Setting | What it does |
|---|---|
| Client app | Student logins on / off |
| See their plan, Mark plan days done, Log other activities, See progress, Edit profile | Each part separately (Mark plan days done starts off for solo masters) |
| Membership reports | Fee section in the monthly report |

### 9.6 Copy setup from
- Keep **standard companies** as test accounts (e.g. "Standard – Solo dojo", "Standard – Dojo").
- **Create company → Copy setup from:** fills type, country, currencies and owner word (editable); on Create, copies every limit, switch, client app setting, the belt ladder, class activities and the absence message.
- **Edit → Copy setup from:** lists every change (old → new) before saving.
- Never copied: name, contact, slug, logo, banner, UPI, trial, logins, branches, students, money.
- Never overwrites: belts only into a school with none, activities only missing names, absence message only if none.

### 9.7 Account and billing
- Activate / deactivate (deactivated = every login of that school locked out, nothing deleted).
- Trial, subscription payments, renewal banners.
- Billing by student count: billable = active + on hold; archived free. Daily snapshots and a 90-day trend for CoachBoard; the owner only sees the places notice, never plans or prices.
- Activity flag per school (green / amber / red by last activity).

---

## 10. WhatsApp messages the school can send

All open WhatsApp with the message ready; they go to the **parent** when a valid parent phone is saved, else the student. In India they start "Namaste <name> 🙏".

| Message | From |
|---|---|
| Fee reminder (with UPI) | Home → Fees to collect, student list |
| Absence | Today's absentees (one by one or Send to all) |
| Monthly attendance / progress | Student page → Share progress |
| Grading notice | Grading exam → Notices |
| Grading result (pass / fail) | Completed exam → Tell parent |
| Exam cancelled | Cancelled exam → Tell parent |

---

## 11. Safety and data rules
- **Nothing is ever deleted** by normal use: students, senseis, managers, branches, batches, belts, exams, holidays, leave and certificates are archived, cancelled or turned off, and can be restored.
- Every school's data is isolated from every other school in the database.
- Permissions (manager switches, sensei limits, branch limit, 7-day lock) are enforced by the database, not only the screens.
- Turned-off staff, archived students and deactivated schools are locked out on their next tap.
- Works on any phone; installable as an app; branded login per school.
