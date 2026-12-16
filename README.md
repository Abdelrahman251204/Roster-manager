# Roster Manager

New webapp environment, isolated from Icura ECG and Rally EIM.

## Stack (same proven setup as Rally EIM)
- Frontend: React 19 + Vite 6 + TypeScript (`src/`)
- Backend: Cloudflare Worker `roster-manager` (`worker/index.js`), JSON API under `/api/`
- Database: separate Supabase project `roster-manager` (eu-west-1, ref `rxjpczmndjusadbwkhid`, https://rxjpczmndjusadbwkhid.supabase.co), ACTIVE_HEALTHY, public schema empty
- `worker/schema.sql` is the earlier D1 draft, kept as schema reference only
- Live URL: https://roster-manager.icura-ecg.workers.dev/ (deployed 2026-12-16, `/api/health` verified 200)
  (`icura-ecg` is the Cloudflare account subdomain, not the Icura project)

## Run locally
```bash
npm install
npm run dev        # frontend dev server
npm run build      # typecheck + production build into dist/
npm run preview    # preview the production build
```

## Status
- [x] Project scaffold + dependencies
- [x] Build verified
- [x] Worker with `/api/health`
- [x] Supabase project created (schema not applied yet)
- [x] GitHub repository: https://github.com/Abdelrahman251204/Roster-manager (public, owner-approved)
- [x] First deploy to Cloudflare (`scripts/deploy.py`)
- [x] PRD received (v1.0, 16 Dec 2026) — `docs/PRD.md`, plan in `docs/BUILD_PLAN.md`
- [x] Intake rule engine core + acceptance tests (`src/rules.ts`)
- [x] Full D1 schema drafted (`worker/schema.sql`, not applied)
- [ ] Phase 1 build: auth, rooms, share-link intake

## Isolation rules
- Own folder (`~/workspace/roster-manager/`), own Worker, own Supabase project.
- Never edit or redeploy `icura-ecg` or `rally-eim` from here.
- No secrets in the repo; local values go in `.env` (git-ignored).
