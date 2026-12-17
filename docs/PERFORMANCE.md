# Performance, load capacity & doctor XLSX — round 4 (2026-12-17)

Measured locally, never against live prod. Harness: `node scripts/load-test.mjs`
(module profile + real Worker on in-memory SQLite fake-D1, same pattern as
`tests/round3.test.mjs`; `--module-only`, `--concurrency`,
`--d1-latency-ms=N`, `--levels=…`). Full run ≈ 10 s. Numbers below are from
2026-12-17 runs on this VM while other agents were also working, so treat
absolute ms as ±50% — the ordering and the ceilings are the durable part.
Local SQLite is synchronous/single-process: it measures CPU + serialisation
cost honestly, but Cloudflare runs many isolates in parallel while each D1
database is single-threaded and processes queries one at a time
(Cloudflare D1 limits docs). `--d1-latency-ms=1` models a 1 ms/query DB hop.

## Verdict

- **The 46-student rush is fine.** All 46 doing info → identify → submit
  simultaneously (distinct phones/IPs): 143 requests, **0 errors**, wall
  0.33 s local (0.52 s with modelled 1 ms/query D1), submit p50 100 ms /
  p95 271 ms local (345/368 ms modelled). Sequential submit is p50 ≈ 5 ms.
- **Comfortable simultaneous capacity ≈ 100 students** (submit p95 0.71 s
  local, 1.05 s modelled, 0 errors). Degradation starts after 100; at 200
  concurrent submit p95 is 2.7 s local / 4.2 s modelled, still **0 errors** —
  it gets slow, it does not fall over. Real edge numbers will differ
  (parallel isolates help CPU; D1 serialisation and network hurt), but the
  shape — fine at group size, queueing at 4× group size — is structural.
- **One real rush failure mode found: shared IP.** 46 submits from one IP
  (campus NAT / one hotspot): **40 OK, 6 × HTTP 429** — the per-IP submit
  bucket is 40/min (`handlePublic` limits). Students on their own mobile
  data are unaffected; a lecture-hall Wi-Fi rush will hit this. See
  recommendations.
- **The binding free-tier ceiling is CPU, not requests.** Builder alone is
  0.7–1.2 s CPU at 46 people vs the Workers Free 10 ms CPU/invocation
  limit. If this account is on Workers Free, build/export/messages/login
  are all far over 10 ms locally and live behaviour needs verifying against
  the actual plan; Workers Paid ($5/mo) removes the practical problem.

## Concurrency (distinct IP per student; info → identify → submit, + owner browse every 10th)

| concurrent | requests | wall | errors | submit p50 | submit p95 | identify p95 |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 31 | 41 ms | 0 | 22 ms | 28 ms | 8 ms |
| 25 | 78 | 114 ms | 0 | 50 ms | 83 ms | 17 ms |
| **46** | **143** | **333 ms** | **0** | **100 ms** | **271 ms** | **35 ms** |
| 50 | 155 | 294 ms | 0 | 120 ms | 217 ms | 44 ms |
| 100 | 310 | 951 ms | 0 | 349 ms | 706 ms | 149 ms |
| 200 | 620 | 3,563 ms | 0 | 1,271 ms | 2,687 ms | 463 ms |

With modelled 1 ms/query D1 latency: 46 → wall 523 ms, submit p95 368 ms;
100 → 1,588 ms / 1,051 ms; 200 → 6,070 ms / 4,232 ms. Errors stay 0 at
every level. Same-IP 46-submit rush: 40 OK + 6×429, p95 103 ms.

Why submit dominates: one submit executes **40 D1 statements** (incl. the
19-statement `batch()` that rewrites preferences) and loads the full
project state **twice** (`projectState` before, fresh `projectState` +
`priorityRanks` after, for R-13 warnings). Identify is 11 statements and
also loads full state. Every public request first loads all people in the
room, including autocomplete. That fan-out, serialised through one D1
database, is the queue.

## Endpoint profile (46-person room, sequential, after 46 submits)

| endpoint | time | D1 statements | payload |
|---|---:|---:|---:|
| GET /api/health | 0.5 ms | 1 | 0.1 KB |
| GET public info | 2.0 ms | 3 | 0.9 KB |
| POST public autocomplete | 1.3 ms | 3 | 0.6 KB |
| POST public identify | 2.7 ms p50 (×46) | 11 | 1.1 KB |
| POST public submit | 4.8 ms p50, 7.2 p95 (×46) | **40** | — |
| GET /api/rooms (1 room) | 0.7 ms | 7 (N+1 per room) | 1.2 KB |
| GET /api/rooms/:id | 1.6 ms | 8 | 29.8 KB |
| GET /api/projects/:id | 17.8 ms | 9 | **191 KB** |
| POST build (46) | 811 ms | 840 (830-stmt batch) | 0.5 KB |
| GET export.xlsx | 26.5 ms | 12 | 225 KB |
| GET messages | 19.2 ms | 9 | 98 KB |
| GET pdf html | 8.1 ms | 10 | 49 KB |
| POST signup/login (PBKDF2 100k) | ~39 ms | 45 first call (migrate) | — |

