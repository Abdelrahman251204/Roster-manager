// Local load/scale harness (NOT against live data). Simulates the hot paths
// a WhatsApp-group rush hits, at module level: intake validation + R-18
// ranks for a 46-person room submitting in a burst, builder + analytics +
// XLSX/PDF/messages for 46 and for a 200-person room.
// Run: node scripts/load-test.mjs
import { defaultConfig, maternityKioskConfig, normalizeConfig, coverage, fulfilment, priorityRanks } from '../src/domain.ts'
import { validatePreferences, blocking } from '../src/rules.ts'
import { buildRoster, assignDepartments } from '../src/builder.ts'
import { exportXlsx } from '../src/xlsx.ts'
import { allMessages } from '../src/messages.ts'
import { pdfHtml } from '../src/pdf.ts'

const pct = (arr, q) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(q * arr.length))]
const fmt = (ms) => `${ms.toFixed(1)}ms`
function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 } }

function makeRoom(n, cfg, seed = 7) {
  const rand = lcg(seed)
  const people = Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`, code: `P-${String(i + 1).padStart(3, '0')}`, fullName: `شخص ${i + 1}`,
  }))
  const rulesCfg = {
    shiftTypes: cfg.shiftTypes, quotas: cfg.quotas, maxShiftsPer7Days: cfg.maxShiftsPer7Days,
    maxConsecutiveDaysOff: cfg.maxConsecutiveDaysOff, maxUnavailableDays: cfg.maxUnavailableDays,
    daysInMonth: 31, monthLabel: 'يناير',
    shiftNames: Object.fromEntries(cfg.shifts.map((s) => [s.code, s.name])),
    restAfterShifts: cfg.shifts.filter((s) => s.restAfter).map((s) => s.code),
  }
  const prefs = [], submittedAt = new Map(), submittedIds = new Set()
  const submitLat = []
  people.forEach((p, i) => {
    // generate a valid preference set by retry (like a person tapping days)
    let entries = []
    for (let attempt = 0; attempt < 300; attempt++) {
      entries = []
      const used = new Set()
      for (const s of cfg.shifts) {
        let placed = 0, guard = 0
        while (placed < s.quota && guard++ < 200) {
          const d = 1 + Math.floor(rand() * 31)
          if (used.has(d)) continue
          used.add(d); entries.push({ day: d, shift: s.code }); placed++
        }
      }
      entries.sort((a, b) => a.day - b.day)
      if (!blocking(validatePreferences(entries, rulesCfg)).length) break
    }
    const t0 = performance.now()
    const v = validatePreferences(entries, rulesCfg) // server re-check on submit
    submitLat.push(performance.now() - t0)
    if (blocking(v).length) throw new Error(`generated prefs invalid for ${p.id}`)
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
  t = performance.now(); const msgs = allMessages({ ...data, submittedAt }); const msgMs = performance.now() - t
  t = performance.now(); const pdf = pdfHtml('day-by-day', { ...data, exportDateLabel: '2026-12-17' }); const pdfMs = performance.now() - t
  const matched = ful.reduce((s, f) => s + f.matched, 0), requested = ful.reduce((s, f) => s + f.requested, 0)
  console.log(`\n== ${label}: ${n} people, quotas ${cfg.shifts.map((s) => `${s.code}${s.quota}`).join('+')} ==`)
  console.log(`intake rush: ${n} submits validated in ${fmt(rushMs)} total; per-submit p50 ${fmt(pct(submitLat, .5))} p95 ${fmt(pct(submitLat, .95))} max ${fmt(Math.max(...submitLat))}; errors 0`)
  console.log(`R-18 ranks (${ranks.size} cells): ${fmt(rankMs)}`)
  console.log(`builder: ${fmt(buildMs)}; assignments ${assignments.length}; violations ${built.violations.length}; fulfilment ${matched}/${requested} (${(matched / requested * 100).toFixed(1)}%)`)
  console.log(`analytics (coverage ${cov.length} cells + fulfilment): ${fmt(analyticsMs)}`)
  console.log(`xlsx export: ${fmt(xlsxMs)} (${(xlsx.length / 1024).toFixed(0)} KB); messages x${msgs.length}: ${fmt(msgMs)}; pdf html: ${fmt(pdfMs)} (${(pdf.length / 1024).toFixed(0)} KB)`)
  return { buildMs, violations: built.violations.length }
}

const a = scenario('maternity kiosk (real size)', 46, maternityKioskConfig())
// 200-person room: quotas scaled so coverage is feasible (L 10 -> ~65/day)
const big = normalizeConfig({
  shifts: [
    { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 10, min: 58, max: 72, color: '#2563eb', restAfter: false },
    { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 4, min: 22, max: 30, color: '#7c3aed', restAfter: true },
  ],
})
const b = scenario('large room (stress)', 200, big)
console.log(`\nsummary: 46-person build ${fmt(a.buildMs)}, 200-person build ${fmt(b.buildMs)}; ` +
  `violations 46=${a.violations} 200=${b.violations}`)
