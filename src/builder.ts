// Roster Manager auto-builder (PRD §8.2, BUILD_PLAN phase 2).
// Deterministic: same input -> same output. No Math.random, no Date.now;
// the only pseudo-randomness is a fixed integer hash used as tie-break noise
// in later attempts, seeded by attempt number alone.
//
// Objective order (BUILD_PLAN default): hard rules > coverage in range >
// exact quota > fewest changed preferences > balance. Hard rules are never
// broken by construction or by a local-search move: a night closes the next
// day (R-01/R-02), maxShiftsPer7Days in any 7 days (R-05), can't-attend days
// never assigned (R-28), protected preferences kept exactly (R-23),
// firstDayLock kept (R-26), excluded people never assigned (R-27).
// Coverage (R-20/R-21), exact quota (R-22) and mirror tolerance (R-24) are
// heavily weighted costs, so the search fixes them before it trades a single
// preference. R-18: preferences are seeded in submission-time order, and
// losing an earlier submitter's preference costs more in local search.
//
// Known conflicts are reported, not hidden: if a protected person's
// preferences are below quota, over coverage max, or clash with the
// first-day lock, the protected preference wins and validateAssignments
// reports the resulting R-22/R-21/R-26 violation. Same for a lock that
// clashes with a can't-attend day (R-28 wins, R-26 is reported).

import { dailyRange, daysInMonthOf, effectiveQuotas, feasibility, monthLabelOf, restAfterShifts } from './domain.ts'
import type { AssignCell, Person, PrefCell, RoomConfig } from './domain.ts'
import { validateAssignments } from './rules.ts'
import type { Shift, Violation } from './rules.ts'

export interface BuildInput {
  people: Person[]                 // excluded people are left out entirely
  prefs: PrefCell[]
  submittedIds: Set<string>
  submittedAt: Map<string, string> // ISO, for R-18 priority
  cfg: RoomConfig
  month: string                    // '2027-01'
  firstDayLock?: Record<string, Shift | null> | null
  // Round 4: pinned people keep these assignments exactly when present
  // (otherwise exactly their submitted preferences); custom quotas are the
  // exact per-person target; force builds despite R-29 infeasibility so
  // pinned/custom conflicts surface as violations instead of a refusal.
  previousAssignments?: AssignCell[]
  force?: boolean
}

export interface BuildResult {
  assignments: AssignCell[]        // source: 'preference' if matches pref else 'build'
  violations: Violation[]          // from validateAssignments in rules.ts
  feasibility: { ok: boolean; lines: string[] }
  changedCells: number             // assignments not matching a submitted preference
}

// Cost weights. Blocking-rule units (coverage/quota) dwarf preference loss,
// which dwarfs soft balance, so the objective order above holds.
const W_COVERAGE = 10000   // per head below min or above max, per day+shift
const W_QUOTA = 10000      // per shift below/above exact quota, per person+shift
const W_MIRROR_EXCESS = 500 // per differing day beyond mirror tolerance (R-24)
const W_LOST_PREF = 100    // a submitted preference not in the roster (x R-18 weight)
const W_ADDED = 30         // assignment on a day a submitter did not pick
const W_MIRROR_DIFF = 5    // per differing day within tolerance
const W_BALANCE = 2        // squared deviation of daily count from its mean
const W_ADJACENT = 3       // two shift days back to back (spread preference)
const W_OFF_RUN = 20       // per day beyond maxConsecutiveDaysOff (R-06 warn)

interface AttemptParams {
  noise: number        // amplitude of hash tie-break noise in the fill score
  spacing: number      // weight for spreading a person's shifts apart
  nightFirst: boolean  // fill nights before longs (nights constrain more)
  seedNightFirst: boolean // within a person, seed night prefs before longs
}

const ATTEMPTS: AttemptParams[] = [
  { noise: 0, spacing: 6, nightFirst: true, seedNightFirst: false },
  { noise: 10, spacing: 3, nightFirst: true, seedNightFirst: true },
  { noise: 24, spacing: 10, nightFirst: false, seedNightFirst: false },
]

