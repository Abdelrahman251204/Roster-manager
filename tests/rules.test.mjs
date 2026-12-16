import assert from 'node:assert'
import { validatePreferences, blocking } from '../src/rules.ts'

const cfg = { shiftTypes: ['L', 'N'], quotas: { L: 10, N: 4 },
  maxShiftsPer7Days: 4, maxConsecutiveDaysOff: 5, maxUnavailableDays: 3,
  daysInMonth: 31, monthLabel: 'يناير' }
const codes = (es) => validatePreferences(es, cfg).map((v) => v.code)

// T-01 second consecutive night -> R-01
assert.ok(codes([{day:6,shift:'N'},{day:7,shift:'N'}]).includes('R-01'))
// T-02 night then Long -> R-02
assert.ok(codes([{day:6,shift:'N'},{day:7,shift:'L'}]).includes('R-02'))
// T-03 fifth shift in 7 days -> R-05
assert.ok(codes([1,2,3,4,5].map((day)=>({day,shift:'L'}))).includes('R-05'))
// T-04 eleventh Long -> R-03 (spread out so R-05 stays quiet)
assert.ok(codes([1,3,5,7,9,11,13,15,17,19,21].map((day)=>({day,shift:'L'}))).includes('R-03'))
// T-05 fourth can't-attend -> R-17
assert.ok(codes([{day:1,shift:'L'},...[10,12,14,16].map((day)=>({day,unavailable:true}))]).includes('R-17'))
// R-09 Morning in an L+N room
assert.ok(codes([{day:2,shift:'M'}]).includes('R-09'))
// R-14 empty
assert.ok(codes([]).includes('R-14'))
// A clean sparse plan: no blocking violations
const clean = [{day:2,shift:'L'},{day:5,shift:'N'},{day:9,shift:'L'},{day:20,unavailable:true}]
assert.equal(blocking(validatePreferences(clean, cfg)).length, 0)
console.log('rules: all acceptance checks passed (T-01..T-05, R-09, R-14, clean plan)')
