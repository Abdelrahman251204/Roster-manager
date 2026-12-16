# Shift Preferences & Roster: Product Requirements Document

| Field | Value |
|---|---|
| **Product** | Roster web app for hospital shift groups ("rooms") |
| **Owner** | Abdelrahman Deghady |
| **Version** | 1.0, 16 Dec 2026 |
| **Status** | Draft for build. Prototype exists; nothing is hosted, saved or shared yet. |
| **Source of rules** | December 2026 maternity-kiosk roster (46 names) as actually built, plus the owner's follow-ups of 16 Dec 2026 |
| **Language** | UI and outbound messages in Egyptian Arabic; this document in English |

**Contents**, [1 Summary](#1-summary) · [2 Problem and context](#2-problem-and-context) · [3 Goals and non-goals](#3-goals-and-non-goals) · [4 Users, roles and permissions](#4-users-roles-and-permissions) · [5 Information architecture](#5-information-architecture--one-account-many-rooms) · [6 Domain model](#6-domain-model) · [7 Computed metrics](#7-computed-metrics) · [8 Rule engine](#8-rule-engine) · [9 Screens](#9-screens) · [10 XLSX round trip](#10-xlsx-round-trip) · [11 Outbound artefacts](#11-outbound-artefacts) · [12 Non-functional requirements](#12-non-functional-requirements) · [13 Open decisions](#13-open-decisions) · [14 Acceptance tests](#14-acceptance-tests) · [15 Out of scope](#15-out-of-scope-for-v1) · [A Arabic strings](#appendix-a--arabic-string-catalogue) · [B Glossary](#appendix-b--glossary)

---

## 1. Summary

A web app where the owner runs several shift groups ("rooms") from one admin account. Each room gets a shareable link, the same shape as a Google Forms link. Anyone who opens it enters their own details, picks their days on a calendar, and can mark at most three days they cannot attend. The app refuses invalid combinations at the moment they are chosen, so nobody submits an impossible plan. The admin then builds the roster from the submitted preferences, adjusts it, exports and re-imports `.xlsx`, and sends every person a message with their days and their fulfilment percentage.

Four jobs:

1. **Collect**, one link per room, preferences entered on a phone, no chat messages or photographed spreadsheets.
2. **Refuse**, rules run inside the form, so invalid plans cannot be submitted in the first place.
3. **Build**, a roster from preferences against per-room coverage targets, with a readable violations list.
4. **Publish**, `.xlsx` for the round trip, one message per person, PDFs for the day-by-day and per-person views.

---

## 2. Problem and context

The December 2026 maternity-kiosk roster is the evidence base. After removing names it was 46 people, each on 14 shifts (10 Long + 4 Night) across 31 days, with Long coverage of 14–17 per day and Night 5–7 per day.

| Fact from that build | Value |
|---|---|
| People in the final roster | 46 |
| Shifts per person | 14 (10 Long + 4 Night) |
| Cells changed in the first balancing pass | 97 |
| Cells changed when coverage targets moved | 180 (across 38 people) |
| Roster versions produced in one day | 10 (`v1` … `v10`) |
| Preferences that arrived as free text in chat | most of them |

Every one of those versions required re-reading preferences, re-checking coverage, re-colouring the workbook, and writing new messages. The same errors came back each round: two nights in a row, a night followed by a Long, people over their quota, and edited workbooks coming back that had to be re-validated from scratch.

---

## 3. Goals and non-goals

**Goals**

- One link per room that anyone in that room can use, on a phone, in under two minutes.
- Every rule enforced at input, with a specific Arabic message naming the conflicting day.
- One admin account above all rooms; per-room dashboards, analytics and management.
- A roster that can be built, adjusted by hand, exported to `.xlsx`, edited in Excel, and re-imported with a diff report.
- A per-person message and PDFs that carry the same numbers the admin sees.

**Non-goals**

- Not an attendance system. Faculty attendance runs on the university system.
- Does not send WhatsApp messages itself. It prepares text; the admin sends.
- Does not invent department rotation rules. It applies the rotation the admin configures.
- No scores, rankings or comparisons shown to the team. Fulfilment percentages are admin-side and personal.

---

## 4. Users, roles and permissions

| Capability | Owner (the user) | Room admin | Submitter | Viewer |
|---|:---:|:---:|:---:|:---:|
| Create a room, set shifts, quotas, daily coverage | ✅ | ✅ (own room) | No |, |
| Change rule limits (10 Long, 4 Night, 4 shifts / 7 days) | ✅ | ⚠️ with owner approval | No |, |
| Open the room's share link and submit preferences | ✅ | ✅ | ✅ until closing | No |
| Edit another person's preferences | ✅ | ✅ (own room) | No |, |
| See all preferences in the room | ✅ | ✅ | own submission only | No |
| Build and edit the roster | ✅ | ✅ | No |, |
| Publish the roster to the room | ✅ | ⚠️ with owner approval | No |, |
| See the published roster | ✅ | ✅ | own days only | ✅ all |
| Export xlsx / PDF / messages | ✅ | ✅ | No | PDF only |
| Delete a room or remove a person | ✅ | No |, | No |
| Audit log (who changed what, when) | ✅ | ✅ (own room) | No |, |

**Identity.** The room link is public to the room, so identity comes from what the person types: full name (three parts, Arabic, as on the faculty list) plus mobile number. The app matches that against the room's roster list. If a name matches more than one entry, the form shows the candidates to pick from. If it matches nothing, the submission becomes an "add me" request to the admin instead of a registration under an unknown name. After submitting, the person gets a short edit code.

**Privacy rules baked in**

1. The share link only accepts submissions. No roster, no other person's preferences, no aggregate counts are visible on it.
2. A submitter sees their own preferences and their own counters only, until the roster is published; then their own days.
3. No ranking, no comparison between people, no score shown to the team.

---

## 5. Information architecture: one account, many rooms

```
Account (owner)
└── Room (a group: people, shifts, rules, dashboard)
    ├── Dashboard      submission progress, roster state, days out of range
    ├── Analytics      coverage, fulfilment distribution, balance, demand
    ├── Management     people, rules, preferences, builder, violations, exports
    └── Project (a month)
        ├── Submissions (one per person)
        ├── Preferences (per person per day)
        └── Assignments (the roster) + exports + message set
```

**Per room vs shared**

| Thing | Scope | Note |
|---|---|---|
| People and their codes | per room | the same name may exist in two rooms; preferences and counters stay separate |
| Shift types, quotas, daily coverage | per room | one room may have Long + Night only, another Long + Night + Morning |
| Preferences, roster, versions, exports | per room | every export is bound to one room and one month |
| Dashboard and analytics | per room | coverage, fulfilment, violations, who has not submitted |
| Rules and thresholds (`R-01` … `R-18` and the build/import rules) | per room | every room carries its own rule set: the owner enables, disables and sets each threshold himself. There is no global rule set and no shared catalogue to inherit from. |
| Message and PDF templates | shared | injected with room name and month |
| Account, roles, audit | shared | one account, per-room permissions |

**Isolation rules**

- Every read and write is scoped to a room; a room admin cannot see another room, including in search.
- Every export carries the room name, the month and the version number in its first row and last page.
- Moving a person between rooms is audited and does not carry their preferences across.
- Archiving a room keeps everything readable and exportable and closes its intake.

**Rooms home (the landing screen).** A table: room · people · submitted % · roster state · days out of range · last update · "Open". Above it: "3 rooms, 132 people, two rooms need a decision today". Below it: "New room" and "Copy settings from a room".

---

## 6. Domain model

```ts
type Shift = 'L' | 'N' | 'M';           // Long | Night | Morning

interface Account {
  id: string;
  name: string;
  roomIds: string[];                     // rooms this account can open
  role: 'owner' | 'admin';
}

interface Room {
  id: string;
  name: string;                          // "كشك ولادة", "قسم النسا"
  shiftTypes: Shift[];                   // L+N, or L+N+M
  shareLink: string;                     // the Forms-style link handed to the group
  shareLinkState: 'open' | 'closed';
  shiftHours: Record<Shift, { start: string; end: string }>;  // L 08:00-17:00, N 20:00-08:00, M 08:00-14:00
  daily: Record<Shift, { min: number; max: number; byWeekday?: Record<string, { min: number; max: number }> }>;
  perPersonQuota: Partial<Record<Shift, number>>;   // set per room by the owner; kashk starts at { L: 10, N: 4 }
  capacityBehaviour: 'accept_and_flag';  // a full day never blocks; the person is told and priority decides
  rules: Record<string, { enabled: boolean; severity: 'block' | 'warn'; params: Record<string, number> }>;
  rosterNames: Array<{ name: string; phone?: string }>;  // uploaded as JSON when the room is created
  rotation?: { departments: string[]; quotaPerPerson: Record<string, number> };
  projects: string[];                    // months
  adminIds: string[];
  templateFrom?: string;                 // copy settings from another room
  status: 'open' | 'closed' | 'archived';
}

interface Project {                      // one month inside a room
  id: string;
  roomId: string;
  name: string;                          // "كشك ولادة, يناير 2027"
  month: string;                         // "2027-01"
  shiftTypes: Shift[];
  status: 'draft' | 'intake_open' | 'intake_closed' | 'published';
  intakeOpensAt: string;
  intakeClosesAt: string;
  peopleCount: number;                   // computed
  firstDayLock?: Record<string, Shift | null>;  // keep day 1 exactly as supplied
}

interface Person {
  id: string;
  code: string;                          // stable key, never reused
  fullName: string;                      // Arabic, three parts, as on the faculty list
  phone: string;                         // entered by the person, never exported
  roomId: string;
  protected?: boolean;                   // builder must never change this person's preferences
  mirrorOf?: string;                     // "same as X"
  mirrorTolerance?: number;              // default 2 shifts difference
  excluded?: boolean;                    // removed from the roster, never returns automatically
  status: 'not_submitted' | 'submitted' | 'edited_after_submit';
}

interface Submission {
  id: string;
  roomId: string;
  projectId: string;
  personId: string;
  editToken: string;                     // short code shown after submit; opens editing until closing
  offDays: number;                       // computed; max 3
  sourceLink: string;
  submittedAt: string;
  updatedAt: string;
}

interface Preference {                   // one cell: one person, one day
  personId: string;
  date: string;                          // unique with personId
  shift: Shift;
  unavailable?: boolean;                 // "I cannot attend", never assigned
  note?: string;                         // private to the person and the admin
  updatedAt: string;
}

interface Assignment {                   // the roster cell
  personId: string;
  date: string;
  shift: Shift;
  roomId?: string;                       // when the room rotates through departments
  source: 'preference' | 'build' | 'manual' | 'import';
  changedFromPref: boolean;              // drives the red cell in xlsx
  version: number;
}

interface Rule {
  code: string;                          // R-01 … R-18, plus the build and import rules
  scope: 'intake' | 'build' | 'import' | 'all';   // evaluated inside the room that owns it
  severity: 'block' | 'warn';
  params: Record<string, number | string>;
  message: string;                       // the exact Arabic sentence the person sees
}

interface ExportJob {
  version: number;                       // increments on every export
  fileHash: string;                      // fingerprint of the file the system produced
  diff?: { cells: number; people: string[] };
  violations?: Array<{ personId: string; date: string; rule: string; message: string }>;
}
```

**Why `Preference` and `Assignment` are separate tables.** They are never written over each other, so the system can always answer "this person asked for 12, got 12, three days changed" without remembering anything. That is the source of the fulfilment percentage and of the red cells in the workbook.

---
## 7. Computed metrics

**7.1 Daily coverage.** For every day, shift and room: headcount, compared against that room's `min`/`max`. Out-of-range days are flagged with the gap: "Night on 6 Jan: 9, maximum is 7".

**7.2 Fulfilment percentage.** Per person: assignments that match a submitted preference ÷ preferences submitted. A person who asked for 13 and got 12 is at 92%. People who never submitted are excluded and labelled "ما سجّلش" rather than scored 0.

Overall = total matched ÷ total requested. December's final roster landed at 84.3% (535 of 635).

| Band | Colour | Where it appears |
|---|---|---|
| above 90% | green | fulfilment table, PDF, xlsx |
| 70–80% | yellow | same |
| anything else | white | same, with the real number, never a fabricated figure |

**7.3 Balance and load.** Per person: Long 10/10, Night 4/4, total 14, can't-attend days 3, maximum shifts in any 7 days 4, all visible live while submitting. When rotation is on: days per department must be equal within 1, except a department with a fixed quota (e.g. private medicine 4 of 14).

**7.4 Feasibility pre-flight.** Before any build, the arithmetic runs first and speaks in the admin's terms:

> «46 شخص × 14 شيفت = 644 شيفت في الشهر. اللونج: 460 شيفت ÷ 31 يوم = 14.8 في اليوم، وإنت طالب 15 على الأقل, يعني مستحيل. اختار: يا الحد الأدنى للونج يبقى 14، يا اللونج لكل شخص يقل، يا الشهر يبقى فيه ناس أكتر.»

When the numbers are consistent it says so, plus the cost: "Long 14–17 and Night 5–7 are consistent, but that means some days at 17 and some at 14, and most people will land below 90% fulfilment."

---

## 8. Rule engine

Rules run at three points: **intake** (while the person taps), **build** (auto-build and every manual edit), **import** (a returned workbook). The numbering runs R-01 to R-18 with R-07 retired, so references stay stable. `block` refuses the action; `warn` records it and lets it through, flagged.

### 8.1 Intake rules (17 active, one retired)

| ID | Rule | Severity | Exact message the person sees |
|---|---|---|---|
| R-01 | No two consecutive nights | block | «مينفعش نايتين ورا بعض. عندك نايت يوم 6 يناير، فمينفعش تحط نايت يوم 7 كمان.» |
| R-02 | A night locks the following day (24h) | block | «بعد النايت مفيش شيفت تاني يوم. نايت يوم 6 معناها يوم 7 راحة، فشيل شيفت يوم 7 الأول.» |
| R-03 | Long cap per person | block | «الحد بتاعك 10 لونج وإنت خلصتهم. لو محتاج تزوّد، قول للأدمن يفتحلك استثناء.» |
| R-04 | Night cap per person | block | «الحد بتاعك 4 نايت وإنت خلصتهم. اختار لونج أو مورنينج.» |
| R-05 | Max 4 shifts in any 7 days | block | «الحد الأقصى 4 شيفتات في أي 7 أيام. الأيام من 5 لـ 11 يناير فيهم 4 خلاص، فاليوم ده لازم يبقى راحة.» |
| R-06 | No more than 5 consecutive days off | warn | «فيه 6 أيام ورا بعض فاضيين (من 12 لـ 17). الحد 5، فلو ده مش مقصود حط شيفت في اليومين دول.» |
| R-08 | "Can't attend" plus a shift on the same day | block | «اليوم ده عامل «مش متاح». شيل علامة «مش متاح» الأول لو عايز تحط عليه شيفت.» |
| R-09 | Shift type not enabled in this room | block | «الغرفة دي فيها لونج ونايت بس، مفيش مورنينج.» |
| R-10 | Day outside the project month | block | «اليوم ده بره الشهر اللي بتسجّل فيه.» |
| R-11 | After the closing time | block | «التسجيل قفل يوم 28 ديسمبر الساعة 11:59 بالليل. لو محتاج تعديل، كلّم الأدمن.» |
| R-12 | Same day twice | block | «إنت حاطط يوم 9 قبل كده. عدّل الموجود بدل ما تضيف جديد.» |
| R-13 | Day + shift already full | warn only, never blocks | «النايت يوم 12 اتملى قبلك (إنت رقم 8 من 7). رغبتك اتسجلت، بس احتمال كبير يتغيّرلك اليوم ده.» When the person is still inside the cap by submission time: «النايت يوم 12 اتملى (7 من 7)، بس إنت سابق اللي سجّلوا بعده، فاليوم ليك لحد دلوقتي.» |
| R-14 | Empty submission | block | «لسه ما حطّتش أي شيفت. اختار أيامك الأول وبعدين ابعت.» |
| R-15 | Name does not match the room's roster list | block | «الاسم اللي كتبته مش مطابق للاسم اللي في الكشف. اكتب اسمك بالثلاثي زي الكلية، ولو الاسم مكتوب غلط في الكشف كلّم الأدمن.» |
| R-16 | Mirror differs by more than tolerance | warn | «إنت متسجّل «زي عادل أحمد». رغبتك مختلفة عنه في 3 شيفتات والمسموح 2. لو ده مقصود قول للأدمن.» |
| R-17 | Max 3 "can't attend" days | block | «الحد 3 أيام مش متاح. إنت مسجّل 3 خلاص، فلو محتاج تغيّر شيل يوم من التلاتة الأول.» |
| R-18 | Priority by submission time | applied, not refused | whoever submitted first keeps the slot on an oversubscribed day. Later submitters are flagged, named in the violations panel, and told in their own message where they stand: «إنت رقم 8 من 7، فممكن يتغيّر». |

**R-01 and R-02 are the same physics, deliberately split.** Long runs 8am–5pm and Night 8pm–8am, so any shift the day after a night means 24 hours on the floor or more. The general rule is therefore "a night closes the next day", which already forbids two nights in a row; the two messages exist separately because the owner asked for each of them by name.

**No second priority layer.** The form has one negative signal only: "can't attend" (R-17), capped at 3. An earlier "important day" flag was dropped on 16 Dec 2026; R-07 is retired and its number is left unused so existing references do not shift. Anything a person wants is expressed by picking that day and its shift.

### 8.2 Build rules (13)

| ID | Rule | Effect |
|---|---|---|
| R-29 | Feasibility pre-flight (people × quota vs coverage × days) | refuses to build, shows the arithmetic |
| R-30 | Intake closed, submitted count sane | asks whether to build on what exists or wait |
| R-20 | Every day ≥ minimum coverage | lists the short day and the nearest available person |
| R-21 | Every day ≤ maximum coverage | «اللونج يوم 13 فيه 18 والحد الأقصى 17. شيل واحد.» |
| R-22 | Every person at exactly their quota | «6 أشخاص ناقصين شيفت: عادل (9 من 10 لونج)، صابر (3 من 4 نايت)...» |
| R-23 | Protected people untouched | «رغبة عبد الرحمن شاكر اتغيّرت في 3 أيام. ده ممنوع إلا لو إنت قلته.» |
| R-24 | Mirror pairs within tolerance | «عبدالله مدحت وعادل أحمد فرقهم 4 شيفتات والمسموح 2.» |
| R-25 | One person, one room per day | «شيماء السعيد متعيّنة يوم 9 في «باطنة خاصة» و«CCU».» |
| R-26 | First day kept as supplied (if locked) | manual edit needs explicit confirmation |
| R-27 | Excluded people never return | «صبري شعبان موجود في الملف المستورد وهو مشال من الروستر.» |
| R-28 | Can't-attend days never assigned | «هاجر عاملة يوم 20 «مش متاح» وهو متعيّن لها. شيل الشيفت.» |
| R-31 | R-01 / R-02 re-checked on every manual edit | refuses the edit |
| R-32 | Every edit written to the audit log | who, what, when, from which version |

### 8.3 Import rules (7)

| ID | Rule | Effect |
|---|---|---|
| R-40 | File must match the template (columns and day count) | «الملف فيه 30 عمود يوم بدل 31، وعمودين زيادة اسمهم «ملاحظات». نزّل القالب من جديد واملاه.» |
| R-41 | Every name maps to a known person | «3 أسماء مش متطابقة: «عبدالرحمن شاكر محمد» (ممكن يكون عبد الرحمن شاكر)، ... اختر لكل واحد.» |
| R-42 | Cell value is `L`, `N`, `M` or empty | «يوم 12 عند عادل فيه «Long» بالنص. استخدم L أو N أو M بس.» |
| R-43 | Nothing saved while violations exist | «14 مخالفة في الملف. مفيش حاجة اتحفظت. عدّلهم في الملف أو في الشاشة، أو وافق على استثناء مكتوب السبب.» |
| R-44 | Diff report on every import | «النسخة v11: 180 خانة اتغيّرت عند 38 شخص. أكبر تغيير: شيماء جمال (6 أيام).» |
| R-45 | Computed columns ignored | the app recalculates; typed totals are not trusted |
| R-46 | Red fill is presentation only | the value is the truth; erasing the colour changes nothing |

### 8.4 Evaluation notes

- Rules are pure functions of `(preferences, assignments, room config)` so intake, build and import share one implementation.
- The rolling 7-day check evaluates every window that contains the touched day, not just the week containing it.
- A `warn` produces a flag on the cell and a row in the violations panel; it never disappears on its own.
- Capacity never blocks. An oversubscribed day is accepted and flagged, and R-18 decides the order: submissions are ranked by their timestamp, the earliest keep the slot, the rest are flagged as likely to change. Every person's message lists the days where they are at risk and their position on each.
- Exceptions (a rule overridden by the admin) require a written reason and are counted per project, so a rule that collects many exceptions shows up as a rule that needs changing.

---

## 9. Screens

### 9.1 The person (7 screens, phone first)

**0 · Open the room link.** Room name, month, one line of the core rules («النايت بيقفل اليوم اللي بعده، وأقصى 4 شيفتات في أي 7 أيام، و3 أيام مش متاح كحد أقصى»), and the closing countdown. No names, no preferences, no counts of other people.

**1 · بياناتك.** Two fields: full name (three parts) and mobile. As the person types, the room's uploaded name list offers autocomplete suggestions; picking one fills the exact spelling from the roster. If the typed name matches more than one entry, the candidates are shown to pick from. If it matches nothing: «اسمك مش في كشف الغرفة. ابعت طلب إضافة، والأدمن هو اللي يضيفك», and the form stops there.

**2 · The month grid.** 31 cells: day number, weekday, the chosen shift as a coloured chip, a marker for "can't attend", and a "مليان" badge when that day and shift are over the cap. Below the grid, live counters.

**3 · Day sheet.** Opens from any day: full date, `لونج` / `نايت` / `مورنينج` (only if the room has it) / `مش متاح` / `امسح اليوم`, plus the current load for that day and shift («اليوم: 6 من 7»). A refused choice keeps the sheet open with the rule's message inside it.

**4 · Review and submit.** Days in date order, totals, can't-attend days, and any flags (over-subscribed day, long stretch of days off). Then: «اتسجلت. كودك للتعديل: K-041-8F. تقدر تعدّل لحد 28 ديسمبر 11:59 بالليل.»

**5 · After the roster is published.** Their own days only, in the same grid, with «رغبتك اتحققت 12 من 13 (92%)» and any changed day spelled out («اتغيّر لك يوم 20: طلبت لونج، والروستر نايت»). A "copy my days" action produces a WhatsApp-ready list.

**6 · Edge states.** Intake closed: grid readable, controls disabled. Not on the list: blocked with the admin's name. Edit code lost: name + mobile re-opens the submission until the closing time.

### 9.2 The admin (11 screens)

| Screen | Contents | Decision it serves |
|---|---|---|
| 0 · Rooms | every room: people, submitted %, roster state, days out of range, last update, and its share link; "New room" asks for name, shifts, quotas, rules and a JSON file of names; "Copy settings from a room" | which room to open, whether to create one |
| 1 · Room home | month status, submitted vs total, closing date, latest roster version | open or close intake |
| 1b · Analytics | coverage per day, fulfilment distribution, shift balance, most-requested days, month-over-month | where to intervene |
| 2 · Rooms and counters | shifts per room, daily min/max, per-person quota, capacity mode | the numbers the build runs on |
| 3 · Rules | the rule catalogue with toggles, parameters and severity per room | tighten or relax |
| 4 · People | list: name, code, room, protected, mirror of, excluded, submission state | add, remove, protect, mirror |
| 5 · Submission tracking | who submitted, who did not, share of the room, most-requested days, empty days | who to remind, whether to extend |
| 6 · Preferences | people × days grid, filters (room, shift, day, can't-attend only) | see the whole picture before building |
| 7 · Builder | "Build from preferences", then an editable grid: tap a cell to change a shift; coverage bar per day, per-person counters, violations count, expected fulfilment, all live | accept the build or fix it by hand |
| 8 · Violations | one row per violation: code, person, day, message; "fix" or "exception" (reason required, logged) | fix or override |
| 9 · Export / Import | xlsx (with version), PDFs, import with diff and violations | which version goes out, accept the return |
| 10 · Messages & audit | one prepared message per person, copy all, CSV export; audit log below | who to send, who changed what |

**Creating a room.** Name, shift types (Long / Night / Morning), per-shift hours, per-person quotas, daily coverage, and that room's rule set. Then a JSON file of names, which becomes the room's roster and the autocomplete source on its share link:

```json
[
  { "name": "عبدالله محمد عبدالله", "phone": "01000000000" },
  { "name": "شيماء السعيد محي" }
]
```

Accepted shapes: an array of strings, or an array of objects with `name` (or `fullName`) and an optional `phone`. The upload reports how many names it read and rejects a file that yields none, so a bad export is caught at creation rather than at the first submission.

**The builder is the screen that matters.** Top: a coverage strip per day (Long and Night bars), green inside the range, amber on the boundary, red outside. Below: the people × days grid; a cell whose value differs from the preference is tinted, a cell that breaks a rule is outlined in red. Above the grid: "14 violations · 3 days out of range · expected fulfilment 84%". Every edit recalculates and writes to the audit log in the same action.

**What the app will not do:** send WhatsApp messages on its own, or message anyone without the admin seeing the text first.

---
## 10. XLSX round trip

### 10.1 The template

One workbook, sheets in this order:

| Sheet | Contents | Rules |
|---|---|---|
| **الروستر** | one row per person: `code \| name \| room` then 31 day columns (day number with the weekday under it), then computed `L \| N \| M \| total` | cells are `L`/`N`/`M` or empty; a cell changed from the preference is tinted red; no borders, no merged cells, one header row |
| **الرغبات** | the same shape, filled with the preferences as submitted, plus a per-day «مش متاح» marker | read-only; edits here are ignored |
| **التغطية** | one row per day: Long, Night, Morning counts, and the gap to min/max | computed, never imported |
| **النسب** | one row per person: requested, achieved, percentage, band colour | computed |
| **الأقسام** | (when rotation is on) person × department: days in each | computed |

### 10.2 Import pipeline

1. **Upload.** The admin uploads from the export screen. Template check first (R-40).
2. **Match.** Every name to a person by code, then by full name (R-41). Unmatched names are flagged and never silently dropped.
3. **Validate.** 18 intake rules + coverage + quotas + build rules (R-43). Any violation stops the save and lists itself with code, person and day.
4. **Diff.** Cells changed, people affected, biggest change, compared against the previous version (R-44).

### 10.3 Exceptions

An admin may override a violation, but every exception needs a written reason ("her birthday", "the whole team is travelling") and is logged with the name, time and rule code. The project home shows the exception count, so a rule that collects many exceptions reads as a rule that needs changing.

### 10.4 Why both sheets

Keeping preferences and assignments separate is what lets a returned workbook be diffed instead of re-derived: the app can say "three cells changed for Adel, one for Shaimaa" instead of wiping and redistributing. That was the cost of every December version.

---

## 11. Outbound artefacts

### 11.1 The per-person message (verbatim template)

```
أهلًا {الاسم} 👋
روستر {الغرفة}, {الشهر} نزل.
أيامك ({عدد} شيفت):
{اليوم} {التاريخ}, {الشيفت} ({المواعيد})
...
رغبتك اتحققت: {المتحقق} من {المطلوب} ({النسبة}%).
اتغيّر لك يوم {اليوم}: طلبت {الأصلي}، والروستر {النهائي}.
أيام عليها زحمة، وترتيبك فيها:
{اليوم}, {الشيفت}: إنت رقم {ترتيبك} من {الحد}، فممكن يتغيّر.
الأولوية باللي سجّل الأول.
لو فيه حاجة غلط، كلّمني قبل {آخر ميعاد}.
```

Rules: days in date order; every day on one line with weekday, date, shift and hours; the percentage line is omitted for people who never submitted; the changed-day line appears only when something changed; the crowding block appears only for days where the person is ranked outside the cap, with their position on each (R-18). Output is copyable text plus a `.csv` with one row per person (name, message) for any messaging tool. **The app never sends.**

Shift hours: Long 08:00–17:00, Night 20:00–08:00, Morning 08:00–14:00.

### 11.2 Three PDFs

1. **Day by day**, one page per day: weekday and date, then Long / Night / Morning columns with names and the headcount above each column. Friday and Saturday carry a different background.
2. **Fulfilment**, a table of name, requested, achieved, percentage and a coloured bar (green above 90%, yellow 70–80%, white otherwise), with the overall percentage, the lowest and the highest on top.
3. **Before and after**, in roster order: original preference, final roster, difference, percentage. Produced whenever a workbook returns or a new version is created.

Every PDF carries the project name, version number, export date and the number of people, so any file that leaves the app can be identified.

---

## 12. Non-functional requirements

**12.1 What a real share link needs**

| Requirement | Why, and what breaks without it |
|---|---|
| Something running 24/7 | the page must be reachable whenever a person opens it; a file on a phone is not a link |
| A database | every submission must persist the moment it is made; without it a closed tab loses the plan and coverage cannot be computed |
| Identity per person | name + mobile matched against the room's list, plus a short edit code; without it anyone can edit anyone's submission |
| Short domain over HTTPS | a link that can be typed into WhatsApp and opens without a security warning |
| Permissions and an audit log | who is an admin, who sees what, and who changed what |
| Backups | the month's roster is built on those submissions |

Not needed: a store app, a password per person, a server in someone's home.

**12.2 Security and data handling**

- Submission endpoints are scoped to one room and one open project; a closed project rejects writes.
- Phone numbers are never included in any exported file that circulates.
- The edit code is single-purpose and revocable; regenerating it invalidates the old one.
- Every write (submission, edit, build, manual change, import, exception, publish) is audited with actor, timestamp and before/after.
- Room isolation is enforced server-side, not only in the UI.

**12.3 Mobile and language**

- Phone first: 320px and 390px must be fully usable; controls at least 44px; the grid readable without zooming.
- Egyptian Arabic UI, with technical terms in Latin script inside Arabic text (Long / Night / Morning, xlsx, PDF). Numbers in Latin digits, as the owner writes them.
- All user-facing Arabic strings live in one catalogue (Appendix A) so the wording shown to people stays exact.

**12.4 Performance**

- Intake grid interactive under 100ms per tap on a mid-range phone; validation is client-side for immediacy and re-checked server-side on submit.
- Building a 46 × 31 roster is a batch job; the UI shows progress and the resulting violations.

---

## 13. Open decisions

Rows marked **Answered** are settled by the owner's message of 16 Dec 2026. The rest carry the default the build will use until he says otherwise.

| # | Decision | Default |
|---|---|---|
| 1 | First project: maternity kiosk or gynaecology department? | **Answered:** the kiosk first; the gynaecology room follows with Morning enabled |
| 2 | How many people will submit? | 46 in the kiosk, 43 in gynaecology (December rosters); the real numbers come from each room's JSON upload |
| 3 | What "room" means: physical rooms inside one unit, or departments (general medicine / private medicine / CCU), or both? | **Answered:** a room is a group; the owner creates one per group and sets everything inside it |
| 4 | Is Morning part of the first project, and what are its hours? | **Answered:** Morning 08:00–14:00, enabled per room |
| 5 | Quotas still 10 Long + 4 Night per person? | **Answered:** quotas are set per room by the owner; 10 Long + 4 Night is the kiosk's starting point only |
| 6 | When a day and shift fill up during intake: block or accept with a flag? | **Answered:** accept, tell the person it is full and that the day will most likely change; priority by submission time decides (R-18) |
| 7 | Are important days kept? | **Answered:** dropped. Only «مش متاح» remains, capped at 3 |
| 8 | Protected people and mirror pairs: rules in the app with a name list, or admin notes? | rules, list set per room and per month |
| 9 | Must the name match the room's roster list before a submission is accepted? | yes; otherwise it becomes an "add me" request |
| 10 | Closing date, and who can edit afterwards? | three days before the month starts; afterwards admin only |
| 11 | Is department rotation active this month? | yes, as in December: private 4, general 5, CCU 5 |
| 12 | Language of screens and messages? | Arabic, with Latin technical terms inside it |
| 12b | Who owns the rule set? | **Answered:** the owner, per room. Each room carries its own rules and thresholds; nothing is inherited from a global set |
| 13 | Editing after submit: short code, or name + mobile? | both: code first, name + mobile as the fallback |
| 14 | Who may create an exception to a rule? | the owner only, with a written reason, logged |
| 15 | How many rooms at launch? | two: maternity kiosk and gynaecology |
| 16 | Can one person belong to more than one room in the same month? | no; preferences and counters stay with the room they were submitted in |
| 17 | Who else gets admin rights on a room? | nobody at first; add a room admin when needed |

---

## 14. Acceptance tests

| # | Test | Expected |
|---|---|---|
| T-01 | Try a second consecutive night | refused with R-01 naming both days; counters unchanged |
| T-02 | Night on 6, Long on 7 | refused with R-02 |
| T-03 | A fifth shift in any 7 days | refused with R-05, naming the window |
| T-04 | An eleventh Long | refused with R-03 |
| T-05 | A fourth "can't attend" day | refused with R-17; counter stays 3 of 3 |
| T-06 | Submit after the closing time | refused; grid readable only |
| T-07 | Open the room link and enter a name that is not on the list | blocked with R-15 and an "add me" path; no submission created |
| T-08 | Build with impossible numbers (15 Long/day) | feasibility message with the arithmetic; nothing distributed |
| T-09 | A valid build | every day inside its range, every person at quota, zero violations |
| T-10 | Export xlsx, re-import unchanged | zero diff, zero violations |
| T-11 | Edit three cells in Excel and import | report names the three cells and the people; change saved |
| T-12 | Import a file with two consecutive nights | nothing saved; violation list with code, name, day |
| T-13 | Per-person message | days and percentage match the roster; no other person's name appears |
| T-14 | Day-by-day PDF | one page per day, headcount above each column, hours correct (Long 8–5, Night 8pm–8am) |
| T-15 | Open a second room from the same account | only that room's data; nothing from the first room appears |
| T-16 | A room admin tries to open another room | refused; no data leaks |
| T-17 | Edit a submission with the code, then with name + mobile | both reopen the same submission; no duplicate created |
| T-18 | Two people submit the same full day, one after the other | both accepted; the earlier one keeps the slot; the later one is flagged and told their position; the message of each names the day |

---

## 15. Out of scope for v1

- Sending messages itself (WhatsApp/SMS), and delivery receipts.
- Payroll, hours worked, attendance reconciliation.
- Swap requests between people after publication (a natural v2: two people agree a swap, the admin approves, the rules re-run).
- Native mobile apps.
- Multi-language UI beyond Arabic.

---

## Appendix A: Arabic string catalogue

User-facing strings, kept verbatim so the wording people see does not drift.

**Validation and rules**, see the messages column in §8.1, §8.2 and §8.3.

**Labels**

| Use | String |
|---|---|
| Long / Night / Morning | `لونج` / `نايت` / `مورنينج` |
| Can't attend | `مش متاح` |
| Clear day | `امسح اليوم` |
| Submit | `ابعت رغبتي` |
| Submitted | `رغبتك وصلت` |
| Your details | `بياناتك` |
| Full name | `الاسم بالثلاثي` |
| Mobile | `الموبايل` |
| Counters | `عدّاداتك` |
| Days off used | `أيام مش متاح` |
| Max shifts in 7 days | `أقصى شيفتات في 7 أيام` |
| Room link for people | `لينك الغرفة للناس` |
| Copy the link | `انسخ اللينك` |
| Open the room | `افتح الغرفة` |
| Dashboard / Analytics / Management | `الداشبورد` / `التحليلات` / `الإدارة` |
| Fulfilment | `نسبة التحقيق` |
| Out of range | `بره النطاق` |
| Violations | `مخالفات` |
| Roster | `الروستر` |
| Preferences | `الرغبات` |
| Coverage | `التغطية` |
| Version | `النسخة` |

**Standing sentences**

- «اللينك ده مفتوح لأي حد في الغرفة. اكتب اسمك زي الكشف بالظبط، وبعدها اختار أيامك.»
- «دوس على أي يوم تختار شيفته، أو تقول «مش متاح» (٣ أيام بحد أقصى).»
- «النايت بيقفل اليوم اللي بعده، وأقصى 4 شيفتات في أي 7 أيام.»
- «اسمك مش في كشف الغرفة. ابعت طلب إضافة، والأدمن هو اللي يضيفك.»
- «التسجيل قفل. أي تعديل بقى من الأدمن.»

---

## Appendix B: Glossary

| Term | Meaning |
|---|---|
| **Room** | A group the owner runs: its own people, shifts, quotas, rules and dashboard. One account sits above all rooms. |
| **Project** | One month inside a room: submissions, preferences, roster, exports. |
| **Long** | Day shift, 8am–5pm. |
| **Night** | 8pm–8am. A night closes the following day. |
| **Morning** | Present in some rooms only; hours not yet defined. |
| **Quota** | Shifts a person must reach in the month (10 Long + 4 Night in December). |
| **Coverage** | Headcount per day and shift, bounded by that room's minimum and maximum. |
| **Fulfilment** | Share of a person's submitted preferences that survived into the roster. |
| **Protected** | A person whose preferences the builder must never change. |
| **Mirror** | A person rostered like another, allowed to differ by at most N shifts. |
| **Exception** | A rule overridden by the admin, with a written reason, logged. |