/** Stable hash in [0,1) for deterministic fill noise. */
function hash01(a: number, b: number, c: number, d: number): number {
  let x = (a + 1) * 374761393 + (b + 1) * 668265263 + (c + 1) * 974711 + (d + 1) * 1442695041
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

interface Change { p: number; d: number; shift: Shift | null }

class Builder {
  private people: Person[]            // non-excluded, sorted by code
  private dim: number
  private shifts: Shift[]
  private shiftIdx = new Map<Shift, number>()
  private quota: number[]             // base quota per shift index
  private quotaOf: number[][] = []    // [person][shiftIdx] effective (custom-aware)
  private exempt: Array<Set<string>> = []
  private rangeMin: number[][]        // [day][shiftIdx]
  private rangeMax: number[][]
  private target: number[]            // mean daily count per shift index
  private prefAt: (Shift | null)[][]  // [person][day] submitted preference
  private unavailable: boolean[][]
  private submitted: boolean[]
  private prefWeight: number[]        // R-18 loss weight per person
  private mirrorPairs: Array<{ a: number; b: number; tol: number }> = []
  private pairsByPerson: number[][] = []
  private grid: (Shift | null)[][]
  private frozen: boolean[][]
  private counts: number[][]          // [person][shiftIdx]
  private dayCounts: number[][]       // [day][shiftIdx]
  private maxPer7: number
  private maxOffRun: number
  private restAfter = new Set<string>()

  private input: BuildInput
  private params: AttemptParams
  private attempt: number

  constructor(input: BuildInput, params: AttemptParams, attempt: number) {
    this.input = input
    this.params = params
    this.attempt = attempt
    const { cfg, month } = input
    this.dim = daysInMonthOf(month)
    this.shifts = [...cfg.shiftTypes]
    this.shifts.forEach((s, i) => this.shiftIdx.set(s, i))
    this.quota = this.shifts.map((s) => cfg.quotas[s] ?? 0)
    this.maxPer7 = cfg.maxShiftsPer7Days ?? 4
    this.maxOffRun = cfg.maxConsecutiveDaysOff ?? 5
    this.restAfter = new Set(restAfterShifts(cfg))
    this.people = input.people.filter((p) => !p.excluded)
      .sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id))
    const idxOf = new Map(this.people.map((p, i) => [p.id, i]))
    const P = this.people.length

    this.rangeMin = []; this.rangeMax = []
    for (let d = 1; d <= this.dim; d++) {
      this.rangeMin.push(this.shifts.map((s) => dailyRange(cfg, month, d, s).min))
      this.rangeMax.push(this.shifts.map((s) => dailyRange(cfg, month, d, s).max))
    }
    this.quotaOf = this.people.map((person) => {
      const eff = effectiveQuotas(cfg.quotas, person)
      return this.shifts.map((sh) => eff[sh] ?? 0)
    })
    this.exempt = this.people.map((person) => new Set(person.custom?.exemptions ?? []))
    this.target = this.shifts.map((_, si) =>
      this.quotaOf.reduce((sum, q) => sum + q[si], 0) / this.dim)

    this.prefAt = Array.from({ length: P }, () => Array<Shift | null>(this.dim).fill(null))
    this.unavailable = Array.from({ length: P }, () => Array<boolean>(this.dim).fill(false))
    // Deterministic dedupe: sort prefs, first cell per person+day wins;
    // a can't-attend marker always wins over a shift on the same day (R-08).
    const prefs = [...input.prefs].sort((a, b) =>
      a.personId.localeCompare(b.personId) || a.day - b.day ||
      String(a.shift ?? '').localeCompare(String(b.shift ?? '')))
    for (const cell of prefs) {
      const p = idxOf.get(cell.personId)
      if (p == null || cell.day < 1 || cell.day > this.dim) continue
      if (cell.unavailable) { this.unavailable[p][cell.day - 1] = true; this.prefAt[p][cell.day - 1] = null }
      else if (cell.shift && this.shiftIdx.has(cell.shift) && !this.unavailable[p][cell.day - 1]
        && this.prefAt[p][cell.day - 1] == null) {
        this.prefAt[p][cell.day - 1] = cell.shift
      }
    }

    this.submitted = this.people.map((p) => input.submittedIds.has(p.id))
    // R-18 weight: earliest submitter loses a preference at 1.5x, latest 1x.
    const order = this.people.map((p, i) => i).filter((i) => this.submitted[i])
      .sort((a, b) => (input.submittedAt.get(this.people[a].id) ?? '9999')
        .localeCompare(input.submittedAt.get(this.people[b].id) ?? '9999')
        || this.people[a].code.localeCompare(this.people[b].code))
    this.prefWeight = Array(P).fill(1)
    order.forEach((p, rank) => {
      this.prefWeight[p] = order.length > 1 ? 1.5 - 0.5 * (rank / (order.length - 1)) : 1.25
    })

    const seenPair = new Set<string>()
    this.pairsByPerson = Array.from({ length: P }, () => [])
    this.people.forEach((person, i) => {
      if (!person.mirrorOf) return
      const j = idxOf.get(person.mirrorOf)
      if (j == null || j === i) return
      const key = `${Math.min(i, j)}|${Math.max(i, j)}`
      if (seenPair.has(key)) return
      seenPair.add(key)
      const tol = Math.min(person.mirrorTolerance ?? 2,
        this.people[j].mirrorOf === person.id ? (this.people[j].mirrorTolerance ?? 2) : Infinity)
      this.pairsByPerson[i].push(this.mirrorPairs.length)
      this.pairsByPerson[j].push(this.mirrorPairs.length)
      this.mirrorPairs.push({ a: i, b: j, tol })
    })

    this.grid = Array.from({ length: P }, () => Array<Shift | null>(this.dim).fill(null))
    this.frozen = Array.from({ length: P }, () => Array<boolean>(this.dim).fill(false))
    this.counts = Array.from({ length: P }, () => Array(this.shifts.length).fill(0))
    this.dayCounts = Array.from({ length: this.dim }, () => Array(this.shifts.length).fill(0))
  }

  private setCell(p: number, d: number, shift: Shift | null) {
    const old = this.grid[p][d]
    if (old === shift) return
    if (old) { this.counts[p][this.shiftIdx.get(old)!]--; this.dayCounts[d][this.shiftIdx.get(old)!]-- }
    this.grid[p][d] = shift
    if (shift) { this.counts[p][this.shiftIdx.get(shift)!]++; this.dayCounts[d][this.shiftIdx.get(shift)!]++ }
  }

  private frozenPerson(p: number): boolean {
    return !!(this.people[p].protected || this.people[p].pinned)
  }

  /** Hard-rule check for one person's row (R-01/R-02/R-05/R-28). */
  private rowHardOk(p: number): boolean {
    const row = this.grid[p]
    const ex = this.exempt[p]
    for (let d = 0; d < this.dim; d++) {
      if (!row[d]) continue
      if (this.unavailable[p][d] && !ex.has('R-28')) return false
      if (row[d] && this.restAfter.has(row[d]!) && d + 1 < this.dim && row[d + 1]
        && !ex.has('R-01') && !ex.has('R-02') && !ex.has('R-31')) return false
    }
    if (ex.has('R-05') || ex.has('R-31')) return true
    for (let start = 0; start + 7 <= this.dim; start++) {
      let n = 0
      for (let d = start; d < start + 7; d++) if (row[d]) n++
      if (n > this.maxPer7) return false
    }
    return true
  }

  /** Can shift s go at (p,d) respecting hard rules, quota and coverage max? */
  private canPlace(p: number, d: number, s: Shift): boolean {
    const ex = this.exempt[p]
    if (this.grid[p][d] || this.frozen[p][d] || (this.unavailable[p][d] && !ex.has('R-28'))) return false
    if (this.frozenPerson(p)) return false // protected/pinned rows are frozen
    const si = this.shiftIdx.get(s)!
    if (this.counts[p][si] >= this.quotaOf[p][si]) return false
    if (this.dayCounts[d][si] >= this.rangeMax[d][si]) return false
    const restExempt = ex.has('R-01') || ex.has('R-02') || ex.has('R-31')
    if (!restExempt && d > 0 && this.grid[p][d - 1] && this.restAfter.has(this.grid[p][d - 1]!)) return false
    if (!restExempt && this.restAfter.has(s) && d + 1 < this.dim && this.grid[p][d + 1]) return false
    if (ex.has('R-05') || ex.has('R-31')) return true
    // R-05: every 7-day window containing d must stay within the cap.
    for (let start = Math.max(0, d - 6); start <= Math.min(d, this.dim - 7); start++) {
      let n = 1
      for (let k = start; k < start + 7; k++) if (this.grid[p][k]) n++
      if (n > this.maxPer7) return false
    }
    return true
  }

  // ---- seeding ------------------------------------------------------------

  private seed() {
    const { input } = this
    // 1. Protected people: preferences exactly, frozen (R-23). Pinned people
    //    (round 4): previous assignments exactly when they exist, otherwise
    //    submitted preferences exactly; never moved by fill/local search.
    //    Forced even over quota/coverage; validateAssignments reports clashes.
    const prevByPerson = new Map<string, AssignCell[]>()
    for (const a of input.previousAssignments ?? []) {
      if (!prevByPerson.has(a.personId)) prevByPerson.set(a.personId, [])
      prevByPerson.get(a.personId)!.push(a)
    }
    this.people.forEach((person, p) => {
      if (!person.protected && !person.pinned) return
      const prev = person.pinned ? (prevByPerson.get(person.id) ?? []) : []
      for (let d = 0; d < this.dim; d++) this.frozen[p][d] = true
      if (prev.length) {
        for (const a of prev)
          if (a.day >= 1 && a.day <= this.dim && this.shiftIdx.has(a.shift))
            this.setCell(p, a.day - 1, a.shift)
      } else {
        for (let d = 0; d < this.dim; d++) {
          const s = this.prefAt[p][d]
          if (s && !this.unavailable[p][d]) this.setCell(p, d, s)
        }
      }
    })
    // 2. First-day lock (R-26), frozen. Protected rows already frozen win;
    //    a can't-attend day is never assigned (R-28 wins over the lock).
    if (input.firstDayLock) {
      this.people.forEach((person, p) => {
        if (this.frozenPerson(p) || !(person.id in input.firstDayLock!)) return
        const locked = input.firstDayLock![person.id]
        this.frozen[p][0] = true
        if (locked && this.shiftIdx.has(locked) && !this.unavailable[p][0]) {
          this.setCell(p, 0, locked)
        }
      })
    }
    // 3. Submitted preferences in R-18 order: earlier submitters first, so
    //    on an oversubscribed day+shift they keep the slot and later
    //    submitters are the ones the fill has to move.
    const cells: Array<{ p: number; d: number; s: Shift }> = []
    this.people.forEach((person, p) => {
      // Filler («سدّ عجز»): preferences are never seeded — they are placed
      // last, into coverage deficits (see fill()). Can't-attend still binds.
      if (this.frozenPerson(p) || person.filler || !this.submitted[p]) return
      for (let d = 0; d < this.dim; d++) {
        const s = this.prefAt[p][d]
        if (s) cells.push({ p, d, s })
      }
    })
    const at = (p: number) => input.submittedAt.get(this.people[p].id) ?? '9999'
    cells.sort((a, b) =>
      at(a.p).localeCompare(at(b.p)) ||
      this.people[a.p].code.localeCompare(this.people[b.p].code) ||
      (this.params.seedNightFirst
        ? (this.restAfter.has(a.s) ? 0 : 1) - (this.restAfter.has(b.s) ? 0 : 1) || a.d - b.d
        : a.d - b.d))
    for (const { p, d, s } of cells) if (this.canPlace(p, d, s)) this.setCell(p, d, s)
  }

  // ---- greedy fill ----------------------------------------------------------

  private fillScore(p: number, d: number, s: Shift, feasibleDays: number): number {
    const si = this.shiftIdx.get(s)!
    const c = this.dayCounts[d][si]
    const min = this.rangeMin[d][si]
    let score = 0
    // Coverage: filling a below-min day dominates; otherwise pull the daily
    // count toward its mean so no day is left short at the end.
    if (c < min) score += 1000 * (min - c)
    score += 40 * ((c - this.target[si]) ** 2 - (c + 1 - this.target[si]) ** 2)
    // Quota urgency: a person with few feasible days left for the shifts
    // they still owe must be placed now, not after the month fills up.
    const remaining = this.quotaOf[p][si] - this.counts[p][si]
    score += 120 * (remaining / Math.max(1, feasibleDays))
    if (feasibleDays <= remaining) score += 5000
    // Preferences: an unseeded preference that fits now is kept; assigning a
    // submitter a day they did not pick costs, a non-submitter is free.
    if (this.people[p].filler) { /* سدّ عجز: preference match is worth nothing */ }
    else if (this.prefAt[p][d] === s) score += 600
    else if (this.submitted[p]) score -= 25
    // Mirror: matching the partner's day+shift is worth a lot, differing a bit.
    for (const pi of this.pairsByPerson[p]) {
      const pair = this.mirrorPairs[pi]
      const other = pair.a === p ? pair.b : pair.a
      score += this.grid[other][d] === s ? 80 : this.grid[other][d] ? -15 : 0
    }
    // Spacing: prefer isolated days; clustering burns the 4-in-7 budget.
    let nearest = 99, window = 0
    for (let k = Math.max(0, d - 6); k <= Math.min(this.dim - 1, d + 6); k++) {
      if (!this.grid[p][k]) continue
      nearest = Math.min(nearest, Math.abs(k - d))
      window++
    }
    score += this.params.spacing * Math.min(nearest, 4) - 4 * window
    // A night also spends tomorrow; prefer nights whose tomorrow is already
    // unavailable rather than a day the person could still work.
    if (this.restAfter.has(s) && d + 1 < this.dim && this.unavailable[p][d + 1]) score += 8
    score += this.params.noise * hash01(p, d, si, this.attempt)
    return score
  }

  private fill() {
    // Two passes: everyone else first (exactly as before), then filler
    // people into whatever coverage deficit remains. With nobody flagged
    // filler the first pass is byte-identical to the old single pass.
    this.fillPass(false)
    this.fillPass(true)
  }

  private fillPass(fillerPass: boolean) {
    const order = [...this.shifts].sort((a, b) => {
      if (this.params.nightFirst && this.restAfter.has(a) !== this.restAfter.has(b)) return this.restAfter.has(a) ? -1 : 1
      return (this.quota[this.shiftIdx.get(b)!] - this.quota[this.shiftIdx.get(a)!])
        || a.localeCompare(b)
    })
    for (const s of order) {
      const si = this.shiftIdx.get(s)!
      for (;;) {
        // Feasible days per person still owing this shift: the count drives
        // urgency in the score, the list drives the candidate scan.
        const feasible = this.people.map((person, p) => {
          const days: number[] = []
          if (!!person.filler !== fillerPass) return days
          if (this.frozenPerson(p) || this.counts[p][si] >= this.quotaOf[p][si]) return days
          for (let d = 0; d < this.dim; d++) if (this.canPlace(p, d, s)) days.push(d)
          return days
        })
        let best: { p: number; d: number; score: number } | null = null
        this.people.forEach((person, p) => {
          for (const d of feasible[p]) {
            const score = this.fillScore(p, d, s, feasible[p].length)
            if (!best || score > best.score + 1e-9) best = { p, d, score }
          }
        })
        if (!best) break
        const b: { p: number; d: number } = best
        this.setCell(b.p, b.d, s)
      }
    }
  }

  // ---- cost + local search --------------------------------------------------

  private rowCost(p: number): number {
    let cost = 0
    for (let si = 0; si < this.shifts.length; si++) {
      if (!this.exempt[p].has('R-22')) cost += W_QUOTA * Math.abs(this.counts[p][si] - this.quotaOf[p][si])
    }
    let offRun = 0
    for (let d = 0; d < this.dim; d++) {
      const cell = this.grid[p][d]
      const pref = this.prefAt[p][d]
      if (this.submitted[p] && !this.people[p].filler) {
        if (pref && cell !== pref) cost += W_LOST_PREF * this.prefWeight[p]
        if (cell && cell !== pref) cost += W_ADDED
      }
      if (cell) {
        if (d + 1 < this.dim && this.grid[p][d + 1]) cost += W_ADJACENT
        offRun = 0
      } else if (++offRun > this.maxOffRun) cost += W_OFF_RUN
    }
    return cost
  }

  private coverageCost(d: number, si: number): number {
    const c = this.dayCounts[d][si]
    const below = Math.max(0, this.rangeMin[d][si] - c)
    const above = Math.max(0, c - this.rangeMax[d][si])
    return W_COVERAGE * (below + above) + 100 * (below * below + above * above)
      + W_BALANCE * (c - this.target[si]) ** 2
  }

  private mirrorCost(pairIdx: number): number {
    const { a, b, tol } = this.mirrorPairs[pairIdx]
    let diff = 0
    for (let d = 0; d < this.dim; d++) if (this.grid[a][d] !== this.grid[b][d]) diff++
    return W_MIRROR_EXCESS * Math.max(0, diff - tol) + W_MIRROR_DIFF * diff
  }

  totalCost(): number {
    let cost = 0
    for (let p = 0; p < this.people.length; p++) cost += this.rowCost(p)
    for (let d = 0; d < this.dim; d++)
      for (let si = 0; si < this.shifts.length; si++) cost += this.coverageCost(d, si)
    for (let i = 0; i < this.mirrorPairs.length; i++) cost += this.mirrorCost(i)
    return cost
  }

  /** Delta cost of applying changes, or null if a hard rule would break. */
  private delta(changes: Change[]): number | null {
    const persons = new Set<number>()
    const dayShifts = new Set<number>() // d * 4 + shiftIdx
    for (const ch of changes) {
      if (this.frozen[ch.p][ch.d]) return null
      if (this.grid[ch.p][ch.d] === ch.shift) return null
      persons.add(ch.p)
      const old = this.grid[ch.p][ch.d]
      if (old) dayShifts.add(ch.d * 4 + this.shiftIdx.get(old)!)
      if (ch.shift) dayShifts.add(ch.d * 4 + this.shiftIdx.get(ch.shift)!)
    }
    const pairIdxs = new Set<number>()
    for (const p of persons) for (const pi of this.pairsByPerson[p]) pairIdxs.add(pi)
    const affected = () => {
      let c = 0
      for (const p of persons) c += this.rowCost(p)
      for (const k of dayShifts) c += this.coverageCost(Math.floor(k / 4), k % 4)
      for (const pi of pairIdxs) c += this.mirrorCost(pi)
      return c
    }
    const before = affected()
    const originals = changes.map((ch) => ({ ...ch, shift: this.grid[ch.p][ch.d] }))
    for (const ch of changes) this.setCell(ch.p, ch.d, ch.shift)
    const ok = [...persons].every((p) => this.rowHardOk(p))
    const after = ok ? affected() : 0
    for (const ch of originals) this.setCell(ch.p, ch.d, ch.shift)
    return ok ? after - before : null
  }

  private localSearch() {
    const P = this.people.length
    for (let iter = 0; iter < 500; iter++) {
      let bestDelta = -1e-9
      let bestChanges: Change[] | null = null
      const consider = (changes: Change[]) => {
        const d = this.delta(changes)
        if (d == null) return
        // First-improvement for blocking-scale fixes (2026-12-21 live CPU
        // kill): a move worth >5000 is fixing coverage/quota (10000/unit);
        // scanning all ~4k candidates to find the single best such move,
        // ~50 rounds per attempt, is what blew the Worker CPU budget on a
        // real 41-person room (>2 s). Accept the first blocking fix and
        // rescan; soft moves still get the full best-improvement scan.
        // Large rooms only: small rooms keep exact best-improvement
        // quality; at 25+ people the full scan is the CPU risk and the
        // first blocking fix is within a cell of the best (measured on
        // the live 41-person room: changedCells 81 vs 80, 0 violations).
        if (d < -5000 && P >= 25) throw { earlyChanges: changes }
        if (d < bestDelta) { bestDelta = d; bestChanges = changes }
      }
      try {

      for (let p = 0; p < P; p++) {
        if (this.frozenPerson(p)) continue
        for (let si = 0; si < this.shifts.length; si++) {
          const s = this.shifts[si]
          // Add: person below quota for this shift.
          if (this.counts[p][si] < this.quotaOf[p][si]) {
            for (let d = 0; d < this.dim; d++) {
              if (!this.grid[p][d] && !this.frozen[p][d] && !this.unavailable[p][d]
                && this.dayCounts[d][si] < this.rangeMax[d][si]) {
                consider([{ p, d, shift: s }])
              }
            }
          }
          // Remove: person above quota for this shift.
          if (this.counts[p][si] > this.quotaOf[p][si]) {
            for (let d = 0; d < this.dim; d++) {
              if (this.grid[p][d] === s && !this.frozen[p][d]) consider([{ p, d, shift: null }])
            }
          }
        }
        // Candidate pruning: a move/type-change that cannot fix coverage,
        // quota, a preference, a mirror diff or a long off-run can only win
        // a few balance points, so it is not worth evaluating every round.
        const hasMirror = this.pairsByPerson[p].length > 0
        const quotaOff = this.shifts.some((_, si) => this.counts[p][si] !== this.quotaOf[p][si])
        let offRun = 0, longOffRun = false
        for (let d = 0; d < this.dim; d++) {
          offRun = this.grid[p][d] ? 0 : offRun + 1
          if (offRun > this.maxOffRun) longOffRun = true
        }
        for (let a = 0; a < this.dim; a++) {
          const s = this.grid[p][a]
          if (!s || this.frozen[p][a]) continue
          const si = this.shiftIdx.get(s)!
          const sourceExcess = this.dayCounts[a][si] > this.rangeMax[a][si]
          // Move this shift to another day (quota unchanged, coverage shifts).
          for (let b = 0; b < this.dim; b++) {
            if (this.grid[p][b] || this.frozen[p][b] || this.unavailable[p][b]) continue
            if (this.dayCounts[b][si] >= this.rangeMax[b][si]) continue // never over max
            if (!hasMirror && !longOffRun && !sourceExcess
              && this.prefAt[p][b] !== s
              && this.dayCounts[b][si] >= this.rangeMin[b][si]) continue
            consider([{ p, d: a, shift: null }, { p, d: b, shift: s }])
          }
          // Change this cell to another shift type (quota/coverage trade).
          for (const t of this.shifts) {
            if (t === s) continue
            const ti = this.shiftIdx.get(t)!
            if (!hasMirror && !quotaOff && this.prefAt[p][a] !== t
              && this.dayCounts[a][ti] >= this.rangeMin[a][ti]
              && this.dayCounts[a][si] <= this.rangeMax[a][si]) continue
            consider([{ p, d: a, shift: t }])
          }
          // Swap shift types between two of this person's days.
          for (let b = a + 1; b < this.dim; b++) {
            const t = this.grid[p][b]
            if (!t || t === s || this.frozen[p][b]) continue
            const ti = this.shiftIdx.get(t)!
            if (!hasMirror && this.prefAt[p][a] !== t && this.prefAt[p][b] !== s
              && this.dayCounts[a][ti] >= this.rangeMin[a][ti]
              && this.dayCounts[b][si] >= this.rangeMin[b][si]
              && this.dayCounts[a][si] <= this.rangeMax[a][si]
              && this.dayCounts[b][ti] <= this.rangeMax[b][ti]) continue
            consider([{ p, d: a, shift: t }, { p, d: b, shift: s }])
          }
        }
      }

      // Swap same shift between two people to restore a lost preference
      // when the wanted day is already at coverage max (move cannot help).
      for (let p = 0; p < P; p++) {
        if (this.frozenPerson(p) || this.people[p].filler || !this.submitted[p]) continue
        for (let b = 0; b < this.dim; b++) {
          const s = this.prefAt[p][b]
          if (!s || this.grid[p][b] === s || this.frozen[p][b] || this.unavailable[p][b]) continue
          const si = this.shiftIdx.get(s)!
          if (this.dayCounts[b][si] < this.rangeMax[b][si]) continue // move/add covers it
          const myDays: number[] = []
          for (let a = 0; a < this.dim; a++) {
            if (this.grid[p][a] === s && !this.frozen[p][a] && this.prefAt[p][a] !== s) myDays.push(a)
          }
          if (!myDays.length) continue
          for (let q = 0; q < P; q++) {
            if (q === p || this.frozenPerson(q) || this.grid[q][b] !== s || this.frozen[q][b]) continue
            for (const a of myDays) {
              if (this.grid[q][a] || this.frozen[q][a] || this.unavailable[q][a]) continue
              consider([
                { p, d: a, shift: null }, { p, d: b, shift: s },
                { p: q, d: b, shift: null }, { p: q, d: a, shift: s },
              ])
            }
          }
        }
      }

      // Displacement: a person below quota whose every feasible day is at
      // coverage max — move someone else off a full day, then add. Only
      // generated while a quota deficit exists, so it costs nothing normally.
      for (let p = 0; p < P; p++) {
        if (this.frozenPerson(p)) continue
        for (let si = 0; si < this.shifts.length; si++) {
          if (this.counts[p][si] >= this.quotaOf[p][si]) continue
          const s = this.shifts[si]
          for (let b = 0; b < this.dim; b++) {
            if (this.grid[p][b] || this.frozen[p][b] || this.unavailable[p][b]) continue
            if (this.dayCounts[b][si] < this.rangeMax[b][si]) continue // plain add covers it
            for (let q = 0; q < P; q++) {
              if (q === p || this.frozenPerson(q) || this.grid[q][b] !== s || this.frozen[q][b]) continue
              for (let c = 0; c < this.dim; c++) {
                if (this.grid[q][c] || this.frozen[q][c] || this.unavailable[q][c]) continue
                if (this.dayCounts[c][si] >= this.rangeMax[c][si]) continue
                consider([
                  { p: q, d: b, shift: null }, { p: q, d: c, shift: s },
                  { p, d: b, shift: s },
                ])
              }
            }
          }
        }
      }

      } catch (e: any) {
        if (!e?.earlyChanges) throw e
        bestChanges = e.earlyChanges
      }
      if (!bestChanges) break
      for (const ch of bestChanges as Change[]) this.setCell(ch.p, ch.d, ch.shift)
    }
  }

  run(): { assignments: AssignCell[]; cost: number; changedCells: number } {
    this.seed()
    this.fill()
    this.localSearch()
    const assignments: AssignCell[] = []
    let changedCells = 0
    this.people.forEach((person, p) => {
      for (let d = 0; d < this.dim; d++) {
        const s = this.grid[p][d]
        if (!s) continue
        const matches = this.prefAt[p][d] === s
        assignments.push({
          personId: person.id, day: d + 1, shift: s,
          source: matches ? 'preference' : 'build',
        })
        // Changed = a submitter got a day/shift they did not ask for.
        // Non-submitters asked for nothing, so their cells are not "changed".
        if (this.submitted[p] && !person.filler && !matches) changedCells++
      }
    })
    return { assignments, cost: this.totalCost(), changedCells }
  }
}

