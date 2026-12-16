# Roster Manager — build plan (from PRD v1.0, 16 Dec 2026)

PRD saved verbatim at `docs/PRD.md`. Stack: React+Vite+TS, Cloudflare Worker
`roster-manager`, D1. Arabic RTL, phone-first, Latin digits.

## Phases
1. **Foundation + intake** — owner auth (first signup = owner), rooms CRUD +
   JSON names upload, project (month) with config snapshot, share link,
   person flow screens 0–4 + edge states, intake rule engine (shared
   client/server), counters, edit code + name/mobile fallback, add-me
   requests, submission tracking. Acceptance: T-01..T-07, T-17, T-18.
2. **Builder** — feasibility pre-flight (R-29), deterministic auto-build
   (greedy + local search: hard rules + coverage + exact quota, minimise
   changed preferences, protected untouched, mirror tolerance, can't-attend
   never assigned, first-day lock), manual grid with live coverage/violations,
   exceptions with reason, publish + person screen 5. Acceptance: T-08, T-09.
3. **Artefacts** — XLSX export (5 sheets, red changed cells) + import
   pipeline R-40..R-46 with diff, per-person messages + CSV (verbatim
   template §11.1), 3 PDFs via print-ready HTML (correct Arabic shaping).
   Acceptance: T-10..T-14.
4. **Admin depth** — analytics, rules screen per room, people management
   (protect/mirror/exclude), rotation departments, room admins + approvals,
   viewer role, audit screen. Acceptance: T-15, T-16.

## Gaps / inconsistencies found in the PRD (defaults proposed)
1. Appendix B says Morning hours "not yet defined"; §13 #4 answers 08:00–14:00.
   Default: 08:00–14:00.
2. Fulfilment bands: green >90, yellow 70–80, white otherwise — 80–90 is
   white, below 70 also white. Default: build exactly as written; flag for owner.
3. Public-link autocomplete leaks the room's name list to anyone with the
   link, vs §9.1 screen 0 "no names visible". Default: autocomplete only
   after typing 3+ characters, returns matching names only.
4. R-18 priority: rank by first submission or last edit? Default: first
   submission time; edits keep the original rank.
5. Builder objective unspecified. Default: hard rules > coverage in range >
   exact quota > fewest changed preferences > balance; deterministic.
6. Non-submitters in the build: assigned to quota or left out? Default:
   included at quota (December roster had all 46 at 14), labelled «ما سجّلش»,
   no fulfilment %.
7. Rotation (private 4 / general 5 / CCU 5): no screen assigns departments.
   Default: builder assigns departments after shifts; editable in grid;
   Phase 4.
8. Owner/admin auth unspecified. Default: email+password, first signup =
   owner, invite-only after (same pattern as Rally EIM).
9. Room-admin approvals (rule changes, publish) have no mechanism.
   Default: Phase 4; v1 owner-only for those actions.
10. Viewer role appears in §4 only. Default: Phase 4 read-only published view.
11. Config edits mid-intake: snapshot config onto the project at creation;
    room edits apply to the next project unless owner forces.
12. Phone mismatch on edit fallback: name+mobile must match the submission's
    stored phone; otherwise add-me/admin path.

## Already done
- Environment scaffold, build verified, `/api/health` verified.
- `src/rules.ts`: intake rules R-01..R-06, R-08..R-10, R-12, R-14, R-17 as
  pure functions with exact Arabic messages; `tests/rules.test.mjs` passes
  T-01..T-05 + R-09/R-14 + clean plan.
- `worker/schema.sql`: full D1 schema from §5–§6 (not applied).
