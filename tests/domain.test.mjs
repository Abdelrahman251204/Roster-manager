import assert from 'node:assert'
import { defaultConfig, maternityKioskConfig, feasibility, fulfilment, priorityRanks, bandOf } from '../src/domain.ts'
import { validateAssignments } from '../src/rules.ts'

const cfg = maternityKioskConfig()
// T-08 impossible: 46 people x 10 Long = 460 < 15/day x 31 = 465
const impossible = { ...cfg, daily: { M: { min: 5, max: 7 }, L: { min: 15, max: 17 }, N: { min: 5, max: 7 } } }
const f1 = feasibility(46, impossible, '2027-01')
assert.equal(f1.ok, false)
assert.ok(f1.lines.join(' ').includes('460'))
assert.ok(f1.lines.join(' ').includes('مستحيل'))
// December numbers are consistent
assert.equal(feasibility(46, cfg, '2027-01').ok, true)

// Fulfilment bands exactly as PRD §7.2
assert.equal(bandOf(92), 'green')
assert.equal(bandOf(75), 'yellow')
assert.equal(bandOf(85), 'white') // 80-90 white as written
assert.equal(bandOf(60), 'white')
assert.equal(bandOf(null), 'none')
const people = [{ id: 'a', code: 'P-001', fullName: 'أ' }, { id: 'b', code: 'P-002', fullName: 'ب' }]
const prefs = [{ personId: 'a', day: 2, shift: 'L' }, { personId: 'a', day: 4, shift: 'L' }]
const ful = fulfilment(people, prefs, [{ personId: 'a', day: 2, shift: 'L' }], new Set(['a']))
assert.equal(ful[0].pct, 50)
assert.equal(ful[1].pct, null) // ما سجّلش, never scored 0

// T-18 priority: earlier submitter keeps the slot, later flagged with position
const small = { ...defaultConfig(), daily: { M: { min: 0, max: 1 }, L: { min: 0, max: 1 }, N: { min: 0, max: 1 } } }
const ranks = priorityRanks(
  [{ personId: 'late', day: 12, shift: 'N' }, { personId: 'early', day: 12, shift: 'N' }],
  new Map([['early', '2026-12-20T10:00:00Z'], ['late', '2026-12-20T11:00:00Z']]),
  small, '2027-01')
assert.deepEqual(ranks.get('early|12'), { rank: 1, cap: 1, atRisk: false })
assert.deepEqual(ranks.get('late|12'), { rank: 2, cap: 1, atRisk: true })

// Build-rule validation: R-28 can't-attend, R-27 excluded, R-21 coverage, R-22 quota
const rulesCfg = { shiftTypes: ['L', 'N'], quotas: { L: 1, N: 0 }, maxShiftsPer7Days: 4,
  maxConsecutiveDaysOff: 5, maxUnavailableDays: 3, daysInMonth: 31, monthLabel: 'يناير',
  daily: { L: { min: 0, max: 1 }, N: { min: 0, max: 1 } } }
const v = validateAssignments(
  [{ id: 'a', fullName: 'أ' }, { id: 'b', fullName: 'ب', excluded: true }],
  [{ personId: 'a', day: 5, shift: 'L' }, { personId: 'b', day: 5, shift: 'L' }],
  [{ personId: 'a', day: 5, unavailable: true }], rulesCfg)
const codes = v.map((x) => x.code)
assert.ok(codes.includes('R-28') && codes.includes('R-27') && codes.includes('R-21'))
console.log('domain: feasibility T-08, bands, T-18 ranks, build rules R-21/R-27/R-28 passed')