export function buildRoster(input: BuildInput): BuildResult {
  const { cfg, month } = input
  const active = input.people.filter((p) => !p.excluded)
  const feas = feasibility(active.length, cfg, month, active)
  if (!feas.ok && !input.force) {
    // R-29: refuse to build, show the arithmetic, distribute nothing.
    return { assignments: [], violations: [], feasibility: feas, changedCells: 0 }
  }

  let best: { assignments: AssignCell[]; cost: number; changedCells: number } | null = null
  // Large rooms: 2 attempts instead of 3 (Worker CPU budget, see above).
  const attemptCount = active.length >= 25 ? 2 : ATTEMPTS.length
  for (let attempt = 0; attempt < attemptCount; attempt++) {
    const result = new Builder(input, ATTEMPTS[attempt], attempt).run()
    if (!best || result.cost < best.cost - 1e-9) best = result
    // A perfect score cannot be beaten: no blocking cost and no preference
    // lost or added. (Soft balance/adjacency may still differ, but chasing
    // them is not worth another attempt once preferences are fully kept.)
    if (best.cost < W_ADDED) break
  }

  const assignments = best!.assignments
  const daily: Partial<Record<Shift, { min: number; max: number }>> = {}
  for (const s of cfg.shiftTypes) {
    const d = cfg.daily[s]
    // validateAssignments checks one range per shift; byWeekday ranges are
    // honoured during the build itself via dailyRange, but the validator
    // can only report against the base range.
    if (d) daily[s] = { min: d.min, max: d.max }
  }
  const violations = validateAssignments(input.people, assignments, input.prefs, {
    shiftTypes: cfg.shiftTypes,
    quotas: cfg.quotas,
    maxShiftsPer7Days: cfg.maxShiftsPer7Days,
    maxConsecutiveDaysOff: cfg.maxConsecutiveDaysOff,
    maxUnavailableDays: cfg.maxUnavailableDays,
    daysInMonth: daysInMonthOf(month),
    monthLabel: monthLabelOf(month),
    daily,
    disabledRules: cfg.disabledRules,
    shiftNames: Object.fromEntries(cfg.shifts.map((s) => [s.code, s.name])),
    restAfterShifts: restAfterShifts(cfg),
  }, { firstDayLock: input.firstDayLock ?? null,
    pinnedAssignments: Object.fromEntries(active.filter((p) => p.pinned).map((p) => {
      const prev = (input.previousAssignments ?? []).filter((a) => a.personId === p.id)
      const base = prev.length ? prev
        : input.prefs.filter((x) => x.personId === p.id && x.shift && !x.unavailable)
            .map((x) => ({ personId: p.id, day: x.day, shift: x.shift! }))
      return [p.id, base]
    })) })

  return { assignments, violations, feasibility: feas, changedCells: best!.changedCells }
}

