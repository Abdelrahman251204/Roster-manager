// Fully-custom room settings (2026-12-17): custom shift types flow through
// intake rules, builder, XLSX and messages; legacy configs normalise;
// validation rejects nonsense; bands/intake/rotation are configurable.
import assert from 'node:assert'
import {
  normalizeConfig, validateConfig, defaultConfig, bandOf, shiftName, restAfterShifts,
} from '../src/domain.ts'
import { validatePreferences, blocking } from '../src/rules.ts'
import { buildRoster, assignDepartments } from '../src/builder.ts'
import { exportXlsx, importXlsx } from '../src/xlsx.ts'
import { personMessage } from '../src/messages.ts'

// Legacy config (pre-custom) normalises to shifts with same semantics
const legacy = normalizeConfig({
  shiftTypes: ['L', 'N', 'M'], quotas: { L: 8, N: 3, M: 2 },
  daily: { L: { min: 10, max: 12 }, N: { min: 4, max: 6 }, M: { min: 2, max: 4 } },
  shiftHours: { L: { start: '07:00', end: '19:00' } },
  maxUnavailableDays: 5,
})
assert.deepEqual(legacy.shiftTypes, ['L', 'N', 'M'])
assert.equal(legacy.shifts[0].name, 'لونج')
assert.equal(legacy.shifts[0].start, '07:00')
assert.equal(legacy.shifts[1].restAfter, true)
assert.equal(legacy.maxUnavailableDays, 5)
assert.equal(legacy.bands.greenAbove, 90)
assert.deepEqual(validateConfig(legacy), [])

// Fully custom: renamed shifts + a brand-new rest-after shift + weekday coverage
const custom = normalizeConfig({
  shifts: [
    { code: 'D', name: 'نهاري', start: '07:00', end: '19:00', quota: 9, min: 9, max: 13, color: '#0891b2', restAfter: false,
      byWeekday: { 5: { min: 7, max: 10 } } },
    { code: 'X', name: 'سهرة', start: '19:00', end: '07:00', quota: 3, min: 3, max: 5, color: '#db2777', restAfter: true },
    { code: 'E', name: 'مسائي', start: '14:00', end: '22:00', quota: 2, min: 1, max: 4, color: '#65a30d', restAfter: false },
  ],
  maxShiftsPer7Days: 5, maxUnavailableDays: 2, maxConsecutiveDaysOff: 6,
  bands: { greenAbove: 85, yellowMin: 60, yellowMax: 75 },
  intake: { closeDaysBefore: 5, allowEdits: true },
  rotation: { departments: ['طوارئ', 'عناية'], quotaPerPerson: { 'طوارئ': 7, 'عناية': 7 } },
})
assert.deepEqual(validateConfig(custom), [])
assert.equal(shiftName(custom, 'X'), 'سهرة')
assert.deepEqual(restAfterShifts(custom), ['X'])
assert.equal(custom.quotas.D, 9)
assert.equal(custom.daily.D.byWeekday[5].max, 10)
assert.equal(bandOf(88, custom.bands), 'green') // custom band, would be white by default
assert.equal(bandOf(88), 'white')

// Validation catches nonsense in Arabic
const bad = validateConfig(normalizeConfig({
  shifts: [
    { code: 'D', name: 'نهاري', quota: 40, min: 12, max: 8 },
    { code: 'D', name: 'نهاري', quota: 1, min: 0, max: 1 },
  ],
  maxShiftsPer7Days: 9,
}))
assert.ok(bad.length >= 4, bad.join(' | '))
assert.ok(bad.some((e) => e.includes('متكرر')))
assert.ok(bad.some((e) => e.includes('الأدنى أكبر')))

