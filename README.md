# Roster Manager — Shift Preferences & Roster

Arabic RTL, phone-first roster web app for hospital shift groups ("rooms"),
built to PRD v1.0 (`docs/PRD.md`, plan + gap defaults in `docs/BUILD_PLAN.md`).
Live: https://roster-manager.icura-ecg.workers.dev/
(`icura-ecg` is the Cloudflare account subdomain, not the Icura project.)

## How it works
- **Standard shift types (2026-12-17)**: Morning 08:00–14:00, Long
  08:00–17:00, Night 20:00–08:00 next day (rest-after) are the default
  catalogue everywhere (intake legend/day sheet, builder, XLSX, messages,
  PDFs, analytics), still fully customisable. Room creation is a short
  **wizard** (name → people optional → Morning/Long/Night counts + total →
  coverage derived from people × quota ÷ days → share link), with advanced
  settings available afterwards. Design system + research brief:
  `docs/DESIGN.md` (Material 3 / Apple HIG structure, 5-destination phone
  bottom nav + More sheet, SVG icons, graded dark surfaces).
- **Unlisted registration**: a person whose name is not in the owner's list
  can still register from the share link («اسمي مش موجود»), with a
  similar-name duplicate guard. They are flagged «مش في القائمة» to
  themselves and to owner/admin; owner can approve into the list, merge
  into an existing person (preferences + R-18 rank move), or reject — all
  audited. Pending unlisted people are **excluded from the builder by
  default**; including them requires an explicit toggle in the builder.
- **Owner** signs up first (first account = owner), creates rooms and opens a
  month. Dashboard has room search/sort, per-room stats, duplicate room,
  and owner-only delete (type-the-name confirmation; archive kept). **Room settings are fully custom** (2026-12-17): presets (maternity
  kiosk / plain / blank / copy another room) are only starting points — shift
  types can be added/removed/renamed with own code, hours, per-person quota,
  daily coverage (incl. per-weekday), colour and "closes next day" flag;
  rule thresholds + toggles, fulfilment bands, rotation departments/counts,
  intake close timing and edit window are all editable at creation and later
  in room settings, validated server-side (`validateConfig`). Settings apply
  to new months; a live month keeps its config snapshot. People can be added
  by pasting one name per line (optional phone), one-by-one, or JSON/file.
- Each room has a **share link** (`/r/<token>`): people type their full name
  (autocomplete after 3+ chars, matches only) + mobile, pick days on the
  month grid, mark at most 3 «مش متاح». Rules R-01…R-18 refuse invalid plans
  inside the form with the PRD's exact Arabic messages, and the Worker
  re-validates everything server-side. Priority is by first submission
  (R-18); edits keep the original rank. **No code is needed to start or
  submit**; on successful submission the person is issued an **edit code**
  (shown once, copy button, keep-it instruction) which, with their name, is
  required to edit later. Lost code: owner/room-admin can view/reset it from
  the People tab (audited). Draft picks survive page closure on the phone.
- **Builder**: feasibility pre-flight (R-29), deterministic auto-build
  (hard rules > coverage > exact quota > fewest changed preferences),
  manual grid edits with live coverage/violations, exceptions with written
  reason (owner only), publish (room-admin publish/rule changes need owner
  approval). Rotation departments assigned after shifts.
- **Artefacts**: XLSX export (5 sheets, red changed cells) + import with
  template/name/cell validation, diff report and nothing-saved-on-violations
  (R-40…R-46); per-person copy-ready messages + CSV (**the app never sends
  WhatsApp itself**); 3 PDFs (day-by-day, fulfilment, before/after) as
  print-ready HTML → Save as PDF for correct Arabic shaping.
- Analytics, people management (protect/mirror/exclude), room admins +
  viewers with server-side room isolation, audit log.

## Architecture / security decision
- **Worker-API only**: the Cloudflare Worker (`worker/index.ts`, bundled with
  esbuild) is the sole backend and sole database client. Browsers never talk
  to the database; no database key ships in the frontend or this (public)
  repo. Shared pure modules in `src/` (rules, domain, builder, xlsx,
  messages, pdf) run in browser, Worker and tests.
- **Live database: Cloudflare D1** `roster-manager`
  (id `9b3fce65-e40c-4e37-8d12-957fb75808c3`, binding `DB`); schema in
  `worker/schema.sql`, applied by the Worker on first request.
- **Supabase**: project `roster-manager` (ref `rxjpczmndjusadbwkhid`,
  eu-west-1) has the same schema + RLS applied
  (`supabase/migrations/001_init.sql`, 15 tables, RLS on all). It is **not**
  the live store yet for one concrete reason: the Supabase MCP grant lacks
  the `secrets:read` scope, so `get_publishable_keys` returns 403 and the
  Worker cannot obtain a key (verified 2026-12-16; PostgREST without a key
  returns 401). Once the owner reconnects Supabase with `secrets:read` (or
  supplies the publishable key via secure entry), switching is a PostgREST
  adapter + Worker secret binding; API/UI/rules stay identical. The key must
  only ever live in that secret binding — RLS policies assume the Worker is
  the gatekeeper, so an exposed key must be rotated immediately.
- Phone numbers are never exported. Public link shows no roster, no other
  people's preferences, no aggregate counts before identification.
- Scale hardening (2026-12-17): hot-path D1 indexes, batched writes, no N+1
  on the rooms list, payload caps, generous per-IP+room rate limits on public
  endpoints (group rush friendly), optimistic-concurrency check on manual
  roster edits, cache headers, dark mode + PWA manifest/theme. Local load
  harness (`scripts/load-test.mjs`): 46-person intake validation p95 <0.1ms,
  builder ~0.7s at 46 people and ~2.2s at 200, zero violations both.

## Run / test / deploy
```bash
npm install
npm test            # rules + domain + builder + artefacts + custom-settings suites
npm run load-test   # local scale harness: 46-person rush + 200-person room (no live data)
npm run build       # typecheck + production build
python3 scripts/deploy.py   # build, bundle worker, deploy roster-manager only
python3 scripts/seed-groups.py  # load group pre-seeds from gitignored seeds/groups.local.json into D1
```

## Status (2026-12-16)
- [x] Whole PRD built: auth/roles, rooms + share-link intake, builder,
      XLSX round trip, messages + CSV, 3 PDFs, analytics, rotation,
      room admins/viewers + approvals, audit
- [x] Supabase schema + RLS applied (live store on D1, see above)
- [x] GitHub: https://github.com/Abdelrahman251204/Roster-manager (public, owner-approved)
- [x] Deployed to Cloudflare Worker `roster-manager`
- [ ] Supabase as live store (blocked on `secrets:read` reconnect)

## Isolation rules
- Own folder, own Worker, own D1, own Supabase project.
- Never edit or redeploy `icura-ecg` or `rally-eim` from here.
- No secrets in the repo; local values go in `.env` (git-ignored).
- Group pre-seeds: people's names live only in D1 `group_seeds` + gitignored
  `seeds/groups.local.json`; owner-only `/api/seeds` (counts only), wizard
  picks a group -> room named after it with its people. Never commit names.