/**
 * Assign a department to every assignment so each person's counts match
 * cfg.rotation.quotaPerPerson as closely as possible — exact when the
 * person's shift total equals the quota sum (e.g. 14 = 4+5+5). When the
 * total differs, quotas are scaled proportionally (largest remainder,
 * department order breaks ties). Deterministic; input order is preserved.
 * Without a rotation, assignments are returned unchanged.
 */
export function assignDepartments(assignments: AssignCell[], cfg: RoomConfig): AssignCell[] {
  const rotation = cfg.rotation
  if (!rotation || rotation.departments.length === 0) return assignments
  const depts = rotation.departments
  const quotaSum = depts.reduce((sum, d) => sum + (rotation.quotaPerPerson[d] ?? 0), 0)
  if (quotaSum <= 0) return assignments

  const byPerson = new Map<string, AssignCell[]>()
  for (const a of assignments) {
    if (!byPerson.has(a.personId)) byPerson.set(a.personId, [])
    byPerson.get(a.personId)!.push(a)
  }
  // Rotate each person's department sequence by their rank among people, so
  // the same calendar day is not all one department. Counts are unaffected.
  const personRank = new Map([...byPerson.keys()].sort().map((id, i) => [id, i]))
  const deptOf = new Map<AssignCell, string>()

  for (const [personId, cells] of byPerson) {
    const total = cells.length
    // Largest-remainder apportionment of `total` across department quotas.
    const exact = depts.map((d) => (total * (rotation.quotaPerPerson[d] ?? 0)) / quotaSum)
    const counts = exact.map(Math.floor)
    let left = total - counts.reduce((s, n) => s + n, 0)
    const byRemainder = depts.map((_, i) => i)
      .sort((a, b) => (exact[b] - counts[b]) - (exact[a] - counts[a]) || a - b)
    for (const i of byRemainder) {
      if (left <= 0) break
      counts[i]++; left--
    }
    const sequence: string[] = []
    depts.forEach((d, i) => { for (let k = 0; k < counts[i]; k++) sequence.push(d) })
    const offset = total > 0 ? (personRank.get(personId)! % total) : 0
    const rotated = sequence.slice(offset).concat(sequence.slice(0, offset))
    const sorted = [...cells].sort((a, b) => a.day - b.day || a.shift.localeCompare(b.shift))
    sorted.forEach((cell, i) => deptOf.set(cell, rotated[i]))
  }
  return assignments.map((a) => ({ ...a, department: deptOf.get(a) ?? null }))
}