// Intake rules honour custom shifts/names/rest-after/quotas
const rulesCfg = {
  shiftTypes: custom.shiftTypes, quotas: custom.quotas,
  maxShiftsPer7Days: custom.maxShiftsPer7Days, maxConsecutiveDaysOff: 6,
  maxUnavailableDays: 2, daysInMonth: 31, monthLabel: 'يناير',
  shiftNames: Object.fromEntries(custom.shifts.map((s) => [s.code, s.name])),
  restAfterShifts: ['X'],
}
const codes = (entries) => blocking(validatePreferences(entries, rulesCfg)).map((v) => v.code)
assert.ok(codes([{ day: 6, shift: 'X' }, { day: 7, shift: 'X' }]).includes('R-01'))
assert.ok(codes([{ day: 6, shift: 'X' }, { day: 7, shift: 'D' }]).includes('R-02'))
const r02 = validatePreferences([{ day: 6, shift: 'X' }, { day: 7, shift: 'D' }], rulesCfg)
  .find((v) => v.code === 'R-02')
assert.ok(r02.message.includes('سهرة'), r02.message)
assert.ok(codes([{ day: 2, shift: 'L' }]).includes('R-09')) // L not in this room
assert.ok(codes([1, 3, 5].map((day) => ({ day, unavailable: true }))
  .concat([{ day: 9, shift: 'D' }])).includes('R-17')) // custom max 2
assert.equal(codes([{ day: 2, shift: 'D' }, { day: 5, shift: 'E' }, { day: 9, shift: 'X' }]).length, 0)

// Builder with custom shifts: 40 people, quotas D9+X3+E2, coverage in range
const people = Array.from({ length: 40 }, (_, i) => ({
  id: `p${i + 1}`, code: `P-${String(i + 1).padStart(3, '0')}`, fullName: `شخص ${i + 1}`,
}))
const submittedIds = new Set(people.slice(0, 30).map((p) => p.id))
const submittedAt = new Map(people.map((p, i) => [p.id, `2026-12-20T10:${String(i).padStart(2, '0')}:00Z`]))
const prefs = []
people.slice(0, 30).forEach((p, i) => {
  for (let k = 0; k < 9; k++) prefs.push({ personId: p.id, day: ((i + k * 3) % 31) + 1, shift: 'D' })
  for (let k = 0; k < 3; k++) prefs.push({ personId: p.id, day: ((i + 2 + k * 9) % 31) + 1, shift: 'X' })
})
const built = buildRoster({ people, prefs, submittedIds, submittedAt, cfg: custom, month: '2027-01' })
assert.ok(built.assignments.length > 0, built.feasibility.lines.join(' '))
const blockingBuilt = built.violations.filter((v) => ['R-20', 'R-21', 'R-22', 'R-28', 'R-31'].includes(v.code))
assert.equal(blockingBuilt.length, 0, JSON.stringify(blockingBuilt.slice(0, 5)))
for (const p of people) {
  const mine = built.assignments.filter((a) => a.personId === p.id)
  assert.equal(mine.filter((a) => a.shift === 'D').length, 9, p.id)
  assert.equal(mine.filter((a) => a.shift === 'X').length, 3, p.id)
  assert.equal(mine.filter((a) => a.shift === 'E').length, 2, p.id)
  // rest-after: nothing the day after a سهرة
  const days = new Map(mine.map((a) => [a.day, a.shift]))
  for (const [d, s] of days) if (s === 'X') assert.ok(!days.has(d + 1), `${p.id} day ${d}`)
}
const withDept = assignDepartments(built.assignments, custom)
for (const p of people.slice(0, 5)) {
  const mine = withDept.filter((a) => a.personId === p.id)
  assert.equal(mine.filter((a) => a.department === 'طوارئ').length, 7)
  assert.equal(mine.filter((a) => a.department === 'عناية').length, 7)
}

// XLSX round-trip with custom codes + import by shift name
const data = {
  roomName: 'غرفة مخصصة', month: '2027-01', version: 1, people, prefs,
  assignments: withDept, submittedIds, cfg: custom,
}
const bytes = exportXlsx(data)
const back = await importXlsx(bytes, data)
assert.equal(back.violations.length, 0, JSON.stringify(back.violations.slice(0, 3)))
assert.equal(back.diff.cells, 0)

// Message uses custom shift names/hours, never sends anything
const msg = personMessage({ ...data, submittedAt }, 'p1')
assert.ok(msg.includes('نهاري') || msg.includes('سهرة') || msg.includes('مسائي'), msg.slice(0, 300))

console.log('custom: legacy normalise, validation, custom shifts in rules/builder/xlsx/messages, bands, rotation — all passed')
