import assert from 'node:assert'
import { buildRoster, assignDepartments } from '../src/builder.ts'
import { defaultConfig, maternityKioskConfig, coverage, fulfilment } from '../src/domain.ts'
import { blocking } from '../src/rules.ts'

// Deterministic LCG so the acceptance case is identical on every run.
function lcg(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

const MONTH = '2027-01' // 31 days
const cfg = defaultConfig() // standard M4 08-14 + L10 08-17 + N4 20-08, daily M5-7 L14-17 N5-7

function makePeople(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `person-${i + 1}`,
    code: `P${String(i + 1).padStart(2, '0')}`,
    fullName: `شخص ${i + 1}`,
  }))
}

// Valid preferences near quota: 4 mornings + 10 longs + 4 nights, respecting
// night-closes-next-day and max 5 shifts in any 7 days, plus 2
// can't-attend days. Retries with fresh shuffles until a full set fits.
function makePrefs(personId, rand) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const days = Array.from({ length: 31 }, (_, i) => i + 1)
    for (let i = days.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[days[i], days[j]] = [days[j], days[i]]
    }
    const picked = new Map() // day -> shift
    const fits = (day, shift) => {
      if (picked.has(day)) return false
      if (picked.get(day - 1) === 'N') return false // night closes next day
      if (shift === 'N' && picked.has(day + 1)) return false
      for (let start = Math.max(1, day - 6); start <= Math.min(day, 25); start++) {
        let n = 1
        for (let d = start; d < start + 7; d++) if (picked.has(d)) n++
        if (n > 5) return false
      }
      return true
    }
    for (const day of days) {
      if ([...picked.values()].filter((s) => s === 'N').length >= 4) break
      if (fits(day, 'N')) picked.set(day, 'N')
    }
    for (const day of days) {
      if ([...picked.values()].filter((s) => s === 'L').length >= 10) break
      if (fits(day, 'L')) picked.set(day, 'L')
    }
    for (const day of days) {
      if ([...picked.values()].filter((s) => s === 'M').length >= 4) break
      if (fits(day, 'M')) picked.set(day, 'M')
    }
    const nights = [...picked.values()].filter((s) => s === 'N').length
    const longs = [...picked.values()].filter((s) => s === 'L').length
    const mornings = [...picked.values()].filter((s) => s === 'M').length
    if (nights !== 4 || longs !== 10 || mornings !== 4) continue
    const cells = [...picked.entries()].map(([day, shift]) => ({ personId, day, shift }))
    const free = days.filter((d) => !picked.has(d))
    for (const day of free.slice(0, 2)) cells.push({ personId, day, unavailable: true })
    return cells
  }
  throw new Error(`could not generate valid prefs for ${personId}`)
}

function acceptanceInput() {
  const people = makePeople(46)
  const rand = lcg(20270101)
  const prefs = []
  const submittedIds = new Set()
  const submittedAt = new Map()
  people.forEach((person, i) => {
    if (i >= 40) return // 6 non-submitters, still built at full quota
    prefs.push(...makePrefs(person.id, rand))
    submittedIds.add(person.id)
    submittedAt.set(person.id, `2026-12-20T${String(i).padStart(2, '0')}:00:00Z`)
  })
  return { people, prefs, submittedIds, submittedAt, cfg, month: MONTH }
}

function assertValidRoster(result, people, label) {
  assert.equal(result.feasibility.ok, true, `${label}: feasibility`)
  const blocks = blocking(result.violations)
  assert.equal(blocks.length, 0,
    `${label}: blocking violations ${JSON.stringify(blocks.slice(0, 5))}`)
  for (const person of people) {
    const mine = result.assignments.filter((a) => a.personId === person.id)
    assert.equal(mine.filter((a) => a.shift === 'M').length, 4, `${label}: ${person.code} M quota`)
    assert.equal(mine.filter((a) => a.shift === 'L').length, 10, `${label}: ${person.code} L quota`)
    assert.equal(mine.filter((a) => a.shift === 'N').length, 4, `${label}: ${person.code} N quota`)
  }
  for (const row of coverage(result.assignments, cfg, MONTH)) {
    assert.equal(row.state, 'in',
      `${label}: coverage day ${row.day} ${row.shift} = ${row.count} outside ${row.min}-${row.max}`)
  }
}

// --- Acceptance case: 46 people, most submitting valid prefs near quota ---
const input = acceptanceInput()
const t0 = Date.now()
const result = buildRoster(input)
const elapsed = Date.now() - t0
assertValidRoster(result, input.people, 'acceptance')
assert.equal(result.assignments.length, 46 * 18)
// Can't-attend days never assigned (R-28).
const unavailable = new Set(input.prefs.filter((p) => p.unavailable).map((p) => `${p.personId}|${p.day}`))
for (const a of result.assignments) {
  assert.ok(!unavailable.has(`${a.personId}|${a.day}`), `can't-attend assigned: ${a.personId} day ${a.day}`)
}
const fulfil = fulfilment(input.people, input.prefs, result.assignments, input.submittedIds)
const matched = fulfil.reduce((s, f) => s + f.matched, 0)
const requested = fulfil.reduce((s, f) => s + f.requested, 0)
console.log(`acceptance: ${elapsed}ms, fulfilment ${matched}/${requested} ` +
  `(${(100 * matched / requested).toFixed(1)}%), changedCells=${result.changedCells}`)