## Module profile

| operation | 46 people (M4+L10+N4) | 200 people (L10+N4) |
|---|---:|---:|
| intake validation / submit | p50 <0.1 ms | p50 <0.1 ms |
| R-18 priority ranks | 11 ms first call, ~2 ms warm | 1.7 ms |
| **builder** | **714–1,179 ms**, 828 assignments, 0 violations, 91.4% fulfilment | **1,122–2,006 ms**, 2,800 assignments, 0 violations, 98.1% |
| analytics (coverage+fulfilment) | 8–44 ms | 13–22 ms |
| round-trip XLSX export | 17–93 ms, 246 KB (20 KB gzip) | 37–95 ms, 723 KB (52 KB gzip) |
| doctor XLSX (new) | 22–95 ms, 130 KB (13 KB gzip) | 56–109 ms, 410 KB (37 KB gzip) |
| messages | 7–14 ms | 39–103 ms |
| PDF html | 4 ms, 35 KB | 4 ms, 60 KB |

The old harness's preference generator was broken by the M4+L10+N4 quotas
(uniform-random sets are almost always invalid under rolling-7 + rest-after
-night); it now places greedily under the real constraints. Builder timing
variance is machine contention from parallel work, not input variance
(same seed, same output).

## Bundle (vite build, 2026-12-17)

| chunk | raw | gzip | who loads it |
|---|---:|---:|---|
| index (React + shell) | 277 KB | 85 KB | everyone |
| PublicIntake (lazy) | 25 KB | 8 KB | students |
| RoomView (lazy) | 79 KB | 21 KB | owner/admins |
| doctor-xlsx (lazy, new) | 18 KB | 7 KB | only on doctor export |
| StudentDemo (lazy) | 5 KB | 2 KB | students, on demo |
| CSS | 29 KB | 7 KB | everyone |

Student first load ≈ 100 KB gzip. Code splitting is already in place
(incl. the doctor writer, dynamically imported in `RoomView`). Caveat:
`dist-single.html` (403 KB raw / 116 KB gzip) is stale relative to the
chunked build — if the single-file package is what actually deploys,
verify the lazy chunks (esp. `doctor-xlsx`) survive that packaging, or
students pay for RoomView too and the lazy import may 404.

## Free-tier ceilings (Cloudflare docs, checked 2026-12-17)

Sources: Workers limits/pricing and D1 limits/pricing pages
(developers.cloudflare.com/workers/platform/limits,
…/workers/platform/pricing, …/d1/platform/limits, …/d1/platform/pricing).

| ceiling (Workers Free) | limit | this app's consumption |
|---|---:|---|
| Worker requests | 100,000/day, resets 00:00 UTC | one student journey ≈ 3–5 requests → ~20–30k journeys/day |
| **CPU per invocation** | **10 ms** | submit ≈ 5 ms local wall (borderline), identify ≈ 3 ms; **build 0.7–1.2 s, export/messages/project-GET 18–27 ms, PBKDF2 login ~39 ms — all over** |
| D1 rows read | 5,000,000/day | submit loads full state twice (~1–2k rows at 46 people) → order 46-rush ≈ 50–90k rows; fine |
| D1 rows written | 100,000/day | submit ≈ 20 rows (submission + 18 prefs + audit) → ~5,000 submits/day; one build ≈ 830 rows |
| D1 queries / invocation | 50 (Free) | submit = 40 statements (19 in one `batch()` request); build = 840 statements in essentially one batch — batching is load-bearing, keep it |
| D1 storage | 500 MB/db, 5 GB account | negligible at this scale |
| Memory | 128 MB/isolate | negligible |
| Worker size | 64 MiB | dist-worker 129 KB raw / 34 KB gzip |

So: requests/rows/storage are years away; **CPU/invocation is the wall**,
and rows-written is the first daily quota a multi-group rollout would feel
(~5,000 submits/day ≈ 100 groups of 46 submitting the same day).
Workers Paid ($5/mo: 10M requests/mo, CPU up to 5 min/invocation, D1
25B rows read + 50M written/mo) removes all of these as practical concerns.

## Bottlenecks & recommendations (for backend/frontend owners)

Already done, verified in code: lazy routes + lazy doctor-xlsx, `batch()`
for preference/assignment writes, per-IP rate limits, gzip-able payloads,
deterministic builder with 0 violations at 46 and 200.

1. **Verify the Cloudflare plan / CPU budget first.** If Free, build and
   several owner endpoints exceed 10 ms CPU by 2–100× locally; either the
   account is Paid, or live builds are at risk. No code fix makes a
   0.7 s builder fit 10 ms — this is a plan decision, then optimisation.
