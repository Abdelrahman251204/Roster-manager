// Local load / concurrency harness (NEVER against live prod).
//
//   node scripts/load-test.mjs                  module profile + concurrency
//   node scripts/load-test.mjs --module-only    builder/xlsx/pdf/messages only
//   node scripts/load-test.mjs --concurrency    Worker concurrency only
//   node scripts/load-test.mjs --d1-latency-ms=2  model per-query D1 latency
//   node scripts/load-test.mjs --levels=10,46,200
//
// Concurrency runs the real Worker (esbuild bundle) against an in-memory
// SQLite fake-D1, same pattern as tests/round3.test.mjs. Each simulated
// student does the real rush journey: GET public info -> POST identify ->
// POST submit, from a distinct IP (distinct phones). A separate same-IP
// scenario models a whole group behind one campus NAT. Query counts per
// request are recorded because Workers Free caps D1 at 50 queries per
// invocation and 10ms CPU — those ceilings matter more than raw throughput
// at this app's scale. Local SQLite is synchronous and single-process, so
// absolute latencies are a floor for CPU/serialisation cost, not a promise
// about Cloudflare edge latency; --d1-latency-ms adds a per-query delay to
// model the network/DB hop.
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { AsyncLocalStorage } from 'node:async_hooks'
import { gzipSync } from 'node:zlib'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { defaultConfig, maternityKioskConfig, normalizeConfig, coverage, fulfilment, priorityRanks } from '../src/domain.ts'
import { validatePreferences, blocking } from '../src/rules.ts'
import { buildRoster, assignDepartments } from '../src/builder.ts'
import { exportXlsx } from '../src/xlsx.ts'
import { buildDoctorXlsx, doctorInputFromState } from '../src/doctor-xlsx.ts'
import { allMessages } from '../src/messages.ts'
import { pdfHtml } from '../src/pdf.ts'

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=')
  return [k, v ?? true]
}))
const D1_LATENCY_MS = Number(args['d1-latency-ms'] ?? 0)
const LEVELS = String(args.levels ?? '10,25,46,50,100,200').split(',').map(Number)

const pct = (arr, q) => arr.length
  ? arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(q * arr.length))] : 0
const fmt = (ms) => `${ms.toFixed(1)}ms`
const stats = (arr) => `p50 ${fmt(pct(arr, .5))} p95 ${fmt(pct(arr, .95))} max ${fmt(Math.max(0, ...arr))}`
function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 } }

// ---------------------------------------------------------------------------
// Valid preference generation. The old uniform-random generator broke when
// the standard quotas became M4+L10+N4=18 (rolling-7 cap 5 + rest-after-N
// makes random sets almost always invalid). Greedy placement with the actual
// constraints, rest-after shifts last, whole-set retry as backstop.
// ---------------------------------------------------------------------------
function makeEntries(rand, cfg, dim = 31) {
  const restAfter = new Set(cfg.shifts.filter((s) => s.restAfter).map((s) => s.code))
  const order = [...cfg.shifts].sort((a, b) =>
    (restAfter.has(a.code) - restAfter.has(b.code)) || b.quota - a.quota)
  for (let attempt = 0; attempt < 500; attempt++) {
    const used = new Set(), entries = []
    let ok = true
    for (const shift of order) {
      let placed = 0
      const days = Array.from({ length: dim }, (_, i) => i + 1)
      for (let i = days.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));[days[i], days[j]] = [days[j], days[i]]
      }
      for (const d of days) {
        if (placed >= shift.quota) break
        if (used.has(d)) continue
        if (restAfter.has(shift.code) && used.has(d + 1)) continue
        if (entries.some((e) => restAfter.has(e.shift) && e.day === d - 1)) continue
        let windowOk = true
        for (let start = Math.max(1, d - 6); start <= Math.min(d, dim - 6); start++) {
          let n = 1
          for (let x = start; x < start + 7; x++) if (used.has(x)) n++
          if (n > cfg.maxShiftsPer7Days) { windowOk = false; break }
        }
        if (!windowOk) continue
        used.add(d); entries.push({ day: d, shift: shift.code }); placed++
      }
      if (placed < shift.quota) { ok = false; break }
    }
    if (ok) return entries.sort((a, b) => a.day - b.day)
  }
  throw new Error('could not generate valid preferences')
}
const rulesCfgOf = (cfg, dim = 31) => ({
  shiftTypes: cfg.shiftTypes, quotas: cfg.quotas, maxShiftsPer7Days: cfg.maxShiftsPer7Days,
  maxConsecutiveDaysOff: cfg.maxConsecutiveDaysOff, maxUnavailableDays: cfg.maxUnavailableDays,
  daysInMonth: dim, monthLabel: 'يناير',
  shiftNames: Object.fromEntries(cfg.shifts.map((s) => [s.code, s.name])),
  restAfterShifts: cfg.shifts.filter((s) => s.restAfter).map((s) => s.code),
})