// --- Determinism: same input, byte-identical output ---
const again = buildRoster(acceptanceInput())
assert.equal(JSON.stringify(again.assignments), JSON.stringify(result.assignments))
assert.equal(again.changedCells, result.changedCells)

// --- Zero preferences: all 46 non-submitters still build at full quota ---
const zero = buildRoster({
  people: makePeople(46), prefs: [], submittedIds: new Set(),
  submittedAt: new Map(), cfg, month: MONTH,
})
assertValidRoster(zero, makePeople(46), 'zero-preference')
assert.equal(zero.assignments.length, 46 * 18)
console.log('zero-preference: built full roster with no submissions')

// --- Impossible config: 46x10=460 Longs < 15x31=465 minimum (R-29/T-08) ---
const impossibleCfg = defaultConfig()
impossibleCfg.daily.L = { min: 15, max: 17 }
const impossible = buildRoster({ ...acceptanceInput(), cfg: impossibleCfg })
assert.equal(impossible.feasibility.ok, false)
assert.equal(impossible.assignments.length, 0)
assert.ok(impossible.feasibility.lines.length > 0)
console.log(`impossible: refused, "${impossible.feasibility.lines[1]}"`)

// --- Protected person: preferences kept exactly, even submitting last ---
const protectedInput = acceptanceInput()
protectedInput.people[0].protected = true
protectedInput.submittedAt.set(protectedInput.people[0].id, '2026-12-31T23:59:00Z')
const protectedResult = buildRoster(protectedInput)
assertValidRoster(protectedResult, protectedInput.people, 'protected')
const protectedPrefs = protectedInput.prefs
  .filter((p) => p.personId === protectedInput.people[0].id && p.shift)
  .map((p) => `${p.day}|${p.shift}`).sort()
const protectedAssigned = protectedResult.assignments
  .filter((a) => a.personId === protectedInput.people[0].id)
  .map((a) => `${a.day}|${a.shift}`).sort()
assert.deepEqual(protectedAssigned, protectedPrefs)

// --- First-day lock kept (R-26): one person off, one on Long ---
const lockInput = acceptanceInput()
lockInput.prefs = lockInput.prefs.filter(
  (p) => !(p.personId === lockInput.people[1].id && p.day === 1 && p.unavailable))
const lockResult = buildRoster({
  ...lockInput,
  firstDayLock: { [lockInput.people[0].id]: null, [lockInput.people[1].id]: 'L' },
})
assertValidRoster(lockResult, lockInput.people, 'first-day-lock')
assert.ok(!lockResult.assignments.some(
  (a) => a.personId === lockInput.people[0].id && a.day === 1))
assert.ok(lockResult.assignments.some(
  (a) => a.personId === lockInput.people[1].id && a.day === 1 && a.shift === 'L'))

// --- Mirror pair within tolerance when neither submitted ---
const mirrorPeople = makePeople(46)
mirrorPeople[1].mirrorOf = mirrorPeople[0].id
mirrorPeople[1].mirrorTolerance = 2
const mirrorResult = buildRoster({
  people: mirrorPeople, prefs: [], submittedIds: new Set(),
  submittedAt: new Map(), cfg, month: MONTH,
})
assertValidRoster(mirrorResult, mirrorPeople, 'mirror')
const dayShift = (id) => new Map(
  mirrorResult.assignments.filter((a) => a.personId === id).map((a) => [a.day, a.shift]))
const [ma, mb] = [dayShift(mirrorPeople[0].id), dayShift(mirrorPeople[1].id)]
let mirrorDiff = 0
for (let d = 1; d <= 31; d++) if (ma.get(d) !== mb.get(d)) mirrorDiff++
assert.ok(mirrorDiff <= 2, `mirror diff ${mirrorDiff} > tolerance 2`)
console.log(`mirror: diff ${mirrorDiff} within tolerance 2`)

// --- assignDepartments: exact 4/5/5 for a 14-shift person ---
const rotationCfg = maternityKioskConfig() // private 4, general 5, CCU 5
const fourteen = Array.from({ length: 14 }, (_, i) => ({
  personId: 'person-1', day: i + 1, shift: i < 10 ? 'L' : 'N', source: 'build',
}))
const withDepts = assignDepartments(fourteen, rotationCfg)
const deptCounts = {}
for (const a of withDepts) deptCounts[a.department] = (deptCounts[a.department] ?? 0) + 1
assert.deepEqual(deptCounts, { 'باطنة خاصة': 4, 'باطنة عامة': 5, CCU: 5 })
// Full build is 18 shifts/person now (M4+L10+N4); rotation 4/5/5 scales
// proportionally to 18 -> every person gets all 18 department-assigned.
const fullDepts = assignDepartments(result.assignments, rotationCfg)
for (const person of input.people) {
  const counts = {}
  for (const a of fullDepts.filter((x) => x.personId === person.id)) {
    counts[a.department] = (counts[a.department] ?? 0) + 1
  }
  assert.equal(Object.values(counts).reduce((s, n) => s + n, 0), 18, person.code)
  assert.ok(counts['باطنة خاصة'] >= 4 && counts['باطنة عامة'] >= 5 && counts.CCU >= 5, person.code)
}
// No rotation -> unchanged.
assert.equal(assignDepartments(fourteen, cfg), fourteen)

console.log('builder: all checks passed (acceptance, determinism, zero-preference, ' +
  'impossible R-29, protected R-23, cant-attend R-28, first-day lock R-26, mirror R-24, departments 4/5/5)')