2. **Shared-IP rate limit:** raise the submit bucket (40/min) or key it by
   IP+person once identified, so one NAT serving a whole group doesn't
   429 the last 6 students. Keep an abuse ceiling (e.g. 200/min/IP) —
   scripted abuse is still bounded by identify/add-me limits.
3. **Submit fan-out:** don't reload full `projectState` twice. The R-13
   warning needs only counts + ranks for the submitter's days — one
   grouped query (`SELECT day, shift, COUNT(*) … GROUP BY`) plus the
   person's own rank inputs replaces ~half the 40 statements and the
   O(all-prefs) rank pass. Same for identify (needs counts + own rows,
   not everyone's assignments). Autocomplete shouldn't load all people
   then filter in JS — `WHERE room_id=? AND normalized_name LIKE ?` with
   an index, or at least skip `projectState`.
4. **Project GET is 191 KB / 18 ms and the UI refetches it after every
   action** (`act()` → `refresh()`). Split heavy derived data
   (ranks/fulfilment/violations) into a lazy endpoint or compute
   client-side from prefs+assignments (domain code is already shared);
   add ETag/`cache-control: private, must-revalidate` instead of
   `no-store` for owner state.
5. **Rooms list is N+1** (7 statements for 1 room: people count, pending
   count, project, submitted, assignment counts, role per room). Fine at
   a handful of rooms; aggregate with joins before it isn't.
6. **XLSX files are store-method zip** (225 KB export, 130 KB doctor;
   ~10× smaller gzipped). An async deflate variant via
   `CompressionStream('deflate-raw')` in `src/xlsx.ts` would shrink
   downloads/WhatsApp forwards; keep the sync store writer as fallback.
   Not done here to avoid changing the round-trip format in this round.
7. **First request per isolate runs migrations** (45 statements on the
   signup that happened to be first). Harmless, but it lands on a real
   student's request after each deploy/cold start; a deploy-time
   migration or a cheaper `migrated` probe would move it off the rush.
8. Builder optimisation (if CPU ever matters on Paid billing): profile
   before touching — 0.7 s at 46 with 91.4% fulfilment is a quality/time
   trade-off, not obviously waste. Any change needs the frozen-baseline
   regression treatment.

## Doctor XLSX (`src/doctor-xlsx.ts`)

Design source `2_2026.pdf` (9 pp., Letter portrait, Word): double-ruled
page frame, faculty/university logos top corners, two centred underlined
bold title lines («مجموعات امتياز كلية التمريض-» / «جامعة كفر الشيخ دور
سبتمبر 2026 بمستشفى كفر الشيخ الجامعي»), steel-blue oval group badge
(«مجموعة (G4A)»), bordered two-column numbered name table
(م|الاسم|م|الاسم, 1–22 right, 23–45 left), bold names, no other shading.

Workbook (RTL both sheets, gridlines off, no phone numbers):
- **«الروستر النهائي»** — same title block + blue group band, shift legend
  chips with hours, then numbered students × day columns, shift cells
  colour-coded (Morning amber `FFE699`, Long blue `DDEBF7`, Night purple
  `E4DFEC`; custom shifts tinted from their colour), pinned cells
  heavy-framed + underlined, manual cells italic, per-student totals and
  daily coverage as live `COUNTIF`/`SUM` formulas with cached values,
  sign-off row, freeze panes (name cols + header), auto-filter,
  A3 landscape fit-to-width, print titles rows 1–5.
- **«كشف الأسماء»** — the PDF page echoed: title block, group band,
  two-column numbered names (1–23 right, 24–46 left at 46 students),
  A4 portrait fit-to-one-page.

API: `buildDoctorXlsx(input) → Uint8Array`, `buildDoctorXlsxBlob`,
`downloadDoctorXlsx(input, filename?)`, `doctorInputFromState(state)`
adapter for the state shape the frontend already holds. People accept
`{code, name|fullName, assignments: {day: code} | Map | [{day, shift,
pinned, custom}], pinned, custom, excluded, reviewStatus}`; excluded/
rejected/merged are omitted, pending unlisted are included and flagged
«مش في القائمة». Built on an additive generic styled-workbook writer in
`src/xlsx.ts` (`buildStyledXlsx`: merges, borders, interned styles,
formulas, freeze/filter, page setup) — the round-trip export/import is
untouched and its tests still pass. Frontend already wires it lazily
(`RoomView` Exports, with a server fallback). Verified by
`tests/doctor-xlsx.test.mjs` (parse-back assertions + openpyxl
cross-check) and a LibreOffice render to PDF (2 pages, layout as designed).

Cannot match the PDF exactly in XLSX: the two logo images (no image
embedding in the hand-rolled writer), the oval badge shape (blue merged
band instead), the double page frame (heavy borders instead), the exact
Word Arabic typeface (Calibri; Excel shapes Arabic), and Letter paper
(A3 landscape for the 31-column roster so print stays legible; A4 for
the names sheet). Arabic page footers garbled bidi in LibreOffice, so
the footer is numeric `&P / &N` only.