function makeRoom(n, cfg, seed = 7) {
  const rand = lcg(seed)
  const people = Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`, code: `P-${String(i + 1).padStart(3, '0')}`, fullName: `شخص ${i + 1}`,
  }))
  const rulesCfg = rulesCfgOf(cfg)
  const prefs = [], submittedAt = new Map(), submittedIds = new Set(), submitLat = []
  people.forEach((p, i) => {
    const entries = makeEntries(rand, cfg)
    const t0 = performance.now()
    const v = validatePreferences(entries, rulesCfg) // server re-check on submit
    submitLat.push(performance.now() - t0)
    if (blocking(v).length) throw new Error(`generated prefs invalid for ${p.id}: ${JSON.stringify(blocking(v))}`)
    submittedIds.add(p.id)
    submittedAt.set(p.id, `2026-12-20T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`)
    for (const e of entries) prefs.push({ personId: p.id, day: e.day, shift: e.shift })
  })
  return { people, prefs, submittedIds, submittedAt, submitLat }
}

function scenario(label, n, cfg) {
  const t0 = performance.now()
  const { people, prefs, submittedIds, submittedAt, submitLat } = makeRoom(n, cfg)
  const rushMs = performance.now() - t0
  let t = performance.now()
  const ranks = priorityRanks(prefs, submittedAt, cfg, '2027-01')
  const rankMs = performance.now() - t
  t = performance.now()
  const built = buildRoster({ people, prefs, submittedIds, submittedAt, cfg, month: '2027-01' })
  const buildMs = performance.now() - t
  const assignments = assignDepartments(built.assignments, cfg)
  t = performance.now()
  const cov = coverage(assignments, cfg, '2027-01')
  const ful = fulfilment(people, prefs, assignments, submittedIds, cfg.bands)
  const analyticsMs = performance.now() - t
  const data = { roomName: label, month: '2027-01', version: 1, people, prefs, assignments, submittedIds, cfg }
  t = performance.now(); const xlsx = exportXlsx(data); const xlsxMs = performance.now() - t
  t = performance.now()
  const doctor = buildDoctorXlsx(doctorInputFromState({ ...data, version: 1 }))
  const doctorMs = performance.now() - t
  t = performance.now(); const msgs = allMessages({ ...data, submittedAt }); const msgMs = performance.now() - t
  t = performance.now(); const pdf = pdfHtml('day-by-day', { ...data, exportDateLabel: '2026-12-17' }); const pdfMs = performance.now() - t
  const matched = ful.reduce((s, f) => s + f.matched, 0), requested = ful.reduce((s, f) => s + f.requested, 0)
  console.log(`\n== ${label}: ${n} people, quotas ${cfg.shifts.map((s) => `${s.code}${s.quota}`).join('+')} ==`)
  console.log(`intake validation: ${n} submits in ${fmt(rushMs)} total; per-submit ${stats(submitLat)}; errors 0`)
  console.log(`R-18 ranks (${ranks.size} cells): ${fmt(rankMs)}`)
  console.log(`builder: ${fmt(buildMs)}; assignments ${assignments.length}; violations ${built.violations.length}; fulfilment ${matched}/${requested} (${(matched / requested * 100).toFixed(1)}%)`)
  console.log(`analytics (coverage ${cov.length} cells + fulfilment): ${fmt(analyticsMs)}`)
  console.log(`xlsx round-trip: ${fmt(xlsxMs)} (${(xlsx.length / 1024).toFixed(0)} KB, gzip ${(gzipSync(xlsx).length / 1024).toFixed(0)} KB); ` +
    `doctor xlsx: ${fmt(doctorMs)} (${(doctor.length / 1024).toFixed(0)} KB, gzip ${(gzipSync(doctor).length / 1024).toFixed(0)} KB)`)
  console.log(`messages x${msgs.length}: ${fmt(msgMs)}; pdf html: ${fmt(pdfMs)} (${(pdf.length / 1024).toFixed(0)} KB)`)
  return { buildMs, violations: built.violations.length }
}

function bundleSizes() {
  console.log('\n== bundle (dist/ as last built; run npm run build to refresh) ==')
  const show = (path) => {
    if (!existsSync(path)) { console.log(`${path}: missing`); return }
    const buf = readFileSync(path)
    console.log(`${path}: ${(buf.length / 1024).toFixed(0)} KB raw, ${(gzipSync(buf).length / 1024).toFixed(0)} KB gzip`)
  }
  if (existsSync('dist/assets'))
    for (const f of readdirSync('dist/assets').sort()) show(`dist/assets/${f}`)
  show('dist-single.html')
  show('dist-worker.js')
  if (existsSync('dist/assets')) {
    const js = readdirSync('dist/assets').filter((f) => f.endsWith('.js'))
      .reduce((s, f) => s + statSync(`dist/assets/${f}`).size, 0)
    console.log(`note: total JS ${(js / 1024).toFixed(0)} KB raw across chunks; students need index + PublicIntake only, doctor-xlsx/RoomView are lazy`)
  }
}

// ---------------------------------------------------------------------------
// Worker concurrency on fake D1
// ---------------------------------------------------------------------------
async function concurrency() {
  execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
    '--loader:.sql=text --outfile=/tmp/roster-worker-load.mjs', { stdio: 'pipe' })
  const worker = (await import('/tmp/roster-worker-load.mjs')).default
  const db = new DatabaseSync(':memory:')
  const queryCtx = new AsyncLocalStorage() // per-request attribution under concurrency
  const bump = () => { const c = queryCtx.getStore(); if (c) c.queries++ }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const stmt = (sql, binds = []) => ({
    bind: (...b) => stmt(sql, b),
    run: async () => { bump(); if (D1_LATENCY_MS) await sleep(D1_LATENCY_MS); db.prepare(sql).run(...binds); return { success: true } },
    first: async () => { bump(); if (D1_LATENCY_MS) await sleep(D1_LATENCY_MS); return db.prepare(sql).get(...binds) ?? null },
    all: async () => { bump(); if (D1_LATENCY_MS) await sleep(D1_LATENCY_MS); return { results: db.prepare(sql).all(...binds) } },
  })
  const env = {
    DB: { prepare: (sql) => stmt(sql), batch: async (ss) => { for (const s of ss) await s.run() } },
    SUPABASE_URL: 'https://example.supabase.co',
  }
  const call = (path, opts = {}) => queryCtx.run({ queries: 0 }, () => callInner(path, opts))
  const callInner = async (path, { method = 'POST', body, token, ip } = {}) => {
    const t0 = performance.now()
    const res = await worker.fetch(new Request('https://roster.test' + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(ip ? { 'cf-connecting-ip': ip } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }), env)
    const text = await res.text()
    let data = {}
    try { data = JSON.parse(text) } catch { /* xlsx/pdf bodies */ }
    return { status: res.status, data, bytes: text.length, ms: performance.now() - t0, queries: queryCtx.getStore().queries }
  }

  const cfg = defaultConfig()
  const signup = await call('/api/auth/signup', {
    body: { name: 'المالك', email: 'owner@load.local', password: 'password123' },
  })
  const tok = signup.data.token
  console.log(`\n== worker concurrency (fake D1, d1-latency ${D1_LATENCY_MS}ms/query, distinct IP per student) ==`)
  console.log(`signup (PBKDF2 100k): ${fmt(signup.ms)}, ${signup.queries} queries`)

  async function freshRoom(n, label) {
    const names = Array.from({ length: n }, (_, i) => ({ name: `طالب حمل ${label} رقم ${i + 1}` }))
    const room = await call('/api/rooms', { token: tok, body: { name: `حمل ${label}`, names, config: cfg } })
    if (room.status !== 200) throw new Error(`room create failed: ${JSON.stringify(room.data)}`)
    const roomGet = await call(`/api/rooms/${room.data.id}`, { method: 'GET', token: tok })
    const proj = await call(`/api/rooms/${room.data.id}/projects`, { token: tok, body: { month: '2027-01' } })
    return {
      roomId: room.data.id, projectId: proj.data.id,
      share: roomGet.data.room.shareToken, people: roomGet.data.people,
    }
  }

  // Sequential endpoint timings on a realistic 46-person room (the profile
  // numbers for docs/PERFORMANCE.md), incl. D1 query counts per invocation.
  {
    const { roomId, projectId, share, people } = await freshRoom(46, 'profile')
    const rand = lcg(99)
    const rows = []
    const timed = async (label, fn) => { const r = await fn(); rows.push([label, r]); return r }
    await timed('GET /api/health', () => call('/api/health', { method: 'GET' }))
    await timed('GET public info', () => call(`/api/public/${share}`, { method: 'GET', ip: '10.9.0.1' }))
    await timed('POST public autocomplete', () =>
      call(`/api/public/${share}/autocomplete`, { body: { q: 'طالب حمل' }, ip: '10.9.0.1' }))
    const seqIdent = [], seqSubmit = [], seqSubmitQ = []
    for (let i = 0; i < 46; i++) {
      const ip = `10.9.1.${i + 1}`
      seqIdent.push((await call(`/api/public/${share}/identify`, { body: { personId: people[i].id }, ip })).ms)
      const sub = await call(`/api/public/${share}/submit`, {
        body: { personId: people[i].id, entries: makeEntries(rand, cfg) }, ip,
      })
      seqSubmit.push(sub.ms); seqSubmitQ.push(sub.queries)
      if (sub.status !== 200) throw new Error(`profile submit failed: ${JSON.stringify(sub.data)}`)
    }
    console.log(`sequential identify x46: ${stats(seqIdent)}`)
    console.log(`sequential submit x46:   ${stats(seqSubmit)}  (D1 queries/submit p50 ${pct(seqSubmitQ, .5)} max ${Math.max(...seqSubmitQ)})`)
    const one = people[0]
    const ident = await timed('POST public identify (returning, needs code path)', () =>
      call(`/api/public/${share}/identify`, { body: { personId: one.id }, ip: '10.9.2.1' }))
    void ident
    await timed('GET /api/rooms (owner list)', () => call('/api/rooms', { method: 'GET', token: tok }))
    await timed('GET /api/rooms/:id', () => call(`/api/rooms/${roomId}`, { method: 'GET', token: tok }))
    await timed('GET /api/projects/:id (full state)', () =>
      call(`/api/projects/${projectId}`, { method: 'GET', token: tok }))
    await timed('POST build (46)', () =>
      call(`/api/projects/${projectId}/build`, { token: tok, body: { confirmOpen: true } }))
    await timed('GET export.xlsx', () =>
      call(`/api/projects/${projectId}/export.xlsx`, { method: 'GET', token: tok }))
    await timed('GET messages', () => call(`/api/projects/${projectId}/messages`, { method: 'GET', token: tok }))
    await timed('GET pdf html', () => call(`/api/projects/${projectId}/pdf`, { method: 'GET', token: tok }))
    console.log('\n-- endpoint profile, 46-person room, sequential, after 46 submits --')
    for (const [label, r] of rows)
      console.log(`${label.padEnd(48)} ${fmt(r.ms).padStart(9)}  ${String(r.queries).padStart(3)} D1 queries  ${(r.bytes / 1024).toFixed(1)} KB  HTTP ${r.status}`)
  }

  const results = []
  for (const level of LEVELS) {
    const { share, people, projectId } = await freshRoom(Math.max(level, 46), `L${level}`)
    const rand = lcg(1000 + level)
    const entries = people.slice(0, level).map(() => makeEntries(rand, cfg))
    const lat = { info: [], identify: [], submit: [], browse: [] }
    const queries = { submit: [] }
    let errors = 0, errorSample = ''
    const t0 = performance.now()
    await Promise.all(people.slice(0, level).map(async (person, i) => {
      const ip = `10.${level}.${Math.floor(i / 250)}.${(i % 250) + 1}`
      const steps = [
        ['info', () => call(`/api/public/${share}`, { method: 'GET', ip })],
        ['identify', () => call(`/api/public/${share}/identify`, { body: { personId: person.id }, ip })],
        ['submit', () => call(`/api/public/${share}/submit`, { body: { personId: person.id, entries: entries[i] }, ip })],
      ]
      // Every 10th simulated user also browses like the owner refreshing.
      if (i % 10 === 0) steps.push(['browse', () =>
        call(`/api/projects/${projectId}`, { method: 'GET', token: tok })])
      for (const [kind, fn] of steps) {
        const r = await fn()
        lat[kind].push(r.ms)
        if (kind === 'submit') queries.submit.push(r.queries)
        if (r.status >= 400) { errors++; if (!errorSample) errorSample = `${kind} HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 120)}` }
      }
    }))
    const wall = performance.now() - t0
    const all = [...lat.info, ...lat.identify, ...lat.submit, ...lat.browse]
    const reqs = all.length
    results.push({ level, wall, errors, reqs, submitP95: pct(lat.submit, .95) })
    console.log(`\nconcurrent=${level}: ${reqs} requests in ${fmt(wall)} (${(reqs / (wall / 1000)).toFixed(0)} req/s), ` +
      `errors ${errors} (${(errors / reqs * 100).toFixed(1)}%)${errorSample ? ' first: ' + errorSample : ''}`)
    console.log(`  info     ${stats(lat.info)}`)
    console.log(`  identify ${stats(lat.identify)}`)
    console.log(`  submit   ${stats(lat.submit)}  (D1 queries/submit p50 ${pct(queries.submit, .5)} max ${Math.max(...queries.submit)})`)
    if (lat.browse.length) console.log(`  owner project-state browse x${lat.browse.length} ${stats(lat.browse)}`)
  }

  // Same-IP rush: whole group on one campus NAT / one phone hotspot.
  {
    const { share, people } = await freshRoom(46, 'nat')
    const rand = lcg(4242)
    const entries = people.map(() => makeEntries(rand, cfg))
    let ok = 0, limited = 0, other = 0
    const lat = []
    await Promise.all(people.map(async (person, i) => {
      const r = await call(`/api/public/${share}/submit`, {
        body: { personId: person.id, entries: entries[i] }, ip: '10.250.0.1', // one shared IP
      })
      lat.push(r.ms)
      if (r.status === 200) ok++
      else if (r.status === 429) limited++
      else other++
    }))
    console.log(`\nsame-IP rush (46 students, one NAT IP, submit only): ok ${ok}, rate-limited 429 x${limited}, other ${other}; ${stats(lat)}`)
    console.log('  -> per-IP submit bucket is 150/min (worker handlePublic limits); a shared-IP group hits it by design.')
  }

  const comfortable = [...results].reverse()
    .find((r) => r.errors === 0 && r.submitP95 < 1000)
  console.log(`\nsummary: levels ${results.map((r) => `${r.level}:${fmt(r.wall)}/${r.errors}err`).join(' ')}`)
  console.log(`comfortable simultaneous users (0 errors, submit p95 < 1s, this harness): ${comfortable?.level ?? 'none'}`)
}

if (!args['concurrency']) {
  bundleSizes()
  const a = scenario('maternity kiosk (real size)', 46, maternityKioskConfig())
  const big = normalizeConfig({
    shifts: [
      { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 10, min: 58, max: 72, color: '#2563eb', restAfter: false },
      { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 4, min: 22, max: 30, color: '#7c3aed', restAfter: true },
    ],
  })
  const b = scenario('large room (stress)', 200, big)
  console.log(`\nmodule summary: 46-person build ${fmt(a.buildMs)}, 200-person build ${fmt(b.buildMs)}; ` +
    `violations 46=${a.violations} 200=${b.violations}`)
}
if (!args['module-only']) await concurrency()
